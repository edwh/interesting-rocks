// Package syncstore keeps the visited and wishlist rows of an account (api.md section 7, design server.md section 9):
// validation of pushed rows, the last-writer-wins merge of D-API-22 (core/fixtures/reports/sync-cases.json is the
// oracle), and push and pull in one transaction. It has no net/http in it.
package syncstore

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"interestingrocks/internal/store"
)

// Limits of E10.
const (
	MaxRows      = 10000 // far more than anyone's lists; 50,000 let a few accounts fill the disk (I-81)
	MaxItems     = 500
	DefaultLimit = 300
	MaxLimit     = 500
	FutureSlack  = 24 * time.Hour
	MaxNameLen   = 200
	earliestDay  = "2000-01-01"
)

// Errors the API maps to 409.
var (
	ErrCursorMismatch = errors.New("syncstore: cursor belongs to another account or database")
	ErrFull           = errors.New("syncstore: the account holds the maximum number of rows")
)

var (
	placeIDRE = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,79}$`) // as reports.PlaceIDRE
	layerRE   = regexp.MustCompile(`^[a-z0-9-]{1,32}$`)
	dayRE     = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

func init() {
	store.RegisterQuery("sync.pull", `SELECT kind, place_id, present, day, at_ms, device_id, name, layer, lat5, lon5, seq FROM sync_items WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?`)
	store.RegisterQuery("sync.counter", `SELECT value FROM counters WHERE name = 'sync'`)
}

// Row is one sync row as stored and returned.
type Row struct {
	Kind    string
	PlaceID string
	Present bool
	Day     string // "" when none
	At      int64
	Device  string
	Name    string // "" when none
	Layer   string // "" when none
	Pos     *[2]float64
}

// MarshalJSON writes the row in the wire shape of api.md section 7.
func (r Row) MarshalJSON() ([]byte, error) {
	m := map[string]any{"kind": r.Kind, "placeId": r.PlaceID, "present": r.Present, "at": r.At, "device": r.Device}
	if r.Day != "" {
		m["day"] = r.Day
	}
	if r.Name != "" {
		m["name"] = r.Name
	}
	if r.Layer != "" {
		m["layer"] = r.Layer
	}
	if r.Pos != nil {
		m["pos"] = []float64{r.Pos[0], r.Pos[1]}
	}
	return json.Marshal(m)
}

// Stamp is what decides a merge: the writer's time and device, and whether the row is present.
type Stamp struct {
	At      int64  `json:"at"`
	Device  string `json:"device"`
	Present bool   `json:"present"`
}

// Merge outcomes.
const (
	Accepted = "accepted"
	Noop     = "noop"
	Lost     = "lost"
)

// Merge decides an incoming row against the stored one (nil when none), D-API-22: the larger at wins; on equal at
// the larger device id, compared as bytes, wins; the same at and device is a no-op.
func Merge(stored *Stamp, incoming Stamp) string {
	if stored == nil {
		return Accepted
	}
	switch {
	case incoming.At > stored.At:
		return Accepted
	case incoming.At < stored.At:
		return Lost
	}
	switch c := strings.Compare(incoming.Device, stored.Device); {
	case c > 0:
		return Accepted
	case c < 0:
		return Lost
	}
	return Noop
}

// LostRow is a pushed row that lost, with the winner.
type LostRow struct {
	Kind    string `json:"kind"`
	PlaceID string `json:"placeId"`
	Winner  Stamp  `json:"winner"`
}

// Rejected is a pushed row refused for good.
type Rejected struct {
	Kind    string `json:"kind"`
	PlaceID string `json:"placeId"`
	Reason  string `json:"reason"`
}

// Result is the E10 answer without serverNowMs.
type Result struct {
	Items    []Row      `json:"items"`
	Accepted int        `json:"accepted"`
	Lost     []LostRow  `json:"lost"`
	Rejected []Rejected `json:"rejected"`
	Cursor   string     `json:"cursor"`
	More     bool       `json:"more"`
}

func str(v any) (string, bool) {
	s, ok := v.(string)
	return s, ok
}

func intOf(v any) (int64, bool) {
	n, ok := v.(json.Number)
	if !ok {
		return 0, false
	}
	if i, err := strconv.ParseInt(string(n), 10, 64); err == nil {
		return i, true
	}
	f, err := strconv.ParseFloat(string(n), 64)
	if err != nil || f != math.Trunc(f) || math.Abs(f) > 1<<62 {
		return 0, false
	}
	return int64(f), true
}

func floatOf(v any) (float64, bool) {
	n, ok := v.(json.Number)
	if !ok {
		return 0, false
	}
	f, err := strconv.ParseFloat(string(n), 64)
	return f, err == nil && !math.IsInf(f, 0) && !math.IsNaN(f)
}

func round5(x float64) float64 {
	r := math.Round(math.Abs(x)*1e5) / 1e5
	if r == 0 {
		return 0
	}
	if x < 0 {
		return -r
	}
	return r
}

func realDay(s string) bool {
	if !dayRE.MatchString(s) {
		return false
	}
	t, err := time.Parse("2006-01-02", s)
	return err == nil && t.Format("2006-01-02") == s
}

func hasControl(s string) bool {
	for _, r := range s {
		if r < 0x20 || (r >= 0x7f && r <= 0x9f) {
			return true
		}
	}
	return false
}

// cutName keeps a name snapshot to MaxNameLen code points. The name only labels the row in the person's lists, and
// 74 places of the shipped data have longer names (review round 2, SL-01): refusing the row would drop the visit for
// good, so the end of an over-long name is cut off (and the spaces left at the cut) instead.
func cutName(n string) string {
	if utf8.RuneCountInString(n) <= MaxNameLen {
		return n
	}
	return strings.TrimRight(string([]rune(n)[:MaxNameLen]), " \t")
}

// Check validates one pushed row (numbers as json.Number) at the server's clock. The device is not read from the
// row: the caller stamps it. It returns the row or the reason it is refused.
func Check(m map[string]any, now time.Time) (Row, string) {
	var r Row
	kind, _ := str(m["kind"])
	place, _ := str(m["placeId"])
	r.Kind, r.PlaceID = kind, place
	if kind != "visited" && kind != "wishlist" {
		return r, "bad_kind"
	}
	if !placeIDRE.MatchString(place) {
		return r, "bad_place_id"
	}
	present, ok := m["present"].(bool)
	if !ok {
		return r, "bad_kind"
	}
	r.Present = present
	if v, has := m["layer"]; has {
		l, ok := str(v)
		if !ok || !layerRE.MatchString(l) {
			return r, "bad_layer"
		}
		r.Layer = l
	} else if present {
		return r, "bad_layer"
	}
	if v, has := m["day"]; has {
		d, ok := str(v)
		tomorrow := now.UTC().AddDate(0, 0, 1).Format("2006-01-02")
		if !ok || !realDay(d) || d < earliestDay || d > tomorrow {
			return r, "bad_day"
		}
		r.Day = d
	} else if present {
		return r, "bad_day"
	}
	if v, has := m["pos"]; has {
		a, ok := v.([]any)
		if !ok || len(a) != 2 {
			return r, "bad_pos"
		}
		lat, ok1 := floatOf(a[0])
		lon, ok2 := floatOf(a[1])
		lat, lon = round5(lat), round5(lon)
		if !ok1 || !ok2 || lat < 49.8 || lat > 61 || lon < -10.7 || lon > 2 {
			return r, "bad_pos"
		}
		r.Pos = &[2]float64{lat, lon}
	} else if present {
		return r, "bad_pos"
	}
	at, ok := intOf(m["at"])
	if !ok || at < 0 {
		return r, "bad_at"
	}
	if at > now.Add(FutureSlack).UnixMilli() {
		return r, "at_in_future"
	}
	r.At = at
	if v, has := m["name"]; has {
		n, ok := str(v)
		if !ok || hasControl(n) {
			return r, "bad_name"
		}
		r.Name = cutName(n)
	} else if present {
		return r, "bad_name"
	}
	return r, ""
}

// ParseCursor splits "<syncId>.<seq>".
func ParseCursor(c, syncID string) (int64, error) {
	if c == "" {
		return 0, nil
	}
	i := strings.LastIndexByte(c, '.')
	if i < 0 || c[:i] != syncID {
		return 0, ErrCursorMismatch
	}
	n, err := strconv.ParseInt(c[i+1:], 10, 64)
	if err != nil || n < 0 {
		return 0, ErrCursorMismatch
	}
	return n, nil
}

func nullStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// Sync pushes the rows and pulls the account's changes after the cursor, in one transaction (E10). When a new row
// would take the account past MaxRows, that row is left out, the rest of the batch is still applied and committed,
// and the answer is ErrFull (409 sync_full) with nothing pulled: the client keeps its rows and sends them again,
// and the rows already applied are then no-ops.
func Sync(ctx context.Context, db *store.DB, now time.Time, userID int64, syncID, deviceID, cursor string, limit int, items []map[string]any) (Result, error) {
	res := Result{Items: []Row{}, Lost: []LostRow{}, Rejected: []Rejected{}}
	since, err := ParseCursor(cursor, syncID)
	if err != nil {
		return res, err
	}
	full := false
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		var top int64
		if err := tx.QueryRowContext(ctx, `SELECT value FROM counters WHERE name = 'sync'`).Scan(&top); err != nil {
			return err
		}
		if since > top {
			return ErrCursorMismatch
		}
		var count int64
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM sync_items WHERE user_id = ?`, userID).Scan(&count); err != nil {
			return err
		}
		for _, m := range items {
			row, reason := Check(m, now)
			if reason != "" {
				res.Rejected = append(res.Rejected, Rejected{Kind: row.Kind, PlaceID: row.PlaceID, Reason: reason})
				continue
			}
			row.Device = deviceID
			var st Stamp
			var present int
			e := tx.QueryRowContext(ctx, `SELECT at_ms, device_id, present FROM sync_items WHERE user_id = ? AND kind = ? AND place_id = ?`,
				userID, row.Kind, row.PlaceID).Scan(&st.At, &st.Device, &present)
			var stored *Stamp
			switch {
			case e == nil:
				st.Present = present == 1
				stored = &st
			case !errors.Is(e, sql.ErrNoRows):
				return e
			}
			switch Merge(stored, Stamp{At: row.At, Device: row.Device, Present: row.Present}) {
			case Noop:
				res.Accepted++
				continue
			case Lost:
				res.Lost = append(res.Lost, LostRow{Kind: row.Kind, PlaceID: row.PlaceID, Winner: *stored})
				continue
			}
			if stored == nil {
				if count >= MaxRows {
					// D-API-27: only the rows that would add past the cap are refused; the rest of the batch,
					// updates of rows that exist above all, is still applied (review round 2, SL-04).
					full = true
					continue
				}
				count++
			}
			var seq int64
			if err := tx.QueryRowContext(ctx, `UPDATE counters SET value = value + 1 WHERE name = 'sync' RETURNING value`).Scan(&seq); err != nil {
				return err
			}
			var lat5, lon5 any
			if row.Pos != nil {
				lat5, lon5 = int64(math.Round(row.Pos[0]*1e5)), int64(math.Round(row.Pos[1]*1e5))
			}
			p := 0
			if row.Present {
				p = 1
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO sync_items(user_id, kind, place_id, present, day, at_ms, device_id, name, layer, lat5, lon5, seq)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(user_id, kind, place_id) DO UPDATE SET present = excluded.present, day = excluded.day, at_ms = excluded.at_ms,
				device_id = excluded.device_id, name = excluded.name, layer = excluded.layer, lat5 = excluded.lat5, lon5 = excluded.lon5, seq = excluded.seq`,
				userID, row.Kind, row.PlaceID, p, nullStr(row.Day), row.At, row.Device, nullStr(row.Name), nullStr(row.Layer), lat5, lon5, seq); err != nil {
				return err
			}
			res.Accepted++
		}
		if full {
			return nil // commit what was applied; the answer is sync_full, so nothing is pulled
		}
		rows, err := tx.QueryContext(ctx, `SELECT kind, place_id, present, day, at_ms, device_id, name, layer, lat5, lon5, seq FROM sync_items
			WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?`, userID, since, limit+1)
		if err != nil {
			return err
		}
		defer rows.Close()
		last := since
		for rows.Next() {
			var r Row
			var present int
			var day, name, layer sql.NullString
			var lat5, lon5 sql.NullInt64
			var seq int64
			if err := rows.Scan(&r.Kind, &r.PlaceID, &present, &day, &r.At, &r.Device, &name, &layer, &lat5, &lon5, &seq); err != nil {
				return err
			}
			if len(res.Items) == limit {
				res.More = true
				break
			}
			r.Present, r.Day, r.Name, r.Layer = present == 1, day.String, name.String, layer.String
			if lat5.Valid && lon5.Valid {
				r.Pos = &[2]float64{float64(lat5.Int64) / 1e5, float64(lon5.Int64) / 1e5}
			}
			res.Items = append(res.Items, r)
			last = seq
		}
		if err := rows.Err(); err != nil {
			return err
		}
		res.Cursor = syncID + "." + strconv.FormatInt(last, 10)
		return nil
	})
	if err != nil {
		return Result{}, err
	}
	if full {
		return Result{}, ErrFull
	}
	return res, nil
}
