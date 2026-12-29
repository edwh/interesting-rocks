package api

import (
	"context"
	"errors"
	"sort"
	"sync"
	"time"

	"interestingrocks/internal/prune"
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
	var busy, pages, moved int
	if err := s.DB.W.QueryRowContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)").Scan(&busy, &pages, &moved); err != nil {
		errs = append(errs, err)
	} else if busy != 0 {
		// SQLite answers this as a row, not as an error. What was deleted stays readable in the WAL file until the next one.
		s.log.Warn("the WAL could not be emptied: a reader was in the way", "pages", pages, "moved", moved)
	}
	return errors.Join(errs...)
}

// RunPrune runs the prune 60 seconds after start and then once a day at PRUNE_HOUR (the clock's zone, the server's
// local time), until ctx ends. The time comes from the injected clock (prune.Loop), so a test drives it.
func (s *Server) RunPrune(ctx context.Context) {
	prune.Loop(ctx, s.Clock, s.Cfg.PruneHour, s.wait, func(ctx context.Context) { _ = s.Prune(ctx) })
}

// HourlyFunc is one hourly job. It does its own transactions and returns an error without stopping the others.
type HourlyFunc func(ctx context.Context, s *Server) error

var hourlyJobs = map[string]HourlyFunc{}

// RegisterHourly adds a job run at the top of every hour of the clock while the server runs (the maturity sweep of
// design 7.3). Call it from an init() function.
func RegisterHourly(name string, f HourlyFunc) {
	pruneMu.Lock()
	defer pruneMu.Unlock()
	if _, dup := hourlyJobs[name]; dup {
		panic("api: hourly job registered twice: " + name)
	}
	hourlyJobs[name] = f
}

// Hourly runs every hourly job once, in name order, and returns their errors joined.
func (s *Server) Hourly(ctx context.Context) error {
	pruneMu.Lock()
	names := make([]string, 0, len(hourlyJobs))
	for n := range hourlyJobs {
		names = append(names, n)
	}
	pruneMu.Unlock()
	sort.Strings(names)
	var errs []error
	for _, n := range names {
		pruneMu.Lock()
		f := hourlyJobs[n]
		pruneMu.Unlock()
		if err := f(ctx, s); err != nil {
			s.log.Error("hourly job failed", "job", n, "err", err.Error())
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

// RunHourly runs the hourly jobs at the top of every hour of the injected clock until ctx ends.
func (s *Server) RunHourly(ctx context.Context) {
	for {
		now := s.Clock.Now()
		select {
		case <-ctx.Done():
			return
		case <-s.wait(now.Truncate(time.Hour).Add(time.Hour).Sub(now)):
		}
		if ctx.Err() != nil {
			return
		}
		_ = s.Hourly(ctx)
	}
}
