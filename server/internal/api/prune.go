package api

import (
	"context"
	"errors"
	"sort"
	"sync"
	"time"
)

// PruneFunc is one step of the daily job. It does its own transactions and returns an error without stopping
// the other steps.
type PruneFunc func(ctx context.Context, s *Server) error

var (
	pruneMu    sync.Mutex
	pruneSteps = map[string]PruneFunc{}
)

// RegisterPrune adds a step to the daily prune (design 3.4). Call it from an init() function.
func RegisterPrune(name string, f PruneFunc) {
	pruneMu.Lock()
	defer pruneMu.Unlock()
	if _, dup := pruneSteps[name]; dup {
		panic("api: prune step registered twice: " + name)
	}
	pruneSteps[name] = f
}

func init() {
	RegisterPrune("signin", func(ctx context.Context, s *Server) error {
		res, err := s.Auth.Prune(ctx)
		if err == nil {
			s.log.Info("pruned", "step", "signin", "logins", res["logins"], "devices", res["devices"], "mail_log", res["mail_log"])
		}
		return err
	})
}

// Prune runs every registered step, in name order, each in its own failure scope, then checkpoints the WAL. It
// returns every step's error joined.
func (s *Server) Prune(ctx context.Context) error {
	pruneMu.Lock()
	names := make([]string, 0, len(pruneSteps))
	for n := range pruneSteps {
		names = append(names, n)
	}
	pruneMu.Unlock()
	sort.Strings(names)
	var errs []error
	for _, n := range names {
		pruneMu.Lock()
		f := pruneSteps[n]
		pruneMu.Unlock()
		if err := f(ctx, s); err != nil {
			s.log.Error("prune step failed", "step", n, "err", err.Error())
			errs = append(errs, err)
		}
	}
	if _, err := s.DB.W.ExecContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)"); err != nil {
		errs = append(errs, err)
	}
	return errors.Join(errs...)
}

// RunPrune runs the prune 60 seconds after start and then once a day at PRUNE_HOUR (server local time), until
// ctx ends.
func (s *Server) RunPrune(ctx context.Context) {
	next := time.NewTimer(60 * time.Second)
	defer next.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-next.C:
			_ = s.Prune(ctx)
			now := time.Now()
			at := time.Date(now.Year(), now.Month(), now.Day(), s.Cfg.PruneHour, 0, 0, 0, now.Location())
			if !at.After(now) {
				at = at.AddDate(0, 0, 1)
			}
			next.Reset(time.Until(at))
		}
	}
}
