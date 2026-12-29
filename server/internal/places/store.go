package places

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"time"

	"interestingrocks/internal/reports"
	"interestingrocks/internal/store"
)

// The limits of section 4.4 that are counted in SQL (so they survive a restart). The rate (place_user) is the
// route's limiter.
const (
	PerDay     = 10  // rows created by the account in the last 24 hours
	MaxPending = 20  // pending rows of the account
	MaxHeld    = 500 // rows of the account in any state
	SameNameM  = 25  // a pending or accepted row of the account this near with the same folded name is a duplicate
	ExpireDays = 90  // pending this long becomes expired (the prune)
)

var (
	ErrIDConflict = errors.New("places: another proposal under this id")
	ErrExists     = errors.New("places: the account already proposed this place")
	ErrNotFound   = errors.New("places: not found")
)

// LimitError is 409 place_limit with its reason: pending or total.
type LimitError struct{ Reason string }

func (e *LimitError) Error() string { return "places: limit " + e.Reason }

// DailyLimitError is 429 with the seconds until the oldest proposal of the last 24 hours leaves the window.
type DailyLimitError struct{ RetryAfterS int }

func (e *DailyLimitError) Error() string {
	return fmt.Sprintf("places: 10 a day, retry after %d s", e.RetryAfterS)
}

// Fix5 is the phone's position as stored: 5 decimals as integers, accuracy in metres.
type Fix5 struct{ Lat5, Lon5, AccM int64 }

// Item is a stored proposal. CreatedAt, DecidedAt and AgreedAt are Unix seconds; positions are degrees × 100000.
type Item struct {
	Seq                   int64
	ID                    string
	UserID                *int64 // nil once released
	Layer                 *string
	Name                  string
	Note                  *string
	Lat5, Lon5            int64
	Method                string
	AccM                  *int64
	Fix                   *Fix5
	SeenDay               string
	Nearby                string // JSON, as stored
	DataVersion           *string
	Agreement, AgreedAt   int64
	Flags                 int
	State                 string
	Reason                *string
	FinalLayer, FinalName *string
	FinalLat5, FinalLon5  *int64
	About                 *string
	CreatedAt             int64
	DecidedAt, DecidedBy  *int64
	ExportedIn, RemovedIn *int64
	BodyHash              []byte

	// Held is set by the caller (AccountHeld) when the sender's account is past UnreviewedMax: its unreviewed places not
	// yet published then wait for the owner. Not a column.
	Held bool
}

// PlaceID is the permanent id of the place (decision I-46).
func (it Item) PlaceID() string { return PlaceIDOf(it.ID) }

// HasFinal is true when the reviewer's accepted values are written (accepted or taken down).
func (it Item) HasFinal() bool {
	return it.FinalName != nil && it.FinalLat5 != nil && it.FinalLon5 != nil
}

// NearbyList is the stored nearby list read back.
func (it Item) NearbyList() []Near {
	var raw []struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Layer string `json:"layer"`
		DistM int64  `json:"distM"`
	}
	out := []Near{}
	if json.Unmarshal([]byte(it.Nearby), &raw) != nil {
		return out
	}
	for _, n := range raw {
		out = append(out, Near{ID: n.ID, Name: n.Name, Layer: n.Layer, DistM: n.DistM})
	}
	return out
}

// PosJSON is a stored position as {lat, lon}.
func PosJSON(lat5, lon5 int64) map[string]any {
	return map[string]any{"lat": Deg(lat5), "lon": Deg(lon5)}
}

// DayOf is the UTC day of a Unix time.
func DayOf(unix int64) string { return time.Unix(unix, 0).UTC().Format("2006-01-02") }

// Own is the E40 item, what the sender sees of their own proposal in any state (and the download of their data):
// { id, placeId, state, reason, layer, name, note, pos, fix, day, createdDay, decidedDay, final, agreement }, final
// being {layer, name, pos} once the reviewer's values are written, else null, and agreement {version} the version of
// the rules it was sent under (finding P4 of the review of 10 December 2026: under version 2 the note is published,
// decision I-53, and a second phone must say so).
func (it Item) Own() map[string]any {
	pos := PosJSON(it.Lat5, it.Lon5)
	pos["method"] = it.Method
	if it.AccM != nil {
		pos["accuracyM"] = *it.AccM
	}
	m := map[string]any{
		"id": it.ID, "placeId": it.PlaceID(), "state": it.OwnState(), "reason": it.Reason, "layer": it.Layer, "name": it.Name,
		"note": it.Note, "pos": pos, "fix": nil, "day": it.SeenDay, "createdDay": DayOf(it.CreatedAt), "decidedDay": nil, "final": nil,
		"agreement": map[string]any{"version": it.Agreement},
	}
	if it.Fix != nil {
		fix := PosJSON(it.Fix.Lat5, it.Fix.Lon5)
		fix["accuracyM"] = it.Fix.AccM
		m["fix"] = fix
	}
	if it.DecidedAt != nil {
		m["decidedDay"] = DayOf(*it.DecidedAt)
	}
	if it.HasFinal() {
		m["final"] = map[string]any{"layer": it.FinalLayer, "name": *it.FinalName, "pos": PosJSON(*it.FinalLat5, *it.FinalLon5)}
	}
	return m
}

// OwnState is the state the sender is told (E40): "shown" for one that waits to be checked but goes on the map before
// review, or is on it already (decision I-92), unless the rule of UnreviewedMax holds it back (Held); else the stored
// state. Once the data holds it, the phone says it is on the map, from the data.
func (it Item) OwnState() string {
	if it.State == "pending" && !(it.Held && it.ExportedIn == nil) && (it.Live() || it.GoesUnchecked()) {
		return "shown"
	}
	return it.State
}

// Deg is a stored position in degrees.
func Deg(e5 int64) float64 { return float64(e5) / 1e5 }

// E5 is degrees as stored.
func E5(x float64) int64 { return int64(math.Round(x * 1e5)) }

const cols = `p.seq, p.id, p.user_id, p.layer, p.name, p.note, p.lat5, p.lon5, p.method, p.acc_m, p.fix_lat5, p.fix_lon5, p.fix_acc_m,
	p.seen_day, p.nearby, p.data_version, p.agreement, p.agreed_at, p.flags, p.state, p.reason, p.final_layer, p.final_name,
	p.final_lat5, p.final_lon5, p.about, p.created_at, p.decided_at, p.decided_by, p.exported_in, p.removed_in, p.body_hash`

// ReleaseSQL releases a row (section 4.6): the place stays, nothing of the person does. Its one argument is the seq.
// Besides the person, the note, the phone's separate position, the nearby list and the hash, these go too (finding P8
// of the review of 10 December 2026): where the reviewer moved the place, the position as sent (replaced by the final
// one); the accuracy; the method (map from then on); the time of agreement (0); and the time created is cut to its
// day. What stays is what the export publishes and the days.
const ReleaseSQL = `UPDATE proposals SET ` + releaseSet + ` WHERE seq = ?`

const releaseSet = `user_id = NULL, note = NULL, fix_lat5 = NULL, fix_lon5 = NULL, fix_acc_m = NULL,
	nearby = '[]', body_hash = x'', flags = 0, lat5 = COALESCE(final_lat5, lat5), lon5 = COALESCE(final_lon5, lon5),
	acc_m = NULL, method = 'map', agreed_at = 0, created_at = created_at - created_at % 86400`

// releasedAgainSQL releases again every released row (user_id NULL: a deletion never relies on ON DELETE SET NULL,
// it releases or deletes each row first) that still holds something a release now clears: a row an earlier version
// released.
const releasedAgainSQL = `UPDATE proposals SET ` + releaseSet + ` WHERE user_id IS NULL AND (note IS NOT NULL OR fix_lat5 IS NOT NULL
	OR fix_lon5 IS NOT NULL OR fix_acc_m IS NOT NULL OR nearby <> '[]' OR length(body_hash) > 0 OR flags <> 0 OR acc_m IS NOT NULL
	OR method <> 'map' OR agreed_at <> 0 OR created_at % 86400 <> 0 OR lat5 <> COALESCE(final_lat5, lat5) OR lon5 <> COALESCE(final_lon5, lon5))`

// ReleaseLeftovers is the daily prune's part for released rows: one an earlier version released keeps no more than
// a release now does. It says how many rows changed.
func ReleaseLeftovers(ctx context.Context, db *store.DB) (n int64, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		res, e := tx.ExecContext(ctx, releasedAgainSQL)
		if e != nil {
			return e
		}
		n, e = res.RowsAffected()
		return e
	})
	if err != nil {
		return 0, fmt.Errorf("places: released rows: %w", err)
	}
	return n, nil
}

const (
	qByID     = `SELECT ` + cols + ` FROM proposals p WHERE p.id = ?`
	qBySeq    = `SELECT ` + cols + ` FROM proposals p WHERE p.seq = ?`
	qOwnByID  = `SELECT ` + cols + ` FROM proposals p WHERE p.user_id = ? AND p.id = ?`
	qDay      = `SELECT count(*), COALESCE(min(created_at), 0) FROM proposals WHERE user_id = ? AND created_at > ?`
	qHeld     = `SELECT count(*), COALESCE(sum(state = 'pending'), 0) FROM proposals WHERE user_id = ?`
	qSameUser = `SELECT name, lat5, lon5, final_name, final_lat5, final_lon5 FROM proposals WHERE user_id = ? AND state IN ('pending','accepted')`
	qListOwn  = `SELECT ` + cols + ` FROM proposals p WHERE p.user_id = ? AND p.seq < ? ORDER BY p.seq DESC LIMIT ?`
	qAllOwn   = `SELECT ` + cols + ` FROM proposals p WHERE p.user_id = ? ORDER BY p.seq`
)

func init() {
	for name, q := range map[string]string{
		"place.by_id": qByID, "place.by_seq": qBySeq, "place.own_by_id": qOwnByID, "place.day": qDay, "place.held": qHeld,
		"place.same_user": qSameUser, "place.list_own": qListOwn, "place.all_own": qAllOwn,
	} {
		store.RegisterQuery(name, q)
	}
}

type querier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

func ptrString(n sql.NullString) *string {
	if !n.Valid {
		return nil
	}
	s := n.String
	return &s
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
	var layer, note, dv, reason, fl, fn, about sql.NullString
	var user, acc, fla, flo, fa, flat, flon, dAt, dBy, ex, rm sql.NullInt64
	dest := append([]any{&it.Seq, &it.ID, &user, &layer, &it.Name, &note, &it.Lat5, &it.Lon5, &it.Method, &acc, &fla, &flo, &fa,
		&it.SeenDay, &it.Nearby, &dv, &it.Agreement, &it.AgreedAt, &it.Flags, &it.State, &reason, &fl, &fn,
		&flat, &flon, &about, &it.CreatedAt, &dAt, &dBy, &ex, &rm, &it.BodyHash}, extra...)
	if err := row.Scan(dest...); err != nil {
		return Item{}, err
	}
	it.UserID, it.Layer, it.Note, it.AccM = ptrInt(user), ptrString(layer), ptrString(note), ptrInt(acc)
	if fla.Valid && flo.Valid && fa.Valid {
		it.Fix = &Fix5{fla.Int64, flo.Int64, fa.Int64}
	}
	it.DataVersion, it.Reason, it.FinalLayer, it.FinalName = ptrString(dv), ptrString(reason), ptrString(fl), ptrString(fn)
	it.FinalLat5, it.FinalLon5, it.About = ptrInt(flat), ptrInt(flon), ptrString(about)
	it.DecidedAt, it.DecidedBy, it.ExportedIn, it.RemovedIn = ptrInt(dAt), ptrInt(dBy), ptrInt(ex), ptrInt(rm)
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

// FindOwn is one of an account's proposals by its client id; ErrNotFound otherwise (released rows included).
func FindOwn(ctx context.Context, q querier, userID int64, id string) (Item, error) {
	it, err := Scan(q.QueryRowContext(ctx, qOwnByID, userID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, ErrNotFound
	}
	if err != nil {
		return Item{}, fmt.Errorf("places: find: %w", err)
	}
	return it, nil
}

// checkLimits applies the counted limits of section 4.4 to one more proposal, in the order of its table: per day,
// pending, held in all, then the same name within 25 m of one of the account's own pending or accepted proposals.
func checkLimits(ctx context.Context, q querier, now time.Time, userID int64, rec *Record) error {
	var n, oldest int64
	if err := q.QueryRowContext(ctx, qDay, userID, now.Add(-24*time.Hour).Unix()).Scan(&n, &oldest); err != nil {
		return fmt.Errorf("places: limits: %w", err)
	}
	if n >= PerDay {
		return &DailyLimitError{RetryAfterS: int(max(1, oldest+24*3600-now.Unix()))}
	}
	var held, pending int64
	if err := q.QueryRowContext(ctx, qHeld, userID).Scan(&held, &pending); err != nil {
		return fmt.Errorf("places: limits: %w", err)
	}
	if pending >= MaxPending {
		return &LimitError{"pending"}
	}
	if held >= MaxHeld {
		return &LimitError{"total"}
	}
	rows, err := q.QueryContext(ctx, qSameUser, userID)
	if err != nil {
		return fmt.Errorf("places: limits: %w", err)
	}
	defer rows.Close()
	want := Fold(rec.Name)
	at := [2]float64{rec.Pos.Lat, rec.Pos.Lon}
	for rows.Next() {
		var name string
		var lat, lon int64
		var fname sql.NullString
		var flat, flon sql.NullInt64
		if err := rows.Scan(&name, &lat, &lon, &fname, &flat, &flon); err != nil {
			return fmt.Errorf("places: limits: %w", err)
		}
		if Fold(name) == want && reports.DistanceM(at, [2]float64{Deg(lat), Deg(lon)}) <= SameNameM {
			return ErrExists
		}
		if fname.Valid && flat.Valid && flon.Valid && Fold(fname.String) == want &&
			reports.DistanceM(at, [2]float64{Deg(flat.Int64), Deg(flon.Int64)}) <= SameNameM {
			return ErrExists
		}
	}
	return rows.Err()
}

func nearbyJSON(list []Near) string {
	out := make([]any, len(list))
	for i, n := range list {
		out[i] = map[string]any{"id": n.ID, "name": n.Name, "layer": n.Layer, "distM": n.DistM}
	}
	return string(reports.CanonicalJSON(out))
}

// Create stores a new pending proposal in one transaction (E39). A row already under the id is returned with created
// false when it is the same account's with the same hash, ErrIDConflict otherwise (another account's, another
// content, or a released row); then the limits (LimitError, DailyLimitError, ErrExists).
func Create(ctx context.Context, db *store.DB, now time.Time, userID int64, rec *Record) (it Item, created bool, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		old, e := Scan(tx.QueryRowContext(ctx, qByID, rec.ID))
		switch {
		case e == nil:
			if old.UserID == nil || *old.UserID != userID || string(old.BodyHash) != string(rec.Hash[:]) {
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
		var layer, acc, fla, flo, fa, dv any
		if rec.Layer != nil {
			layer = *rec.Layer
		}
		if rec.Pos.AccuracyM != nil {
			acc = *rec.Pos.AccuracyM
		}
		if rec.Fix != nil {
			fla, flo, fa = E5(rec.Fix.Lat), E5(rec.Fix.Lon), rec.Fix.AccuracyM
		}
		if rec.DataVersion != nil {
			dv = *rec.DataVersion
		}
		res, e := tx.ExecContext(ctx, `INSERT INTO proposals(id, user_id, layer, name, note, lat5, lon5, method, acc_m, fix_lat5, fix_lon5,
			fix_acc_m, seen_day, nearby, data_version, agreement, agreed_at, body_hash, flags, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			rec.ID, userID, layer, rec.Name, rec.Note, E5(rec.Pos.Lat), E5(rec.Pos.Lon), rec.Pos.Method, acc, fla, flo, fa,
			rec.Day, nearbyJSON(rec.Nearby), dv, rec.Agreement, rec.AgreedAtMs/1000, rec.Hash[:], reports.TextFlags(rec.Note), now.Unix())
		if e != nil {
			return e
		}
		seq, _ := res.LastInsertId()
		it, e = Scan(tx.QueryRowContext(ctx, qBySeq, seq))
		created = e == nil
		return e
	})
	if err != nil {
		return Item{}, false, err
	}
	return it, created, nil
}

// ListOwn is an account's proposals in every state, newest first (E40). before is the cursor (0 for the first page);
// next is 0 on the last page. Released rows belong to nobody and are never listed.
func ListOwn(ctx context.Context, db *store.DB, userID int64, before int64, limit int) (items []Item, next int64, err error) {
	if before <= 0 {
		before = 1 << 62
	}
	items, err = ScanAll(db.R.QueryContext(ctx, qListOwn, userID, before, limit+1))
	if err != nil {
		return nil, 0, fmt.Errorf("places: list: %w", err)
	}
	if len(items) > limit {
		items = items[:limit]
		next = items[limit-1].Seq
	}
	return items, next, nil
}

// AllOwn is every proposal of an account, oldest first (the download of my data).
func AllOwn(ctx context.Context, q querier, userID int64) ([]Item, error) {
	items, err := ScanAll(q.QueryContext(ctx, qAllOwn, userID))
	if err != nil {
		return nil, fmt.Errorf("places: all own: %w", err)
	}
	return items, nil
}

// Deletable is true for a row that goes entirely when its sender removes it or their account is deleted: never
// exported and not accepted (section 4.6). Any other is released.
func (it Item) Deletable() bool { return it.ExportedIn == nil && it.State != "accepted" }

// Remove is the sender's removal (E41), in one transaction: the row is deleted when Deletable, else released.
// released says which. ErrNotFound when the account holds no such row (a repeat after either, or another's).
func Remove(ctx context.Context, db *store.DB, userID int64, id string) (released bool, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		it, e := Scan(tx.QueryRowContext(ctx, qOwnByID, userID, id))
		if errors.Is(e, sql.ErrNoRows) {
			return ErrNotFound
		}
		if e != nil {
			return e
		}
		released, e = removeTx(ctx, tx, it)
		return e
	})
	return released, err
}

func removeTx(ctx context.Context, tx *sql.Tx, it Item) (released bool, err error) {
	if it.Deletable() {
		_, err = tx.ExecContext(ctx, `DELETE FROM proposals WHERE seq = ?`, it.Seq)
		return false, err
	}
	_, err = tx.ExecContext(ctx, ReleaseSQL, it.Seq)
	return true, err
}

// DeleteAccountTx is step 3b of an account's deletion (server.md 10.2, decision I-45): each of its proposals is
// deleted when never exported and not accepted, otherwise released. It runs before the users row goes.
func DeleteAccountTx(ctx context.Context, tx *sql.Tx, userID int64) (deleted, released int64, err error) {
	items, err := ScanAll(tx.QueryContext(ctx, qAllOwn, userID))
	if err != nil {
		return 0, 0, fmt.Errorf("places: delete account: %w", err)
	}
	for _, it := range items {
		r, err := removeTx(ctx, tx, it)
		if err != nil {
			return 0, 0, fmt.Errorf("places: delete account: %w", err)
		}
		if r {
			released++
		} else {
			deleted++
		}
	}
	return deleted, released, nil
}
