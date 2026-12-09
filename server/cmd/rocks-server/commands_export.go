package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"path/filepath"
	"time"

	"interestingrocks/internal/clock"
	"interestingrocks/internal/config"
	"interestingrocks/internal/export"
	"interestingrocks/internal/store"
)

// rocks-server export-corrections [--out FILE] [--site URL] [--dry-run] [--redo BATCH]
//
// Writes the accepted corrections not yet exported to the file scripts/layers/apply-corrections.mjs reads (design
// server.md 8.3). Exit 0 when written (or nothing new), 2 when refused (a move out of the area; nothing marked),
// 1 on any other failure.
func init() {
	commands["export-corrections"] = exportCorrections
}

func exportCorrections(ctx context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("export-corrections", flag.ContinueOnError)
	fs.SetOutput(stderr)
	out := fs.String("out", "", "file to write (default <EXPORT_DIR>/corrections-<UTC yyyymmdd-hhmmss>.json)")
	site := fs.String("site", "", "site address written into the file (default PUBLIC_URL)")
	dry := fs.Bool("dry-run", false, "print the file and mark nothing")
	redo := fs.Int64("redo", 0, "write batch N again from its rows")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if *site == "" {
		*site = cfg.PublicURL
	}
	if _, err := cfg.Prepare(); err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	var clk clock.Clock = clock.Real{}
	if cfg.TestClockFile != "" && cfg.Test() {
		clk = clock.NewFileClock(cfg.TestClockFile, clk)
	}
	db, err := store.Open(cfg.DBPath, store.Options{Now: clk.Now, BackupDir: filepath.Join(cfg.StateDir, "backups")})
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	defer db.Close()
	rctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	res, err := export.Run(rctx, db, clk.Now(), export.Options{Out: *out, Dir: cfg.ExportDir, Site: *site, DryRun: *dry, Redo: *redo}, stdout)
	switch {
	case errors.Is(err, export.ErrNothing):
		fmt.Fprintln(stderr, "no new corrections")
		return 0
	case errors.Is(err, export.ErrRefused):
		fmt.Fprintln(stderr, err)
		return 2
	case err != nil:
		fmt.Fprintln(stderr, err)
		return 1
	}
	if *dry {
		fmt.Fprintln(stderr, res.Summary)
		return 0
	}
	fmt.Fprintf(stdout, "wrote %s (batch %d): %s\n", res.Path, res.Batch, res.Summary)
	return 0
}
