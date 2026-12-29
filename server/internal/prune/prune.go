// Package prune is the retention side of the daily clean-up (design server.md 3.4, D-SRV-09) that is not sign-in's
// (auth.Prune removes logins, deletion requests, browser sessions, idle anonymous devices, the mail log and old
// blocked addresses), the timer that runs the clean-up, and the database backup.
//
// Every rule takes the time as a value, so tests drive it with the fake clock.
package prune

import (
	"compress/gzip"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"time"

	"interestingrocks/internal/clock"
	"interestingrocks/internal/store"
)

// The retention table of design 3.4, for the tables this package prunes.
const (
	WithdrawnKept     = 30 * 24 * time.Hour  // a withdrawn report, then deleted (its parts follow)
	PendingKept       = 90 * 24 * time.Hour  // a pending part, then stale
	RemovedMarkerKept = 400 * 24 * time.Hour // a status removal marker (clients full-resync after 300 days)
	DeclinedKept      = 180 * 24 * time.Hour // a declined suggestion, counted from its last change
	DataAnswerKept    = 180 * 24 * time.Hour // the owner's answer to a data change held back (decision I-93), from when he gave it
	OptimiseEvery     = 7 * 24 * time.Hour   // PRAGMA optimize
	FirstRunAfter     = time.Minute          // the first clean-up after start
)

const metaLastOptimise = "last_optimize"

func init() {
	store.RegisterQuery("prune.last_optimize", "SELECT value FROM meta WHERE key = 'last_optimize'")
}

// Result counts, by table, what one run changed; "optimize" is 1 when PRAGMA optimize ran.
type Result map[string]int64

type step struct {
	name    string
	queries []string // run in order in one transaction; the last one's affected rows are counted
	cutoff  time.Duration
}

var steps = []step{
	{"report_parts", []string{"UPDATE report_parts SET review = 'stale' WHERE review = 'pending' AND created_at < ?"}, PendingKept},
	{"reports", []string{
		"UPDATE corrections SET report_seq = NULL WHERE report_seq IN (SELECT seq FROM reports WHERE status = 'withdrawn' AND withdrawn_at < ?)",
		"DELETE FROM reports WHERE status = 'withdrawn' AND withdrawn_at < ?",
	}, WithdrawnKept},
	{"place_status", []string{"DELETE FROM place_status WHERE removed = 1 AND changed_at < ?"}, RemovedMarkerKept},
	{"suggestions", []string{"DELETE FROM suggestions WHERE status = 'declined' AND updated_at < ?"}, DeclinedKept},
	{"data_answers", []string{"DELETE FROM data_answers WHERE at < ?"}, DataAnswerKept},
}

// Retention applies the rules at time now, each table in its own transaction so one failure does not stop the
// rest, then runs PRAGMA optimize when a week has passed since it last did. It returns the counts and every
// error joined.
func Retention(ctx context.Context, db *store.DB, now time.Time) (Result, error) {
	res := Result{}
	var errs []error
	for _, st := range steps {
		cut := now.Add(-st.cutoff).Unix()
		var n int64
		err := db.Tx(ctx, func(tx *sql.Tx) error {
			for _, q := range st.queries {
				r, err := tx.ExecContext(ctx, q, cut)
				if err != nil {
					return err
				}
				n, _ = r.RowsAffected()
			}
			return nil
		})
		if err != nil {
			errs = append(errs, fmt.Errorf("prune %s: %w", st.name, err))
			n = 0
		}
		res[st.name] = n
	}
	last, err := lastOptimise(ctx, db)
	if err != nil {
		errs = append(errs, fmt.Errorf("prune optimize: %w", err))
	} else if last == 0 || now.Unix()-last >= int64(OptimiseEvery/time.Second) {
		if _, err := db.W.ExecContext(ctx, "PRAGMA optimize"); err != nil {
			errs = append(errs, fmt.Errorf("prune optimize: %w", err))
		} else if err := db.Tx(ctx, func(tx *sql.Tx) error {
			_, err := tx.ExecContext(ctx, "INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
				metaLastOptimise, strconv.FormatInt(now.Unix(), 10))
			return err
		}); err != nil {
			errs = append(errs, fmt.Errorf("prune optimize: %w", err))
		} else {
			res["optimize"] = 1
		}
	}
	return res, errors.Join(errs...)
}

// lastOptimise is when PRAGMA optimize last ran (Unix seconds), 0 for never.
func lastOptimise(ctx context.Context, db *store.DB) (int64, error) {
	var v string
	err := db.R.QueryRowContext(ctx, "SELECT value FROM meta WHERE key = 'last_optimize'").Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	n, _ := strconv.ParseInt(v, 10, 64)
	return n, nil
}

// NextRun is the first moment strictly after now at hour:00 in now's time zone (the server's local time).
func NextRun(now time.Time, hour int) time.Time {
	at := time.Date(now.Year(), now.Month(), now.Day(), hour, 0, 0, 0, now.Location())
	if !at.After(now) {
		at = time.Date(now.Year(), now.Month(), now.Day()+1, hour, 0, 0, 0, now.Location())
	}
	return at
}

// Loop runs run FirstRunAfter after start and then at every PRUNE_HOUR, until ctx ends. Time comes from clk and
// waiting from wait (time.After in the program, a fake in tests).
func Loop(ctx context.Context, clk clock.Clock, hour int, wait func(time.Duration) <-chan time.Time, run func(context.Context)) {
	d := FirstRunAfter
	for {
		select {
		case <-ctx.Done():
			return
		case <-wait(d):
		}
		if ctx.Err() != nil {
			return
		}
		run(ctx)
		now := clk.Now()
		d = NextRun(now, hour).Sub(now)
	}
}

var backupName = regexp.MustCompile(`^rocks-\d{8}\.db\.gz$`)

// Backup writes a consistent copy of the database to dir as rocks-<yyyymmdd>.db.gz (mode 0600) and keeps only the
// newest keep backups there. The copy is made by VACUUM INTO (never a file copy of a WAL database), checked by
// reopening it with PRAGMA quick_check, then compressed; the temporary files are removed whatever happens.
func Backup(ctx context.Context, db *store.DB, dir string, now time.Time, keep int) (string, error) {
	if keep < 1 {
		keep = 1
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("backup: %w", err)
	}
	stamp := now.UTC().Format("20060102")
	final := filepath.Join(dir, "rocks-"+stamp+".db.gz")
	tmpDB := filepath.Join(dir, "rocks-"+stamp+".db.tmp")
	tmpGz := final + ".tmp"
	defer os.Remove(tmpDB)
	defer os.Remove(tmpGz)
	_ = os.Remove(tmpDB)
	if _, err := db.W.ExecContext(ctx, "VACUUM INTO ?", tmpDB); err != nil {
		return "", fmt.Errorf("backup: VACUUM INTO: %w", err)
	}
	if err := quickCheck(tmpDB); err != nil {
		return "", fmt.Errorf("backup: the copy does not check: %w", err)
	}
	if err := gzipFile(tmpDB, tmpGz); err != nil {
		return "", fmt.Errorf("backup: %w", err)
	}
	if err := os.Rename(tmpGz, final); err != nil {
		return "", fmt.Errorf("backup: %w", err)
	}
	if err := keepNewest(dir, keep); err != nil {
		return final, fmt.Errorf("backup: removing old backups: %w", err)
	}
	return final, nil
}

func quickCheck(path string) error {
	raw, err := store.OpenRaw(path)
	if err != nil {
		return err
	}
	defer raw.Close()
	var res string
	if err := raw.QueryRow("PRAGMA quick_check").Scan(&res); err != nil {
		return err
	}
	if res != "ok" {
		return errors.New(res)
	}
	return nil
}

func gzipFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	zw, _ := gzip.NewWriterLevel(out, gzip.BestCompression)
	if _, err := io.Copy(zw, in); err != nil {
		out.Close()
		return err
	}
	if err := zw.Close(); err != nil {
		out.Close()
		return err
	}
	if err := out.Sync(); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// keepNewest deletes the oldest rocks-<yyyymmdd>.db.gz files beyond keep; other files are not touched.
func keepNewest(dir string, keep int) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	var names []string
	for _, e := range entries {
		if e.Type().IsRegular() && backupName.MatchString(e.Name()) {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	var errs []error
	for len(names) > keep {
		if err := os.Remove(filepath.Join(dir, names[0])); err != nil {
			errs = append(errs, err)
		}
		names = names[1:]
	}
	return errors.Join(errs...)
}
