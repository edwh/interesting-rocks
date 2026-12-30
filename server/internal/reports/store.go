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
	PerPlace       = 60 // an account's reports of one place whatever day they claim, withdrawn ones included (I-81)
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
	store.RegisterQuery("reports.parts_of", partsOf)
	store.RegisterQuery("reports.places_of_user", `SELECT DISTINCT place_id FROM reports WHERE user_id = ?`)
}

// partsOf reads a report's parts, and for an accepted one whether its correction is on the map (decision I-97).
const partsOf = `SELECT p.part, p.review, CASE WHEN c.id IS NULL THEN '' WHEN c.exported_in IS NULL THEN 'due' ELSE 'live' END
	FROM report_parts p LEFT JOIN corrections c ON c.report_seq = p.report_seq AND c.part = p.part WHERE p.report_seq = ?`

// PartState is one reviewable part and its review state. Map says where an accepted correction has got to: "due" until the
// published map holds it, then "live". It is absent from a part that changes nothing on the map: one not accepted, a note
// kept private, or a detail the owner has to put right by hand.
type PartState struct {
	Part   string `json:"part"`
	Review string `json:"review"`
	Map    string `json:"map,omitempty"`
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
	rows, err := q.QueryContext(ctx, partsOf, it.Seq)
	if err != nil {
		return err
	}
	defer rows.Close()
	it.Parts = nil
	for rows.Next() {
		var p PartState
		if err := rows.Scan(&p.Part, &p.Review, &p.Map); err != nil {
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
		if e := tx.QueryRowContext(ctx, `SELECT count(*) FROM reports WHERE user_id = ? AND place_id = ?`, userID, r.Place.ID).Scan(&n); e != nil {
			return e
		}
		if n >= PerPlace {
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
		if e := status.MarkDueTx(ctx, tx, r.Place.ID); e != nil {
			return e
		}
		return loadParts(ctx, tx, &it)
	})
	if err != nil {
		return Item{}, false, err
	}
	if created {
		if e := status.Settle(ctx, db, now); e != nil {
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
			if e := status.MarkDueTx(ctx, tx, it.PlaceID); e != nil {
				return e
			}
		}
		// Where the phone was goes with the withdrawal (api.md 8.0.4). body_hash stays the hash of the report as sent,
		// so the same report sent again is still a replay (200, withdrawn), not a conflict. A body that is not JSON (never
		// written by Create) cannot hold a fix anyone could read, and must not stop the withdrawal.
		if body, had, e := WithoutFix(it.Body); e == nil && had {
			if _, e := tx.ExecContext(ctx, `UPDATE reports SET body = ? WHERE seq = ?`, body, it.Seq); e != nil {
				return e
			}
			it.Body = body
		}
		return loadParts(ctx, tx, &it)
	})
	if err != nil {
		return Item{}, err
	}
	if changed {
		if e := status.Settle(ctx, db, now); e != nil {
			return it, &RecomputeError{e}
		}
	}
	return it, nil
}
