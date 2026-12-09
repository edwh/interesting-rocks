package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"interestingrocks/internal/clock"
	"interestingrocks/internal/config"
	retention "interestingrocks/internal/prune"
	"interestingrocks/internal/store"
)

// rocks-server backup [--to DIR]
//
// Writes a consistent copy of the database to DIR (default $STATE_DIR/backups) as rocks-<yyyymmdd>.db.gz, checked
// and compressed by prune.Backup, keeps the newest BACKUP_KEEP there, and prints the path (design server.md 15).
// rocks-backup.timer runs it daily as the service user.
//
// The database is opened with store.OpenWriter, which applies no migration: a backup copies the database as it
// is, so a backup taken before an upgrade holds the old schema. VACUUM INTO needs the writer connection, and runs
// beside a serving process (SQLite's WAL lets it read a consistent snapshot while the server writes). A missing
// database is refused rather than created.
func init() {
	commands["backup"] = backupCommand
}

func backupCommand(ctx context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	fl := flag.NewFlagSet("backup", flag.ContinueOnError)
	fl.SetOutput(stderr)
	to := fl.String("to", "", "folder for the backups (default $STATE_DIR/backups)")
	if err := fl.Parse(args); err != nil {
		return 2
	}
	if *to == "" {
		*to = filepath.Join(cfg.StateDir, "backups")
	}
	if _, err := os.Stat(cfg.DBPath); errors.Is(err, fs.ErrNotExist) {
		fmt.Fprintf(stderr, "backup: no database at %s\n", cfg.DBPath)
		return 1
	} else if err != nil {
		fmt.Fprintln(stderr, "backup:", err)
		return 1
	}
	var clk clock.Clock = clock.Real{}
	if cfg.TestClockFile != "" && cfg.Test() {
		clk = clock.NewFileClock(cfg.TestClockFile, clk)
	}
	w, err := store.OpenWriter(cfg.DBPath)
	if err != nil {
		fmt.Fprintln(stderr, "backup:", err)
		return 1
	}
	db := &store.DB{W: w, R: w, Path: cfg.DBPath}
	defer w.Close()
	bctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	path, err := retention.Backup(bctx, db, *to, clk.Now(), cfg.BackupKeep)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	fmt.Fprintln(stdout, path)
	return 0
}
