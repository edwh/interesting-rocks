package api

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"time"

	"interestingrocks/internal/prune"
)

func init() {
	// The retention rules of design 3.4 that are not sign-in's: withdrawn reports after 30 days, pending parts stale
	// after 90, removal markers after 400 days, declined suggestions after 180, and the weekly PRAGMA optimize.
	RegisterPrune("retention", func(ctx context.Context, s *Server) error {
		res, err := prune.Retention(ctx, s.DB, s.Clock.Now())
		s.log.Info("pruned", "step", "retention", "reports", res["reports"], "report_parts", res["report_parts"],
			"place_status", res["place_status"], "suggestions", res["suggestions"], "optimize", res["optimize"])
		return err
	})
	// The copies the migration makes before it changes an existing database (store.Options.BackupDir) hold every
	// account of that day, so they would keep deleted accounts for ever (SD-5). They are kept 30 days, the
	// deletion promise of the privacy notice; the daily backups have their own count (BACKUP_KEEP).
	RegisterPrune("pre-migrate copies", func(ctx context.Context, s *Server) error {
		dir := filepath.Join(s.Cfg.StateDir, "backups")
		entries, err := os.ReadDir(dir)
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		cut := s.Clock.Now().Add(-PreMigrateKept)
		var errs []error
		removed := 0
		for _, e := range entries {
			if !e.Type().IsRegular() || !preMigrateName.MatchString(e.Name()) {
				continue
			}
			info, err := e.Info()
			if err != nil {
				errs = append(errs, err)
				continue
			}
			if info.ModTime().Before(cut) {
				if err := os.Remove(filepath.Join(dir, e.Name())); err != nil {
					errs = append(errs, err)
					continue
				}
				removed++
			}
		}
		s.log.Info("pruned", "step", "pre-migrate copies", "removed", removed)
		return errors.Join(errs...)
	})
}

// PreMigrateKept is how long a pre-migrate copy of the database is kept.
const PreMigrateKept = 30 * 24 * time.Hour

var preMigrateName = regexp.MustCompile(`^pre-migrate-\d+\.db$`)
