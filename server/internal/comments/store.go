package comments

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"time"

	"interestingrocks/internal/hiding"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/places"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/store"
)

// The limits of section 4.4 that are counted in SQL (so they survive a restart), and the times of section 4.7. The
// rate (comment_user) is the route's limiter; reports of comments share flag_device with photos.
const (
	PerDay         = 10  // rows created by the account in the last 24 hours, removed ones included
	MaxPending     = 20  // pending rows of the account
	PerPlace       = 5   // pending or accepted rows of the account on one place
	MaxHeld        = 500 // pending or accepted rows of the account
	OfPlaceMax     = 20  // the most E46 gives
	RemovedKeptFor = 30 * 24 * time.Hour
	PendingKept    = 90 * 24 * time.Hour
	FlagsKept      = 180 * 24 * time.Hour
	UndoWithin     = 24 * time.Hour
)

// MaxFlagNote is the most characters of the words that may go with a report: the photos' number.
const MaxFlagNote = photo.MaxFlagNote

// FlagReasons are the reasons of a report of a comment (E49), in the order the pages list them.
var FlagReasons = []string{"offensive", "private", "spam", "misleading", "unlawful", "other"}

var (
	ErrIDConflict = errors.New("comments: another comment under this id")
	ErrExists     = errors.New("comments: the account already wrote this on this place")
	ErrNotFound   = errors.New("comments: not found")
)

// LimitError is 409 comment_limit with its reason: pending, per_place or total.
type LimitError struct{ Reason string }

func (e *LimitError) Error() string { return "comments: limit " + e.Reason }

// DailyLimitError is 429 with the seconds until the oldest comment of the last 24 hours leaves the window.
type DailyLimitError struct{ RetryAfterS int }

func (e *DailyLimitError) Error() string {
	return fmt.Sprintf("comments: 10 a day, retry after %d s", e.RetryAfterS)
}

// Item is a stored comment. AgreedAt, CreatedAt and DecidedAt are Unix seconds; the place's position is degrees ×
// 100000.
type Item struct {
	Seq                       int64
	ID, Key                   string
	UserID                    int64
	PlaceID, Layer, PlaceName string
	PlaceLat5, PlaceLon5      int64
	Day, Body, Credit         string
	Licence                   string
	Agreement, AgreedAt       int64
	BodyHash                  []byte
	Flags                     int
	State                     string
	Reason                    *string
	Hidden                    bool
	CreatedAt                 int64
	DecidedAt, DecidedBy      *int64
}

// OwnState is the state the comment's writer is told (E47): "shown" for one that waits to be checked but that everyone
// can already see (not under the old promise, not hidden by a report; decision I-92); else the stored state.
func (it Item) OwnState() string {
	if it.State == "pending" && !it.Hidden && hiding.Comments.ShownUnchecked(it.Agreement) {
		return "shown"
	}
	return it.State
}

// DayOf is the UTC day of a Unix time.
func DayOf(unix int64) string { return time.Unix(unix, 0).UTC().Format("2006-01-02") }

// Own is the E47 item, what the writer sees of their own comment in any state: { id, key, placeId, place: {name,
// layer}, day, text, credit, state, reason, createdDay, decidedDay }. text is "" once removed.
func (it Item) Own() map[string]any {
	m := map[string]any{
		"id": it.ID, "key": it.Key, "placeId": it.PlaceID, "place": map[string]any{"name": it.PlaceName, "layer": it.Layer},
		"day": it.Day, "text": it.Body, "credit": it.Credit, "state": it.OwnState(), "reason": it.Reason,
		"createdDay": DayOf(it.CreatedAt), "decidedDay": nil,
	}
	if it.DecidedAt != nil {
		m["decidedDay"] = DayOf(*it.DecidedAt)
	}
	return m
}

func e5(x float64) int64 { return int64(math.Round(x * 1e5)) }

const cols = `c.seq, c.id, c.key, c.user_id, c.place_id, c.layer, c.place_name, c.place_lat5, c.place_lon5, c.day, c.body, c.credit,
	c.licence, c.agreement, c.agreed_at, c.body_hash, c.flags, c.state, c.reason, c.hidden, c.created_at, c.decided_at, c.decided_by`

// public is the gate of everything anyone may see (E46): shown (accepted, or waiting and not under the old promise:
// hiding.Comments.Live, decision I-92), not hidden, of an account neither muted nor the
// store reviewer's.
func public() string {
	return hiding.Comments.Live("c") + ` AND c.hidden = 0 AND u.muted_at IS NULL AND u.sandbox = 0`
}

const (
	qOwnByID   = `SELECT ` + cols + ` FROM comments c WHERE c.user_id = ? AND c.id = ?`
	qBySeq     = `SELECT ` + cols + ` FROM comments c WHERE c.seq = ?`
	qByKey     = `SELECT ` + cols + ` FROM comments c WHERE c.key = ?`
	qDay       = `SELECT count(*), COALESCE(min(created_at), 0) FROM comments WHERE user_id = ? AND created_at > ?`
	qHeld      = `SELECT COALESCE(sum(state = 'pending'), 0), COALESCE(sum(state IN ('pending','accepted')), 0) FROM comments WHERE user_id = ?`
	qSamePlace = `SELECT body FROM comments WHERE user_id = ? AND place_id = ? AND state IN ('pending','accepted')`
	qListOwn   = `SELECT ` + cols + ` FROM comments c WHERE c.user_id = ? AND c.seq < ? ORDER BY c.seq DESC LIMIT ?`
	qAllOwn    = `SELECT ` + cols + ` FROM comments c WHERE c.user_id = ? ORDER BY c.seq`
)

// qOfPlace is built when asked, so that the setting of hiding.KeepOldPromise holds.
func qOfPlace() string {
	return `SELECT ` + cols + ` FROM comments c JOIN users u ON u.id = c.user_id WHERE c.place_id = ? AND ` + public() +
		` ORDER BY c.day DESC, c.seq DESC LIMIT ?`
}

func init() {
	for name, q := range map[string]string{
		"comment.own_by_id": qOwnByID, "comment.by_seq": qBySeq, "comment.by_key": qByKey, "comment.day": qDay, "comment.held": qHeld,
		"comment.same_place": qSamePlace, "comment.list_own": qListOwn, "comment.all_own": qAllOwn, "comment.of_place": qOfPlace(),
	} {
		store.RegisterQuery(name, q)
	}
}

// Querier is a *sql.DB or a *sql.Tx.
type Querier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

func ptrInt(n sql.NullInt64) *int64 {
	if !n.Valid {
		return nil
	}
	v := n.Int64
	return &v
}

// Scan reads the columns of cols, then any extra columns of the query into extra.
func Scan(row interface{ Scan(...any) error }, extra ...any) (Item, error) {
	var it Item
	var reason sql.NullString
	var dAt, dBy sql.NullInt64
	var hidden int64
	dest := append([]any{&it.Seq, &it.ID, &it.Key, &it.UserID, &it.PlaceID, &it.Layer, &it.PlaceName, &it.PlaceLat5, &it.PlaceLon5,
		&it.Day, &it.Body, &it.Credit, &it.Licence, &it.Agreement, &it.AgreedAt, &it.BodyHash, &it.Flags, &it.State, &reason, &hidden,
		&it.CreatedAt, &dAt, &dBy}, extra...)
	if err := row.Scan(dest...); err != nil {
		return Item{}, err
	}
	if reason.Valid {
		s := reason.String
		it.Reason = &s
	}
	it.Hidden = hidden != 0
	it.DecidedAt, it.DecidedBy = ptrInt(dAt), ptrInt(dBy)
	return it, nil
}

// ScanAll reads every row of a query of cols.
func ScanAll(rows *sql.Rows, err error) ([]Item, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Item{}
	for rows.Next() {
		it, err := Scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

// ByKey is a comment by its key, in any state; ErrNotFound otherwise.
func ByKey(ctx context.Context, q Querier, key string) (Item, error) {
	it, err := Scan(q.QueryRowContext(ctx, qByKey, key))
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, ErrNotFound
	}
	if err != nil {
		return Item{}, fmt.Errorf("comments: by key: %w", err)
	}
	return it, nil
}

// checkLimits applies the counted limits of section 4.4 to one more comment, in the order of its table: per day,
// pending, on one place, in all, then the duplicate of one's own on the same place by folded text.
func checkLimits(ctx context.Context, q Querier, now time.Time, userID int64, rec *Record) error {
	var n, oldest int64
	if err := q.QueryRowContext(ctx, qDay, userID, now.Add(-24*time.Hour).Unix()).Scan(&n, &oldest); err != nil {
		return fmt.Errorf("comments: limits: %w", err)
	}
	if n >= PerDay {
		return &DailyLimitError{RetryAfterS: int(max(1, oldest+24*3600-now.Unix()))}
	}
	var pending, held int64
	if err := q.QueryRowContext(ctx, qHeld, userID).Scan(&pending, &held); err != nil {
		return fmt.Errorf("comments: limits: %w", err)
	}
	if pending >= MaxPending {
		return &LimitError{"pending"}
	}
	rows, err := q.QueryContext(ctx, qSamePlace, userID, rec.Place.ID)
	if err != nil {
		return fmt.Errorf("comments: limits: %w", err)
	}
	var bodies []string
	for rows.Next() {
		var b string
		if err := rows.Scan(&b); err != nil {
			rows.Close()
			return fmt.Errorf("comments: limits: %w", err)
		}
		bodies = append(bodies, b)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return fmt.Errorf("comments: limits: %w", err)
	}
	if len(bodies) >= PerPlace {
		return &LimitError{"per_place"}
	}
	if held >= MaxHeld {
		return &LimitError{"total"}
	}
	want := places.Fold(rec.Text)
	for _, b := range bodies {
		if places.Fold(b) == want {
			return ErrExists
		}
	}
	return nil
}

// Create stores a new pending comment under key in one transaction (E45). A row of the same account under the id is
// returned with created false when its hash is the same, ErrIDConflict otherwise; then the limits (DailyLimitError,
// LimitError, ErrExists).
func Create(ctx context.Context, db *store.DB, now time.Time, userID int64, rec *Record, key string) (it Item, created bool, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		old, e := Scan(tx.QueryRowContext(ctx, qOwnByID, userID, rec.ID))
		switch {
		case e == nil:
			if string(old.BodyHash) != string(rec.Hash[:]) {
				return ErrIDConflict
			}
			it = old
			return nil
		case !errors.Is(e, sql.ErrNoRows):
			return e
		}
		if e := checkLimits(ctx, tx, now, userID, rec); e != nil {
			return e
		}
		res, e := tx.ExecContext(ctx, `INSERT INTO comments(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, day, body,
			credit, licence, agreement, agreed_at, body_hash, flags, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			rec.ID, userID, key, rec.Place.ID, rec.Place.Layer, rec.Place.Name, e5(rec.Place.Pos[0]), e5(rec.Place.Pos[1]), rec.Day, rec.Text,
			rec.Credit, Licence, rec.Agreement, rec.AgreedAtMs/1000, rec.Hash[:], rec.Flags, now.Unix())
		if e != nil {
			return e
		}
		seq, _ := res.LastInsertId()
		if e = hiding.Comments.Arrived(ctx, tx, seq); e != nil { // where an automatic check would go (decision I-92)
			return e
		}
		it, e = Scan(tx.QueryRowContext(ctx, qBySeq, seq))
		created = e == nil
		return e
	})
	if err != nil {
		return Item{}, false, err
	}
	return it, created, nil
}

// ListOwn is an account's comments in every state, newest first (E47). before is the cursor (0 for the first page);
// next is 0 on the last page.
func ListOwn(ctx context.Context, db *store.DB, userID int64, before int64, limit int) (items []Item, next int64, err error) {
	if before <= 0 {
		before = 1 << 62
	}
	items, err = ScanAll(db.R.QueryContext(ctx, qListOwn, userID, before, limit+1))
	if err != nil {
		return nil, 0, fmt.Errorf("comments: list: %w", err)
	}
	if len(items) > limit {
		items = items[:limit]
		next = items[limit-1].Seq
	}
	return items, next, nil
}

// AllOwn is every comment of an account, oldest first (the download of my data).
func AllOwn(ctx context.Context, q Querier, userID int64) ([]Item, error) {
	items, err := ScanAll(q.QueryContext(ctx, qAllOwn, userID))
	if err != nil {
		return nil, fmt.Errorf("comments: all own: %w", err)
	}
	return items, nil
}

// OfPlace is what everyone sees of a place (E46): accepted, not hidden, of writers neither muted nor the store
// reviewer's, newest day first then newest number, at most OfPlaceMax; more says whether there are others.
func OfPlace(ctx context.Context, db *store.DB, place string) (items []Item, more bool, err error) {
	items, err = ScanAll(db.R.QueryContext(ctx, qOfPlace(), place, OfPlaceMax+1))
	if err != nil {
		return nil, false, fmt.Errorf("comments: of place: %w", err)
	}
	if len(items) > OfPlaceMax {
		return items[:OfPlaceMax], true, nil
	}
	return items, false, nil
}

// Remove is the writer's removal (E48), in any state: the state becomes removed, the text and the credit name are
// cleared (finding P9 of the review of 10 December 2026: the row stays 30 days only so the writer's other phones
// learn of the removal), its open reports are closed, the row is no longer hidden and decided_at holds the time, in
// one transaction. A repeat returns the removed row unchanged. ErrNotFound when the account holds no such row.
func Remove(ctx context.Context, db *store.DB, now time.Time, userID int64, id string) (it Item, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		old, e := Scan(tx.QueryRowContext(ctx, qOwnByID, userID, id))
		if errors.Is(e, sql.ErrNoRows) {
			return ErrNotFound
		}
		if e != nil {
			return e
		}
		if old.State == "removed" {
			it = old
			return nil
		}
		if _, e := tx.ExecContext(ctx, `UPDATE comments SET state = 'removed', body = '', credit = '', hidden = 0, decided_at = ? WHERE seq = ?`,
			now.Unix(), old.Seq); e != nil {
			return e
		}
		if e := hiding.Comments.SettleTx(ctx, tx, now, old.Seq); e != nil {
			return e
		}
		it, e = Scan(tx.QueryRowContext(ctx, qBySeq, old.Seq))
		return e
	})
	if err != nil {
		return Item{}, err
	}
	return it, nil
}

// Flag records a report of the accepted comment of key by a device, in one transaction, and works the comment's
// hidden mark out again by the rule shared with photos (package hiding). A device's second report of the same
// comment changes nothing (created is false), whatever state its first is in. ErrNotFound when no accepted comment
// has the key.
func Flag(ctx context.Context, db *store.DB, now time.Time, key, deviceID, reason string, note *string) (created bool, err error) {
	created, err = hiding.Comments.Report(ctx, db, now, key, deviceID, reason, note)
	if errors.Is(err, hiding.ErrNotFound) {
		return false, ErrNotFound
	}
	return created, err
}

// DeleteAccountTx is step 3c of an account's deletion (server.md 10.2, decision I-51): every comment of the account,
// accepted ones too, and the reports of comments its devices made. It runs before the devices and the users row go.
func DeleteAccountTx(ctx context.Context, tx *sql.Tx, userID int64) (deleted int64, err error) {
	if _, err := tx.ExecContext(ctx, `DELETE FROM comment_flags WHERE device_id IN (SELECT id FROM devices WHERE user_id = ?)`, userID); err != nil {
		return 0, fmt.Errorf("comments: delete account: %w", err)
	}
	res, err := tx.ExecContext(ctx, `DELETE FROM comments WHERE user_id = ?`, userID)
	if err != nil {
		return 0, fmt.Errorf("comments: delete account: %w", err)
	}
	return res.RowsAffected()
}

// Prune is the daily comments step (section 4.7), in one transaction: pending older than PendingKept becomes expired
// (decided_at the time of the prune); removed rows go RemovedKeptFor after their removal; open reports of a comment no
// longer accepted are closed and the hidden mark of every hidden or reported comment is worked out again (package
// hiding); decided reports of comments go FlagsKept after their decision.
func Prune(ctx context.Context, db *store.DB, now time.Time) (expired, removed, flags int64, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		n := func(r sql.Result, e error) (int64, error) {
			if e != nil {
				return 0, e
			}
			return r.RowsAffected()
		}
		var e error
		if expired, e = n(tx.ExecContext(ctx, `UPDATE comments SET state = 'expired', hidden = 0, decided_at = ? WHERE state = 'pending' AND created_at < ? AND NOT `+hiding.Comments.Live("comments"),
			now.Unix(), now.Add(-PendingKept).Unix())); e != nil {
			return e
		}
		if removed, e = n(tx.ExecContext(ctx, `DELETE FROM comments WHERE state = 'removed' AND decided_at < ?`, now.Add(-RemovedKeptFor).Unix())); e != nil {
			return e
		}
		// a removed row of an earlier version that kept its text or credit name loses them
		if _, e = tx.ExecContext(ctx, `UPDATE comments SET body = '', credit = '' WHERE state = 'removed' AND (body <> '' OR credit <> '')`); e != nil {
			return e
		}
		if _, e = hiding.Comments.CloseOrphans(ctx, tx, now.Unix(), 0); e != nil {
			return e
		}
		if _, e = hiding.Comments.All(ctx, tx); e != nil {
			return e
		}
		flags, e = n(tx.ExecContext(ctx, `DELETE FROM comment_flags WHERE state <> 'open' AND decided_at < ?`, now.Add(-FlagsKept).Unix()))
		return e
	})
	if err != nil {
		err = fmt.Errorf("comments: prune: %w", err)
	}
	return expired, removed, flags, err
}

// Export is the item of the download of my data (E19, section 4.7): { id, key, place: {id, layer, name}, day, text,
// credit, licence, agreement: {version, at}, state, reason, createdDay, decidedDay }, at the time of the agreement in
// UTC to the second, as a photo's.
func (it Item) Export() map[string]any {
	m := map[string]any{
		"id": it.ID, "key": it.Key, "place": map[string]any{"id": it.PlaceID, "layer": it.Layer, "name": it.PlaceName},
		"day": it.Day, "text": it.Body, "credit": it.Credit, "licence": it.Licence,
		"agreement": map[string]any{"version": it.Agreement, "at": time.Unix(it.AgreedAt, 0).UTC().Format(time.RFC3339)},
		"state":     it.State, "reason": it.Reason, "createdDay": DayOf(it.CreatedAt), "decidedDay": nil,
	}
	if it.DecidedAt != nil {
		m["decidedDay"] = DayOf(*it.DecidedAt)
	}
	return m
}

// FlagNames are a comment's text flags by the names of E50 (url, email, phone).
func (it Item) FlagNames() []string { return reports.FlagNames(it.Flags) }
