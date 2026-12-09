// Command rocks-server is the Interesting Rocks API server.
//
//	rocks-server serve          run the server (the default command of the unit file)
//	rocks-server migrate        apply pending migrations (--dry-run lists them and changes nothing)
//	rocks-server check-config   print the resolved settings with secrets hidden; exit 1 on any refusal
//	rocks-server prune          run the daily clean-up once
//	rocks-server version        print the version
//
// Everything is configured by environment variables (design server.md section 12). Other commands of the design
// (export-corrections, backup) are added by the features that own them in commands_*.go files of this package.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"

	"interestingrocks/internal/api"
	"interestingrocks/internal/clock"
	"interestingrocks/internal/config"
	"interestingrocks/internal/mail"
	"interestingrocks/internal/store"
	"interestingrocks/internal/version"
)

// command is one subcommand: it gets the resolved configuration and returns an exit code.
type command func(ctx context.Context, cfg *config.Config, args []string, env func(string) string, stdout, stderr io.Writer) int

// commands maps a name to a command. A feature adds one from an init() in its own commands_<name>.go.
var commands = map[string]command{}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := run(ctx, os.Args[1:], os.Getenv, os.Stdout, os.Stderr)
	stop()
	os.Exit(code)
}

func usage(w io.Writer) {
	names := []string{"serve", "migrate", "check-config", "prune", "version"}
	for n := range commands {
		names = append(names, n)
	}
	sort.Strings(names)
	fmt.Fprintf(w, "usage: rocks-server <command>\ncommands: %s\n", strings.Join(names, ", "))
}

func run(ctx context.Context, args []string, env func(string) string, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		usage(stderr)
		return 2
	}
	name := args[0]
	if name == "version" {
		fmt.Fprintln(stdout, version.Version())
		return 0
	}
	builtin := map[string]command{"serve": serve, "migrate": migrate, "check-config": checkConfig, "prune": prune}
	cmd, ok := builtin[name]
	if !ok {
		cmd, ok = commands[name]
	}
	if !ok {
		fmt.Fprintf(stderr, "unknown command %q\n", name)
		usage(stderr)
		return 2
	}
	cfg, err := config.Load(env)
	if err != nil {
		fmt.Fprintf(stderr, "configuration refused:\n%v\n", err)
		return 1
	}
	return cmd(ctx, cfg, args[1:], env, stdout, stderr)
}

func level(cfg *config.Config) slog.Level {
	var l slog.Level
	if err := l.UnmarshalText([]byte(cfg.LogLevel)); err != nil {
		return slog.LevelInfo
	}
	return l
}

func checkConfig(_ context.Context, cfg *config.Config, _ []string, _ func(string) string, stdout, stderr io.Writer) int {
	fmt.Fprint(stdout, cfg.Redacted())
	for _, w := range cfg.Warnings() {
		fmt.Fprintln(stdout, "warning:", w)
	}
	return 0
}

func migrate(_ context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	if _, err := cfg.Prepare(); err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	if len(args) > 0 && args[0] == "--dry-run" {
		db, err := store.OpenWriter(cfg.DBPath)
		if err != nil {
			fmt.Fprintln(stderr, err)
			return 1
		}
		defer db.Close()
		pending, err := store.Pending(db)
		if err != nil {
			fmt.Fprintln(stderr, err)
			return 1
		}
		if len(pending) == 0 {
			fmt.Fprintln(stdout, "nothing to apply")
		}
		for _, p := range pending {
			fmt.Fprintln(stdout, "would apply", p)
		}
		return 0
	}
	db, err := store.Open(cfg.DBPath, store.Options{BackupDir: filepath.Join(cfg.StateDir, "backups")})
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	defer db.Close()
	v, _ := store.SchemaVersion(db.R)
	fmt.Fprintf(stdout, "schema version %d\n", v)
	return 0
}

// build opens everything the server needs.
func build(cfg *config.Config, secret []byte, log *slog.Logger, stderr io.Writer) (*api.Server, error) {
	var clk clock.Clock = clock.Real{}
	if cfg.TestClockFile != "" && cfg.Test() {
		clk = clock.NewFileClock(cfg.TestClockFile, clk)
	}
	db, err := store.Open(cfg.DBPath, store.Options{Now: clk.Now, BackupDir: filepath.Join(cfg.StateDir, "backups")})
	if err != nil {
		return nil, err
	}
	var mailer mail.Mailer
	switch {
	case cfg.SMTPAddr != "":
		pass := ""
		if cfg.SMTPPasswordFile != "" {
			if pass, err = mail.ReadCredential(cfg.SMTPPasswordFile, os.Getenv("CREDENTIALS_DIRECTORY")); err != nil {
				db.Close()
				return nil, err
			}
		}
		mailer, err = mail.NewSMTP(mail.SMTPConfig{Addr: cfg.SMTPAddr, From: cfg.MailFrom, TLS: cfg.SMTPTLS, User: cfg.SMTPUser, Password: pass, Host: cfg.PublicHost(), Clock: clk})
	case cfg.MailOutboxDir != "":
		mailer, err = mail.NewFile(cfg.MailOutboxDir, clk, cfg.Production())
	case cfg.Production():
		mailer = mail.Unconfigured()
	default:
		mailer = mail.NewLog(stderr)
	}
	if err != nil {
		db.Close()
		return nil, err
	}
	mail.SetOperator(cfg.OwnerName) // the "run by" line in the footer of every mail
	srv, err := api.New(api.Options{Config: cfg, DB: db, Clock: clk, Mailer: mailer, Logger: log, Secret: secret, Version: version.Version(), Unlimited: cfg.TestUnlimited && cfg.Test()})
	if err != nil {
		db.Close()
		return nil, err
	}
	return srv, nil
}

func serve(ctx context.Context, cfg *config.Config, _ []string, _ func(string) string, _, stderr io.Writer) int {
	log := api.NewLogger(stderr, level(cfg))
	secret, err := cfg.Prepare()
	if err != nil {
		log.Error("cannot start", "err", err.Error())
		return 1
	}
	for _, w := range cfg.Warnings() {
		log.Warn(w)
	}
	srv, err := build(cfg, secret, log, stderr)
	if err != nil {
		log.Error("cannot start", "err", err.Error())
		return 1
	}
	defer srv.DB.Close()
	ln, err := net.Listen("tcp", cfg.Listen)
	if err != nil {
		log.Error("cannot listen", "err", err.Error())
		return 1
	}
	log.Info("listening", "addr", ln.Addr().String(), "version", version.Version(), "env", cfg.Env)
	stopHup := ignoreHangup(ctx, log)
	defer stopHup()
	if err := srv.Run(ctx, ln); err != nil && !errors.Is(err, context.Canceled) {
		log.Error("server stopped", "err", err.Error())
		return 1
	}
	log.Info("stopped")
	return 0
}

// ignoreHangup keeps a SIGHUP from stopping the server while it serves (SA-05: a Go program with no handler exits
// on SIGHUP). The settings are not reloaded: systemd reads the root-only settings file once, when it starts the
// service, so the process has nothing new to read; the log line says to restart, which drains requests in flight
// (server.md "As built"). It returns a function that stops the handling.
func ignoreHangup(ctx context.Context, log *slog.Logger) (stop func()) {
	hup := make(chan os.Signal, 1)
	signal.Notify(hup, syscall.SIGHUP)
	done := make(chan struct{})
	go func() {
		for {
			select {
			case <-hup:
				log.Warn("SIGHUP received and ignored: settings are read only at start; restart the service (systemctl restart interesting-rocks) to change them")
			case <-ctx.Done():
				return
			case <-done:
				return
			}
		}
	}()
	return func() {
		signal.Stop(hup)
		close(done)
	}
}

func prune(ctx context.Context, cfg *config.Config, _ []string, _ func(string) string, stdout, stderr io.Writer) int {
	log := api.NewLogger(stderr, level(cfg))
	secret, err := cfg.Prepare()
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	srv, err := build(cfg, secret, log, stderr)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	defer srv.DB.Close()
	pctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	if err := srv.Prune(pctx); err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	fmt.Fprintln(stdout, "pruned")
	return 0
}
