package reports

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"interestingrocks/internal/status"
	"interestingrocks/internal/store"
)

// Limits of E11 (api.md 8.1) that must survive a restart, so they are counted in SQL.
const (
	PerPlacePerDay = 5
	MaxActive      = 2000
	PerDay         = 150
	WithdrawnShown = 30 * 24 * time.Hour
)

// Errors the API maps to its codes.
var (
	ErrIDConflict      = errors.New("reports: different content for this id")
	ErrTooManyForPlace = errors.New("reports: more than 5 reports for one place on one day")
	ErrReportLimit     = errors.New("reports: the account holds the maximum of active reports")
	ErrNotFound        = errors.New("reports: not found")
)

// DailyLimitError is the 150-a-day limit; RetryAfterS says when the oldest report of the window leaves it.
type DailyLimitError struct{ RetryAfterS int }

func (e *DailyLimitError) Error() string {
	return "reports: daily limit, retry after " + strconv.Itoa(e.RetryAfterS) + " s"
}

// RecomputeError says the report was stored but the community status of its place could not be recomputed. The
// answer to the caller is unchanged; the next recompute of the place puts it right.
type RecomputeError struct{ Err error }

func (e *RecomputeError) Error() string { return "reports: status recompute failed: " + e.Err.Error() }
func (e *RecomputeError) Unwrap() error { return e.Err }

const itemSelect = `SELECT seq, id, place_id, layer, day, outcome, status, created_at, body FROM reports`

func init() {
	store.RegisterQuery("reports.list", itemSelect+` WHERE user_id = ? AND seq < ? AND (status = 'active' OR withdrawn_at >= ?) ORDER BY seq DESC LIMIT ?`)
	store.RegisterQuery("reports.list_place", itemSelect+` WHERE user_id = ? AND place_id = ? AND seq < ? AND (status = 'active' OR withdrawn_at >= ?) ORDER BY seq DESC LIMIT ?`)
	store.RegisterQuery("reports.get", itemSelect+` WHERE user_id = ? AND id = ?`)
	store.RegisterQuery("reports.parts_of", `SELECT part, review FROM report_parts WHERE report_seq = ?`)
	store.RegisterQuery("reports.places_of_user", `SELECT DISTINCT place_id FROM reports WHERE user_id = ?`)
}

// PartState is one reviewable part and its review state.
type PartState struct {
	Part   string `json:"part"`
	Review string `json:"review"`
}

// Item is a stored report as the API shows it to its author.
type Item struct {
	Seq        int64
	ID         string
	PlaceID    string
	Layer      string
	Day        string
	Outcome    string
	Status     string
	CreatedDay string
	Parts      []PartState
	Body       string // the canonical report
}

// Summary is the E11 answer.
func (it Item) Summary() map[string]any {
	return map[string]any{
		"id": it.ID, "placeId": it.PlaceID, "layer": it.Layer, "day": it.Day, "outcome": it.Outcome,
		"status": it.Status, "createdDay": it.CreatedDay, "parts": it.partsOrEmpty(),
	}
}

// Listed is the E12 and E13 shape.
func (it Item) Listed() map[string]any {
	return map[string]any{
		"id": it.ID, "status": it.Status, "createdDay": it.CreatedDay, "parts": it.partsOrEmpty(),
		"report": json.RawMessage(it.Body),
	}
}

func (it Item) partsOrEmpty() []PartState {
	if it.Parts == nil {
		return []PartState{}
	}
	return it.Parts
}

// Day formats an instant as the UTC day.
func Day(t time.Time) string { return t.UTC().Format("2006-01-02") }

type querier interface {
	QueryContext(ctx context.Context, q string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, q string, args ...any) *sql.Row
}

func scanItem(row interface{ Scan(...any) error }) (Item, error) {
	var it Item
	var created int64
	if err := row.Scan(&it.Seq, &it.ID, &it.PlaceID, &it.Layer, &it.Day, &it.Outcome, &it.Status, &created, &it.Body); err != nil {
		return Item{}, err
	}
	it.CreatedDay = Day(time.Unix(created, 0))
	return it, nil
}

var partOrder = map[string]int{"position": 0, "gone": 1, "access": 2, "note": 9}

func partRank(p string) int {
	if strings.HasPrefix(p, "detail:") {
		n, _ := strconv.Atoi(p[7:])
		return 3 + n
	}
	return partOrder[p]
}

func loadParts(ctx context.Context, q querier, it *Item) error {
	rows, err := q.QueryContext(ctx, `SELECT part, review FROM report_parts WHERE report_seq = ?`, it.Seq)
	if err != nil {
		return err
	}
	defer rows.Close()
	it.Parts = nil
	for rows.Next() {
		var p PartState
		if err := rows.Scan(&p.Part, &p.Review); err != nil {
			return err
		}
		it.Parts = append(it.Parts, p)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	// Order as api.md lists them: position, gone, access, detail:n, note.
	for i := 1; i < len(it.Parts); i++ {
		for j := i; j > 0 && partRank(it.Parts[j].Part) < partRank(it.Parts[j-1].Part); j-- {
			it.Parts[j], it.Parts[j-1] = it.Parts[j-1], it.Parts[j]
		}
	}
	return nil
}

// Create stores a validated report for an account (E11), in one transaction, then recomputes the place's status.
// It is idempotent on (account, id): the same content again returns the stored item with created false (even when
// it was withdrawn since); different content is ErrIDConflict. A replay is answered before any limit is counted,
// so a retry after a lost answer is never refused by a limit the first attempt used up (D-API-35).
func Create(ctx context.Context, db *store.DB, now time.Time, userID int64, r *Report) (it Item, created bool, err error) {
	body := Canonical(r)
	hash := r.Hash()
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		var seq int64
		var stored []byte
		e := tx.QueryRowContext(ctx, `SELECT seq, body_hash FROM reports WHERE user_id = ? AND id = ?`, userID, r.ID).Scan(&seq, &stored)
		switch {
		case e == nil:
			if !bytes.Equal(stored, hash) {
				return ErrIDConflict
			}
			it, e = scanItem(tx.QueryRowContext(ctx, itemSelect+` WHERE seq = ?`, seq))
			if e != nil {
				return e
			}
			return loadParts(ctx, tx, &it)
		case !errors.Is(e, sql.ErrNoRows):
			return e
		}
		var n int64
		if e := tx.QueryRowContext(ctx, `SELECT count(*) FROM reports WHERE user_id = ? AND place_id = ? AND day = ?`, userID, r.Place.ID, r.Day).Scan(&n); e != nil {
			return e
		}
		if n >= PerPlacePerDay {
			return ErrTooManyForPlace
		}
		if e := tx.QueryRowContext(ctx, `SELECT count(*) FROM reports WHERE user_id = ? AND status = 'active'`, userID).Scan(&n); e != nil {
			return e
		}
		if n >= MaxActive {
			return ErrReportLimit
		}
		var oldest int64
		since := now.Add(-24 * time.Hour).Unix()
		if e := tx.QueryRowContext(ctx, `SELECT count(*), COALESCE(min(created_at), 0) FROM reports WHERE user_id = ? AND created_at > ?`, userID, since).Scan(&n, &oldest); e != nil {
			return e
		}
		if n >= PerDay {
			wait := int(oldest + 24*3600 - now.Unix())
			if wait < 1 {
				wait = 1
			}
			return &DailyLimitError{RetryAfterS: wait}
		}
		band := "unknown"
		if r.Presence != nil {
			band = r.Presence.Band
		}
		var cond, access any
		if r.Condition != nil {
			cond = *r.Condition
		}
		if r.Access != nil {
			access = *r.Access
		}
		gone := 0
		if r.Gone {
			gone = 1
		}
		res, e := tx.ExecContext(ctx, `INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, condition, access, gone, needs, body, body_hash, flags, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			r.ID, userID, r.Place.ID, r.Place.Layer, r.Day, r.Outcome, band, cond, access, gone, strings.Join(r.Needs, ","), string(body), hash, r.Flags(), now.Unix())
		if e != nil {
			return e
		}
		seq, _ = res.LastInsertId()
		for _, p := range r.Parts() {
			if _, e := tx.ExecContext(ctx, `INSERT INTO report_parts(report_seq, part, created_at) VALUES (?, ?, ?)`, seq, p, now.Unix()); e != nil {
				return e
			}
		}
		it, e = scanItem(tx.QueryRowContext(ctx, itemSelect+` WHERE seq = ?`, seq))
		if e != nil {
			return e
		}
		created = true
		return loadParts(ctx, tx, &it)
	})
	if err != nil {
		return Item{}, false, err
	}
	if created {
		if e := status.Recompute(ctx, db, now, r.Place.ID); e != nil {
			return it, created, &RecomputeError{e}
		}
	}
	return it, created, nil
}

// List returns an account's reports, newest first (E12). before is the cursor (0 for the first page); next is 0 on
// the last page. Withdrawn reports are listed for 30 days.
func List(ctx context.Context, db *store.DB, now time.Time, userID int64, place string, before int64, limit int) (items []Item, next int64, err error) {
	if before <= 0 {
		before = 1 << 62
	}
	shown := now.Add(-WithdrawnShown).Unix()
	var rows *sql.Rows
	if place != "" {
		rows, err = db.R.QueryContext(ctx, itemSelect+` WHERE user_id = ? AND place_id = ? AND seq < ? AND (status = 'active' OR withdrawn_at >= ?) ORDER BY seq DESC LIMIT ?`,
			userID, place, before, shown, limit+1)
	} else {
		rows, err = db.R.QueryContext(ctx, itemSelect+` WHERE user_id = ? AND seq < ? AND (status = 'active' OR withdrawn_at >= ?) ORDER BY seq DESC LIMIT ?`,
			userID, before, shown, limit+1)
	}
	if err != nil {
		return nil, 0, fmt.Errorf("list reports: %w", err)
	}
	for rows.Next() {
		it, e := scanItem(rows)
		if e != nil {
			rows.Close()
			return nil, 0, fmt.Errorf("list reports: %w", e)
		}
		items = append(items, it)
	}
	e := rows.Err()
	rows.Close()
	if e != nil {
		return nil, 0, fmt.Errorf("list reports: %w", e)
	}
	if len(items) > limit {
		items = items[:limit]
		next = items[limit-1].Seq
	}
	for i := range items {
		if e := loadParts(ctx, db.R, &items[i]); e != nil {
			return nil, 0, fmt.Errorf("list reports: %w", e)
		}
	}
	if items == nil {
		items = []Item{}
	}
	return items, next, nil
}

// Get returns one of an account's reports; someone else's id is ErrNotFound.
func Get(ctx context.Context, db *store.DB, userID int64, id string) (Item, error) {
	it, err := scanItem(db.R.QueryRowContext(ctx, itemSelect+` WHERE user_id = ? AND id = ?`, userID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, ErrNotFound
	}
	if err != nil {
		return Item{}, fmt.Errorf("get report: %w", err)
	}
	if err := loadParts(ctx, db.R, &it); err != nil {
		return Item{}, fmt.Errorf("get report: %w", err)
	}
	return it, nil
}

// Withdraw marks an account's report withdrawn (E14), idempotently, and recomputes its place. Its pending parts
// leave the review queue because the queue reads active reports only; accepted parts and their corrections stay.
func Withdraw(ctx context.Context, db *store.DB, now time.Time, userID int64, id string) (Item, error) {
	var it Item
	changed := false
	err := db.Tx(ctx, func(tx *sql.Tx) error {
		var e error
		it, e = scanItem(tx.QueryRowContext(ctx, itemSelect+` WHERE user_id = ? AND id = ?`, userID, id))
		if errors.Is(e, sql.ErrNoRows) {
			return ErrNotFound
		}
		if e != nil {
			return e
		}
		if it.Status != "withdrawn" {
			if _, e := tx.ExecContext(ctx, `UPDATE reports SET status = 'withdrawn', withdrawn_at = ? WHERE seq = ?`, now.Unix(), it.Seq); e != nil {
				return e
			}
			it.Status = "withdrawn"
			changed = true
		}
		return loadParts(ctx, tx, &it)
	})
	if err != nil {
		return Item{}, err
	}
	if changed {
		if e := status.Recompute(ctx, db, now, it.PlaceID); e != nil {
			return it, &RecomputeError{e}
		}
	}
	return it, nil
}

// PlacesOfUser lists the places an account has reported, for the recompute after its reports go (account deletion,
// muting). Call it before deleting the account, then status.Recompute with the list after the commit.
func PlacesOfUser(ctx context.Context, q querier, userID int64) ([]string, error) {
	rows, err := q.QueryContext(ctx, `SELECT DISTINCT place_id FROM reports WHERE user_id = ?`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// Retention of design 3.4.
const (
	StaleAfter         = 90 * 24 * time.Hour // a pending part this old becomes stale
	WithdrawnDeleteAge = 30 * 24 * time.Hour // a withdrawn report this old is deleted
)

// PruneResult counts what Prune changed.
type PruneResult struct{ Stale, Deleted int64 }

// Prune marks pending parts older than StaleAfter stale, and deletes reports withdrawn more than 30 days ago (their
// corrections keep the facts and lose the number), each in its own transaction.
func Prune(ctx context.Context, db *store.DB, now time.Time) (PruneResult, error) {
	var res PruneResult
	err1 := db.Tx(ctx, func(tx *sql.Tx) error {
		r, err := tx.ExecContext(ctx, `UPDATE report_parts SET review = 'stale', decided_at = ? WHERE review = 'pending' AND created_at < ?`,
			now.Unix(), now.Add(-StaleAfter).Unix())
		if err != nil {
			return err
		}
		res.Stale, _ = r.RowsAffected()
		return nil
	})
	err2 := db.Tx(ctx, func(tx *sql.Tx) error {
		cut := now.Add(-WithdrawnDeleteAge).Unix()
		if _, err := tx.ExecContext(ctx, `UPDATE corrections SET report_seq = NULL WHERE report_seq IN
			(SELECT seq FROM reports WHERE status = 'withdrawn' AND withdrawn_at < ?)`, cut); err != nil {
			return err
		}
		r, err := tx.ExecContext(ctx, `DELETE FROM reports WHERE status = 'withdrawn' AND withdrawn_at < ?`, cut)
		if err != nil {
			return err
		}
		res.Deleted, _ = r.RowsAffected()
		return nil
	})
	return res, errors.Join(err1, err2)
}
