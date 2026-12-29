// Package storage tells the owner by email that something is filling up, well before it is full (decision I-82): the disks the
// server writes to, the number of files they can hold, and the space set aside for photos. Each of them is told apart and
// keeps its own record, so an email about one never holds back an email about another, and the review notices and the hourly
// mail ceiling have no say in it.
//
// The database has no limit of its own: it grows on the disk of STATE_DIR, and is told with it.
package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"

	"interestingrocks/internal/mail"
	"interestingrocks/internal/store"
)

// CheckEvery is how often the running server looks.
const CheckEvery = 10 * time.Minute

// Levels: how bad it is.
const (
	Fine = iota
	Low  // LowAt of it is used
	High // HighAt of it is used, or what is left is close to the floor
	Full // the server has begun to refuse things
)

// The shares used from which Low and High count, and how far a use must fall below one before it counts as over, so that a
// value going to and fro across the line is not told each time.
const (
	LowAt  = 0.80
	HighAt = 0.90
	margin = 0.02
)

// again is how long after an email the same thing at the same level is told once more. A worse level is told at once.
var again = [...]time.Duration{Low: 7 * 24 * time.Hour, High: 24 * time.Hour, Full: 24 * time.Hour}

// Use is how full one thing is.
type Use struct {
	Key         string // names its record, for ever: "disk:/var/lib/x"
	Kind        string // disk | files | photos: which words tell it
	Where       string // the folder, for a disk
	Used, Total int64
	// Floor is what has to be left: with less, the server refuses new things (Full).
	Floor int64
}

// Left is what is left, never below 0.
func (u Use) Left() int64 { return max(u.Total-u.Used, 0) }

// Percent is the share used, rounded down.
func (u Use) Percent() int {
	if u.Total <= 0 {
		return 0
	}
	return int(100 * float64(u.Used) / float64(u.Total))
}

// Level is how bad a use is; slack moves every line down a little (see margin).
func (u Use) Level(slack float64) int {
	if u.Total <= 0 {
		return Fine
	}
	share, left := float64(u.Used)/float64(u.Total), float64(u.Left())
	switch {
	case left < float64(u.Floor)*(1+slack) || left == 0:
		return Full
	case share >= HighAt-slack || left < 3*float64(u.Floor)*(1+slack):
		return High
	case share >= LowAt-slack:
		return Low
	}
	return Fine
}

// Record is what was last told of one thing.
type Record struct {
	Level int
	Sent  int64 // unix seconds
}

// Next decides: the record to keep, and whether to send an email now.
func Next(r Record, u Use, now time.Time) (next Record, send bool) {
	if l := u.Level(0); l > r.Level || l == r.Level && l > Fine && now.Unix()-r.Sent >= int64(again[l]/time.Second) {
		return Record{Level: l, Sent: now.Unix()}, true
	}
	return Record{Level: min(r.Level, u.Level(margin)), Sent: r.Sent}, false
}

const recordSQL = `SELECT value FROM meta WHERE key = ?`

func init() { store.RegisterQuery("storage.record", recordSQL) }

func metaKey(key string) string { return "storage_alert:" + key }

// Watcher checks and tells. Its exported fields are set once.
type Watcher struct {
	DB   *store.DB
	Mail mail.Mailer
	Log  *slog.Logger
	To   func() []string
	Link string
	// Uses measures everything that can fill up.
	Uses func(ctx context.Context) ([]Use, error)

	mu sync.Mutex
	// told holds the records too, because a full disk may refuse to keep them: without it every check would send again.
	told map[string]Record
}

func (w *Watcher) record(ctx context.Context, key string) Record {
	if r, ok := w.told[key]; ok {
		return r
	}
	var v string
	var r Record
	if err := w.DB.R.QueryRowContext(ctx, recordSQL, metaKey(key)).Scan(&v); err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			w.Log.Warn("storage alert: the last one cannot be read", "of", key, "err", err.Error())
		}
		return r
	}
	level, sent, _ := strings.Cut(v, " ")
	r.Level, _ = strconv.Atoi(level)
	r.Sent, _ = strconv.ParseInt(sent, 10, 64)
	if r.Level < Fine || r.Level > Full {
		return Record{}
	}
	return r
}

func (w *Watcher) keep(ctx context.Context, key string, r Record) {
	w.told[key] = r
	err := w.DB.Tx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
			metaKey(key), strconv.Itoa(r.Level)+" "+strconv.FormatInt(r.Sent, 10))
		return err
	})
	if err != nil {
		w.Log.Warn("storage alert: kept in memory only", "of", key, "err", err.Error())
	}
}

// Check measures everything once and sends the emails that are due, one for each thing. An email that could not be sent is
// tried again at the next check. The error joins what could not be measured or sent.
func (w *Watcher) Check(ctx context.Context, now time.Time) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.Log == nil {
		w.Log = slog.New(slog.NewJSONHandler(io.Discard, nil))
	}
	if w.told == nil {
		w.told = map[string]Record{}
	}
	uses, err := w.Uses(ctx)
	errs := []error{err}
	for _, u := range uses {
		was := w.record(ctx, u.Key)
		next, send := Next(was, u, now)
		if send {
			w.Log.Error("storage is filling up", "of", u.Key, "percent", u.Percent(), "level", next.Level)
			if err := w.tell(ctx, u, next.Level, false); err != nil {
				errs = append(errs, fmt.Errorf("storage alert of %s: %w", u.Key, err))
				continue
			}
		}
		if next != was {
			w.keep(ctx, u.Key, next)
		}
	}
	return errors.Join(errs...)
}

// tell sends one email to every address; it fails only when none could be reached.
func (w *Watcher) tell(ctx context.Context, u Use, level int, test bool) error {
	to := w.To()
	if len(to) == 0 {
		return errors.New("nobody to tell: neither ALERT_EMAILS nor REVIEWER_EMAILS is set")
	}
	var errs []error
	for _, addr := range to {
		sctx, cancel := context.WithTimeout(ctx, mail.SendTimeout)
		err := w.Mail.Send(sctx, mail.StorageAlert(addr, w.Link, mail.StorageUse{Kind: u.Kind, Where: u.Where, Percent: u.Percent(), Left: u.Left(), Full: level == Full, Test: test}))
		cancel()
		if err != nil {
			errs = append(errs, err)
		}
	}
	if len(errs) == len(to) {
		return errors.Join(errs...)
	}
	return nil
}

// Test sends one email about the first thing measured, marked as a test, whatever its level, and keeps no record of it.
func (w *Watcher) Test(ctx context.Context) error {
	uses, err := w.Uses(ctx)
	if len(uses) == 0 {
		return errors.Join(err, errors.New("nothing could be measured"))
	}
	return w.tell(ctx, uses[0], uses[0].Level(0), true)
}
