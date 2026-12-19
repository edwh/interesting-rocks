package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"

	"interestingrocks/internal/appversion"
	"interestingrocks/internal/config"
	"interestingrocks/internal/store"
)

// rocks-server app-version show
// rocks-server app-version min <android|ios|web> <version|off>
// rocks-server app-version recommend <android|ios|web> <version|off>
//
// The oldest app the server works with, per platform, and the version people are told to update to (package
// appversion; docs/app/app-versions.md). Changes the meta table of the server's database directly, beside a serving
// process, which reads the rules again within 10 seconds: no deploy and no restart. Each change prints `show` after it.
// Run on the host as the service user. A missing database is refused rather than created.
func init() {
	commands["app-version"] = appVersionCommand
}

const appVersionUsage = `usage: rocks-server app-version show
       rocks-server app-version min <android|ios|web> <version|off>
       rocks-server app-version recommend <android|ios|web> <version|off>`

func appVersionCommand(ctx context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	if len(args) == 0 || !(args[0] == "show" && len(args) == 1 || (args[0] == "min" || args[0] == "recommend") && len(args) == 3) {
		fmt.Fprintln(stderr, appVersionUsage)
		return 2
	}
	if _, err := os.Stat(cfg.DBPath); errors.Is(err, fs.ErrNotExist) {
		fmt.Fprintf(stderr, "app-version: no database at %s\n", cfg.DBPath)
		return 1
	} else if err != nil {
		fmt.Fprintln(stderr, "app-version:", err)
		return 1
	}
	w, err := store.OpenWriter(cfg.DBPath)
	if err != nil {
		fmt.Fprintln(stderr, "app-version:", err)
		return 1
	}
	defer w.Close()
	db := &store.DB{W: w, R: w, Path: cfg.DBPath}
	if args[0] != "show" {
		kind := "min"
		if args[0] == "recommend" {
			kind = "recommended"
		}
		if err := appversion.Set(ctx, db, kind, args[1], args[2]); err != nil {
			if errors.Is(err, appversion.ErrBad) {
				fmt.Fprintf(stderr, "app-version: the platform is android, ios or web, and the version three numbers such as 0.9.0, or off\n%s\n", appVersionUsage)
				return 2
			}
			fmt.Fprintln(stderr, "app-version:", err)
			return 1
		}
	}
	rules, err := appversion.Load(ctx, w)
	if err != nil {
		fmt.Fprintln(stderr, "app-version:", err)
		return 1
	}
	or := func(v string) string {
		if v == "" {
			return "none"
		}
		return v
	}
	for _, p := range appversion.Platforms {
		r := rules[p]
		fmt.Fprintf(stdout, "%-8s minimum %-10s recommended %s\n", p, or(r.Min), or(r.Recommended))
	}
	if cfg.MinAppVersion != "" {
		fmt.Fprintf(stdout, "MIN_APP_VERSION %s also applies to every platform\n", cfg.MinAppVersion)
	}
	return 0
}
