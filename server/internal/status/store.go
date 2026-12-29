package status

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"interestingrocks/internal/store"
)

// minAccountAge is the MinAccountAge Recompute uses; a test of the maturity sweep sets it.
var minAccountAge = MinAccountAge

// SetMinAccountAgeForTest changes the minimum account age and returns a function that puts it back. For tests only.
func SetMinAccountAgeForTest(d time.Duration) (restore func()) {
	old := minAccountAge
	minAccountAge = d
	return func() { minAccountAge = old }
}

// exempt holds the reviewer allow-list (lower-case addresses): their accounts count at once, whatever
// MinAccountAge (decisions.md I-08 revised). The server sets it at start (one server per process).
var exempt atomic.Pointer[map[string]bool]

// SetExempt replaces the addresses whose accounts MinAccountAge does not apply to: the reviewer allow-list.
func SetExempt(emails []string) {
	m := make(map[string]bool, len(emails))
	for _, e := range emails {
		m[e] = true
	}
	exempt.Store(&m)
}

func isExempt(email string) bool {
	m := exempt.Load()
	return m != nil && (*m)[email]
}

// ErrCursorAhead is a since cursor above the highest number the server has given (it was restored from an older
// backup): the client does a full resync (409 cursor_mismatch).
var ErrCursorAhead = errors.New("status: cursor ahead of the server")

// logsQuery leaves out in SQL what Compute would drop whatever the rest says (withdrawn, away, too old, by a muted account
// or the store reviewer), so a place is not slowed by reports that do not count. Compute checks them all the same.
const logsQuery = `SELECT r.seq, r.user_id, r.created_at, r.status, r.band, r.outcome, r.day, COALESCE(r.condition, ''), r.needs,
	COALESCE(r.access, ''), r.gone, u.created_at, u.muted_at IS NOT NULL, u.sandbox, u.email
	FROM reports r JOIN users u ON u.id = r.user_id WHERE r.place_id = ? AND r.status = 'active' AND r.day >= ?
	AND r.band IN ('at', 'near') AND r.outcome IN ('found', 'not_found') AND u.muted_at IS NULL AND u.sandbox = 0`

const dueQuery = `SELECT place_id FROM status_due ORDER BY turn LIMIT ?`

func init() {
	store.RegisterQuery("status.logs", logsQuery)
	store.RegisterQuery("status.due", dueQuery)
	store.RegisterQuery("status.by_ids", `SELECT place_id, body FROM place_status WHERE removed = 0 AND place_id IN (?)`)
	store.RegisterQuery("status.changes", `SELECT place_id, removed, body, seq FROM place_status WHERE seq > ? ORDER BY seq LIMIT ?`)
	store.RegisterQuery("status.counter", `SELECT value FROM counters WHERE name = 'status'`)
}

func loadLogs(ctx context.Context, tx *sql.Tx, now time.Time, place string) ([]Log, error) {
	from := now.UTC().Truncate(oneDay).AddDate(0, -LogWindowMonths, 0).Format("2006-01-02")
	rows, err := tx.QueryContext(ctx, logsQuery, place, from)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Log
	for rows.Next() {
		var l Log
		var needs string
		var gone, muted, sandbox int
		var accCreated int64
		var email string
		if err := rows.Scan(&l.Seq, &l.UserID, &l.Created, &l.Status, &l.Band, &l.Outcome, &l.Day, &l.Condition, &needs, &l.Access, &gone,
			&accCreated, &muted, &sandbox, &email); err != nil {
			return nil, err
		}
		l.Exempt = isExempt(email)
		if needs != "" {
			l.Needs = strings.Split(needs, ",")
		}
		l.Gone, l.Muted, l.Sandbox = gone == 1, muted == 1, sandbox == 1
		l.AccountCreated = time.Unix(accCreated, 0).UTC()
		out = append(out, l)
	}
	return out, rows.Err()
}

// atOnce makes Settle publish straight away instead of leaving it to the night (STATUS_PUBLISH=now).
var atOnce atomic.Bool

// SetAtOnce chooses between publishing at once and once a night. The server sets it at start, from STATUS_PUBLISH.
func SetAtOnce(on bool) { atOnce.Store(on) }

// MarkDueTx notes that places have to be worked out again, in the transaction that changed their reports, so that nothing
// that happens to the request afterwards can lose it.
func MarkDueTx(ctx context.Context, tx *sql.Tx, places ...string) error {
	for _, p := range places {
		if _, err := tx.ExecContext(ctx, `INSERT INTO status_due(place_id) VALUES (?) ON CONFLICT DO NOTHING`, p); err != nil {
			return fmt.Errorf("status due: %w", err)
		}
	}
	return nil
}

// Settle is called after a transaction that marked places due. It does nothing, unless the server publishes at once.
func Settle(ctx context.Context, db *store.DB, now time.Time) error {
	if !atOnce.Load() {
		return nil
	}
	_, err := Publish(ctx, db, now)
	return err
}

// publishBatch is how many places one transaction works out: others get to write in between.
const publishBatch = 50

// Publish works out every place that is due and says how many there were. It runs once a night (I-81): the public feed
// then shows that something changed since yesterday, and no more. A place is taken off the list in the transaction that
// writes its status, so a run that is cut short goes on where it stopped.
func Publish(ctx context.Context, db *store.DB, now time.Time) (int, error) {
	n := 0
	for {
		var batch []string
		err := db.Tx(ctx, func(tx *sql.Tx) error {
			rows, err := tx.QueryContext(ctx, dueQuery, publishBatch)
			if err != nil {
				return err
			}
			for rows.Next() {
				var p string
				if err := rows.Scan(&p); err != nil {
					rows.Close()
					return err
				}
				batch = append(batch, p)
			}
			rows.Close()
			if err := rows.Err(); err != nil {
				return err
			}
			if err := RecomputeTx(ctx, tx, now, batch...); err != nil {
				return err
			}
			for _, p := range batch {
				if _, err := tx.ExecContext(ctx, `DELETE FROM status_due WHERE place_id = ?`, p); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return n, fmt.Errorf("status publish: %w", err)
		}
		n += len(batch)
		if len(batch) < publishBatch {
			return n, nil
		}
	}
}

// RecomputeTx recomputes the status of each place (design server.md 7.3) and writes place_status only where the body
// changed; a new status number is taken only then. A place with no result that had a row gets a removal marker. Muting
// calls it itself, so that what an abuser did is gone at once.
func RecomputeTx(ctx context.Context, tx *sql.Tx, now time.Time, places ...string) error {
	seen := map[string]bool{}
	for _, p := range places {
		if seen[p] {
			continue
		}
		seen[p] = true
		if err := recomputeOne(ctx, tx, now, p); err != nil {
			return fmt.Errorf("recompute %s: %w", p, err)
		}
	}
	return nil
}

func recomputeOne(ctx context.Context, tx *sql.Tx, now time.Time, place string) error {
	logs, err := loadLogs(ctx, tx, now, place)
	if err != nil {
		return err
	}
	body, ok := Compute(logs, now, minAccountAge)
	var storedBody string
	var removed int
	err = tx.QueryRowContext(ctx, `SELECT body, removed FROM place_status WHERE place_id = ?`, place).Scan(&storedBody, &removed)
	exists := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if !ok {
		if !exists || removed == 1 {
			return nil
		}
		seq, err := nextSeq(ctx, tx)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE place_status SET seq = ?, removed = 1, body = '{}', changed_at = ? WHERE place_id = ?`, seq, now.Unix(), place)
		return err
	}
	if exists && removed == 0 {
		var old Body
		if json.Unmarshal([]byte(storedBody), &old) == nil {
			body.Day = old.Day
			if body.JSON() == storedBody {
				return nil
			}
		}
	}
	body.Day = now.UTC().Format("2006-01-02")
	seq, err := nextSeq(ctx, tx)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO place_status(place_id, seq, removed, body, changed_at) VALUES (?, ?, 0, ?, ?)
		ON CONFLICT(place_id) DO UPDATE SET seq = excluded.seq, removed = 0, body = excluded.body, changed_at = excluded.changed_at`,
		place, seq, body.JSON(), now.Unix())
	return err
}

func nextSeq(ctx context.Context, tx *sql.Tx) (int64, error) {
	var seq int64
	err := tx.QueryRowContext(ctx, `UPDATE counters SET value = value + 1 WHERE name = 'status' RETURNING value`).Scan(&seq)
	return seq, err
}

// Record is one public record: the place id and its body, or a removal marker.
type Record struct {
	ID      string
	Removed bool
	Body    string // JSON object without id
}

// MarshalJSON writes {"id": ..., ...body} or {"id": ..., "removed": true}.
func (r Record) MarshalJSON() ([]byte, error) {
	idJSON, _ := json.Marshal(r.ID)
	if r.Removed {
		return []byte(`{"id":` + string(idJSON) + `,"removed":true}`), nil
	}
	inner := strings.TrimPrefix(r.Body, "{")
	if inner == "}" {
		return []byte(`{"id":` + string(idJSON) + `}`), nil
	}
	return []byte(`{"id":` + string(idJSON) + `,` + inner), nil
}

func counter(ctx context.Context, db *store.DB) (int64, error) {
	var v int64
	err := db.R.QueryRowContext(ctx, `SELECT value FROM counters WHERE name = 'status'`).Scan(&v)
	return v, err
}

// ByIDs returns the records of the places that have one (E15) and the current status number.
func ByIDs(ctx context.Context, db *store.DB, ids []string) ([]Record, string, error) {
	asOf, err := counter(ctx, db)
	if err != nil {
		return nil, "", fmt.Errorf("status by ids: %w", err)
	}
	out := []Record{}
	if len(ids) == 0 {
		return out, strconv.FormatInt(asOf, 10), nil
	}
	args := make([]any, len(ids))
	marks := make([]string, len(ids))
	for i, id := range ids {
		args[i] = id
		marks[i] = "?"
	}
	rows, err := db.R.QueryContext(ctx, `SELECT place_id, body FROM place_status WHERE removed = 0 AND place_id IN (`+strings.Join(marks, ",")+`)`, args...)
	if err != nil {
		return nil, "", fmt.Errorf("status by ids: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var r Record
		if err := rows.Scan(&r.ID, &r.Body); err != nil {
			return nil, "", fmt.Errorf("status by ids: %w", err)
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, "", fmt.Errorf("status by ids: %w", err)
	}
	order := map[string]int{}
	for i, id := range ids {
		if _, ok := order[id]; !ok {
			order[id] = i
		}
	}
	sort.Slice(out, func(i, j int) bool { return order[out[i].ID] < order[out[j].ID] })
	return out, strconv.FormatInt(asOf, 10), nil
}

// Changes returns what changed after since, oldest first (E16), the cursor to store and whether there is more.
func Changes(ctx context.Context, db *store.DB, since int64, limit int) (items []Record, cursor string, more bool, err error) {
	top, err := counter(ctx, db)
	if err != nil {
		return nil, "", false, fmt.Errorf("status changes: %w", err)
	}
	if since > top {
		return nil, "", false, ErrCursorAhead
	}
	rows, err := db.R.QueryContext(ctx, `SELECT place_id, removed, body, seq FROM place_status WHERE seq > ? ORDER BY seq LIMIT ?`, since, limit+1)
	if err != nil {
		return nil, "", false, fmt.Errorf("status changes: %w", err)
	}
	defer rows.Close()
	last := since
	items = []Record{}
	for rows.Next() {
		var r Record
		var removed int
		var seq int64
		if err := rows.Scan(&r.ID, &removed, &r.Body, &seq); err != nil {
			return nil, "", false, fmt.Errorf("status changes: %w", err)
		}
		if len(items) == limit {
			more = true
			break
		}
		r.Removed = removed == 1
		items = append(items, r)
		last = seq
	}
	if err := rows.Err(); err != nil {
		return nil, "", false, fmt.Errorf("status changes: %w", err)
	}
	return items, strconv.FormatInt(last, 10), more, nil
}

// placesOfUsers lists the places reported by any of the users.
func placesOfUserTx(ctx context.Context, tx *sql.Tx, userID int64) ([]string, error) {
	rows, err := tx.QueryContext(ctx, `SELECT DISTINCT place_id FROM reports WHERE user_id = ?`, userID)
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

// RecomputeUser recomputes every place an account reported (muting, unmuting).
func RecomputeUser(ctx context.Context, tx *sql.Tx, now time.Time, userID int64) error {
	places, err := placesOfUserTx(ctx, tx, userID)
	if err != nil {
		return err
	}
	return RecomputeTx(ctx, tx, now, places...)
}

const (
	metaMaturity = "last_maturity_sweep"
	metaWindow   = "last_window_sweep"
)

func readMeta(ctx context.Context, tx *sql.Tx, key string) (int64, bool, error) {
	var v string
	err := tx.QueryRowContext(ctx, `SELECT value FROM meta WHERE key = ?`, key).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, err
	}
	n, err := strconv.ParseInt(v, 10, 64)
	return n, err == nil, err
}

func writeMeta(ctx context.Context, tx *sql.Tx, key string, v int64) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, strconv.FormatInt(v, 10))
	return err
}

// MaturitySweep marks the places reported by accounts whose minimum age ended since the last sweep (design
// 7.3) due. It returns how many places it marked.
func MaturitySweep(ctx context.Context, db *store.DB, now time.Time) (int, error) {
	n := 0
	err := db.Tx(ctx, func(tx *sql.Tx) error {
		last, ok, err := readMeta(ctx, tx, metaMaturity)
		if err != nil {
			return err
		}
		if !ok {
			last = 0
		}
		age := int64(minAccountAge / time.Second)
		rows, err := tx.QueryContext(ctx, `SELECT DISTINCT r.place_id FROM reports r JOIN users u ON u.id = r.user_id
			WHERE u.created_at + ? > ? AND u.created_at + ? <= ?`, age, last, age, now.Unix())
		if err != nil {
			return err
		}
		var places []string
		for rows.Next() {
			var p string
			if err := rows.Scan(&p); err != nil {
				rows.Close()
				return err
			}
			places = append(places, p)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		n = len(places)
		if err := MarkDueTx(ctx, tx, places...); err != nil {
			return err
		}
		return writeMeta(ctx, tx, metaMaturity, now.Unix())
	})
	return n, err
}

// WindowSweep marks due the places with a report whose day crossed a window boundary (24 months for logs, the
// attribute window for condition, needs and access) since the last sweep. The first sweep looks back one day.
func WindowSweep(ctx context.Context, db *store.DB, now time.Time) (int, error) {
	n := 0
	err := db.Tx(ctx, func(tx *sql.Tx) error {
		last, ok, err := readMeta(ctx, tx, metaWindow)
		if err != nil {
			return err
		}
		if !ok {
			last = now.Add(-oneDay).Unix()
		}
		then := time.Unix(last, 0).UTC().Truncate(oneDay)
		today := now.UTC().Truncate(oneDay)
		day := func(t time.Time) string { return t.Format("2006-01-02") }
		bounds := [][2]string{
			{day(then.AddDate(0, -LogWindowMonths, 0)), day(today.AddDate(0, -LogWindowMonths, 0))},
			{day(then.AddDate(0, 0, -AttributeWindowDays)), day(today.AddDate(0, 0, -AttributeWindowDays))},
		}
		var places []string
		for _, b := range bounds {
			rows, err := tx.QueryContext(ctx, `SELECT DISTINCT place_id FROM reports WHERE status = 'active' AND day >= ? AND day < ?`, b[0], b[1])
			if err != nil {
				return err
			}
			for rows.Next() {
				var p string
				if err := rows.Scan(&p); err != nil {
					rows.Close()
					return err
				}
				places = append(places, p)
			}
			rows.Close()
			if err := rows.Err(); err != nil {
				return err
			}
		}
		if err := MarkDueTx(ctx, tx, places...); err != nil {
			return err
		}
		n = len(places)
		return writeMeta(ctx, tx, metaWindow, now.Unix())
	})
	return n, err
}

const oneDay = 24 * time.Hour
