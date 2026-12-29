package photo

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"time"

	"interestingrocks/internal/hiding"
	"interestingrocks/internal/store"
)

// The limits of section 6.6 that are counted in SQL (so they survive a restart).
const (
	PerVisit       = 4   // photos with the same report, pending or accepted
	PerDay         = 20  // rows created in the last 24 hours, removed ones included
	MaxHeld        = 200 // pending and accepted together
	MaxPending     = 30
	RemovedKeptFor = 30 * 24 * time.Hour
)

const (
	// MaxReceiving is how many uploads the server receives at once (review 4, S5): from before an upload's file is
	// read until its temporary file is gone. One more is 503 busy, and so is one more from a client address that has its
	// share of them (I-81).
	MaxReceiving = 16
	// BudgetRoomMB is the room kept under PHOTO_BUDGET_MB for the uploads in progress: each of MaxReceiving may hold
	// a temporary file of at most 8 MB and, until its row is stored, copies of about 3 MB (176 MB in all).
	BudgetRoomMB = MaxReceiving * (MaxFileBytes>>20 + 3)
	// UncheckedPart is the part (one in so many) of PHOTO_BUDGET_MB that photos still waiting for the owner may fill
	// before an account with no accepted photo has to wait, so that new accounts cannot take the room of people whose
	// photos are known to be good (I-81).
	UncheckedPart = 2
	// MutedKept is how long the waiting photos of a muted account are kept: long enough to undo a slip.
	MutedKept = 24 * time.Hour
)

var (
	ErrIDConflict = errors.New("photo: another file under this id")
	ErrNotFound   = errors.New("photo: not found")
)

// LimitError is 409 photo_limit with its reason: per_visit, total or pending.
type LimitError struct{ Reason string }

func (e *LimitError) Error() string { return "photo: limit " + e.Reason }

// DailyLimitError is 429 with the seconds until the oldest upload of the last 24 hours leaves the window.
type DailyLimitError struct{ RetryAfterS int }

func (e *DailyLimitError) Error() string {
	return fmt.Sprintf("photo: 20 a day, retry after %d s", e.RetryAfterS)
}

// Item is a stored photo. AgreedAt, CreatedAt and DecidedAt are Unix seconds.
type Item struct {
	Seq                       int64
	ID, Key                   string
	UserID                    int64
	PlaceID, Layer, PlaceName string
	PlacePos                  [2]float64 // the pin as the author's phone showed it
	Report                    *string
	TakenDay, Source          string
	Pos                       *Pos
	Credit, Licence           string
	Agreement, AgreedAt       int64
	SHA256                    []byte
	W, H                      int
	DiskBytes                 int64
	State                     string
	Reason                    *string
	Hidden                    bool
	CreatedAt                 int64
	DecidedAt                 *int64
}

// OwnState is the state the photo's author is told (E30): "shown" for one that waits to be checked but that everyone
// can already see, sent under post-review and not hidden by a report (decision I-92); else the stored state.
func (it Item) OwnState() string {
	if it.State == "pending" && !it.Hidden && hiding.Photos.ShownUnchecked(it.Agreement) {
		return "shown"
	}
	return it.State
}

// HasFiles says whether a row in this state keeps its two files.
func HasFiles(state string) bool { return state == "pending" || state == "accepted" }

const cols = `p.seq, p.id, p.user_id, p.key, p.place_id, p.layer, p.place_name, p.place_lat5, p.place_lon5, p.report_id, p.taken_day, p.source,
	p.pos_lat5, p.pos_lon5, p.pos_acc_m, p.pos_from, p.credit, p.licence, p.agreement, p.agreed_at, p.sha256,
	p.width, p.height, p.disk_bytes, p.state, p.reason, p.hidden, p.created_at, p.decided_at`

// public is the gate of everything anyone may see (E33, E35): shown (accepted, or waiting and not under the old promise:
// hiding.Photos.Live, decision I-92), not hidden, of an account neither muted nor the store reviewer's.
func public() string {
	return hiding.Photos.Live("p") + ` AND p.hidden = 0 AND u.muted_at IS NULL AND u.sandbox = 0`
}

const (
	qOwnByID  = `SELECT ` + cols + ` FROM photos p WHERE p.user_id = ? AND p.id = ?`
	qBySeq    = `SELECT ` + cols + ` FROM photos p WHERE p.seq = ?`
	qByKey    = `SELECT ` + cols + ` FROM photos p WHERE p.key = ?`
	qPerVisit = `SELECT count(*) FROM photos WHERE user_id = ? AND report_id = ? AND state IN ('pending','accepted')`
	qDay      = `SELECT count(*), COALESCE(min(created_at), 0) FROM photos WHERE user_id = ? AND created_at > ?`
	qHeld     = `SELECT COALESCE(sum(state IN ('pending','accepted')), 0), COALESCE(sum(state = 'pending'), 0) FROM photos WHERE user_id = ?`
	qUsed     = `SELECT COALESCE(sum(disk_bytes), 0) FROM photos`
	qStanding = `SELECT (SELECT COALESCE(sum(disk_bytes), 0) FROM photos WHERE state = 'pending'),
		EXISTS (SELECT 1 FROM photos WHERE user_id = ? AND state = 'accepted'), (SELECT muted_at IS NOT NULL FROM users WHERE id = ?)`
	qMutedWaiting = `SELECT p.key FROM photos p JOIN users u ON u.id = p.user_id WHERE p.state = 'pending' AND u.muted_at IS NOT NULL AND u.muted_at < ?`
	qListOwn      = `SELECT ` + cols + ` FROM photos p WHERE p.user_id = ? AND p.seq < ? ORDER BY p.seq DESC LIMIT ?`
	qListPlace    = `SELECT ` + cols + ` FROM photos p WHERE p.user_id = ? AND p.place_id = ? AND p.seq < ? ORDER BY p.seq DESC LIMIT ?`
	// A visit's own photo on the page its author shared (server.md section 18): shown before it has been checked, to those
	// given the link, and gone once it is refused, taken down, removed or hidden by reports.
	// The one the person chose comes first; without it, the newest they have sent of that visit since.
	qShared = `SELECT ` + cols + ` FROM photos p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?1 AND (p.id = ?2 OR p.place_id = ?3 AND p.taken_day >= ?4)
		AND p.state IN ('pending','accepted') AND p.hidden = 0 AND u.muted_at IS NULL ORDER BY p.id = ?2 DESC, p.seq DESC LIMIT 1`
)

// qOfPlace and qPublic are built when asked, so that the setting of hiding.KeepOldPromise holds.
func qOfPlace() string {
	return `SELECT ` + cols + ` FROM photos p JOIN users u ON u.id = p.user_id WHERE p.place_id = ? AND ` + public() +
		` ORDER BY p.taken_day DESC, p.seq DESC LIMIT ?`
}

func qPublic() string {
	return `SELECT ` + cols + ` FROM photos p JOIN users u ON u.id = p.user_id WHERE p.key = ? AND ` + public()
}

func init() {
	for name, q := range map[string]string{
		"photo.own_by_id": qOwnByID, "photo.by_seq": qBySeq, "photo.by_key": qByKey, "photo.per_visit": qPerVisit, "photo.day": qDay, "photo.held": qHeld,
		"photo.used": qUsed, "photo.list_own": qListOwn, "photo.list_place": qListPlace, "photo.of_place": qOfPlace(), "photo.public": qPublic(),
		"photo.shared": qShared,
	} {
		store.RegisterQuery(name, q)
	}
}

type querier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

// scan reads the columns of cols, then any extra columns of the query into extra.
func scan(row interface{ Scan(...any) error }, extra ...any) (Item, error) {
	var it Item
	var report, from, reason sql.NullString
	var lat, lon, acc, decided sql.NullInt64
	var hidden, plat, plon int64
	dest := append([]any{&it.Seq, &it.ID, &it.UserID, &it.Key, &it.PlaceID, &it.Layer, &it.PlaceName, &plat, &plon, &report, &it.TakenDay, &it.Source,
		&lat, &lon, &acc, &from, &it.Credit, &it.Licence, &it.Agreement, &it.AgreedAt, &it.SHA256,
		&it.W, &it.H, &it.DiskBytes, &it.State, &reason, &hidden, &it.CreatedAt, &decided}, extra...)
	if err := row.Scan(dest...); err != nil {
		return Item{}, err
	}
	it.PlacePos = [2]float64{float64(plat) / 1e5, float64(plon) / 1e5}
	if report.Valid {
		it.Report = &report.String
	}
	if lat.Valid && lon.Valid && from.Valid {
		it.Pos = &Pos{Lat: float64(lat.Int64) / 1e5, Lon: float64(lon.Int64) / 1e5, From: from.String}
		if acc.Valid {
			a := acc.Int64
			it.Pos.AccuracyM = &a
		}
	}
	if reason.Valid {
		it.Reason = &reason.String
	}
	if decided.Valid {
		d := decided.Int64
		it.DecidedAt = &d
	}
	it.Hidden = hidden != 0
	return it, nil
}

func scanAll(rows *sql.Rows, err error) ([]Item, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Item{}
	for rows.Next() {
		it, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

func e5(x float64) int64 { return int64(math.Round(x * 1e5)) }

// FindOwn is one of an account's photos by its client id; ErrNotFound otherwise.
func FindOwn(ctx context.Context, q querier, userID int64, id string) (Item, error) {
	it, err := scan(q.QueryRowContext(ctx, qOwnByID, userID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, ErrNotFound
	}
	if err != nil {
		return Item{}, fmt.Errorf("photo: find: %w", err)
	}
	return it, nil
}

// CheckLimits applies the counted limits of section 6.6 to one more upload, in the order per visit, per day, held
// in all, pending.
func CheckLimits(ctx context.Context, q querier, now time.Time, userID int64, report *string) error {
	var n int64
	if report != nil {
		if err := q.QueryRowContext(ctx, qPerVisit, userID, *report).Scan(&n); err != nil {
			return fmt.Errorf("photo: limits: %w", err)
		}
		if n >= PerVisit {
			return &LimitError{"per_visit"}
		}
	}
	var oldest int64
	if err := q.QueryRowContext(ctx, qDay, userID, now.Add(-24*time.Hour).Unix()).Scan(&n, &oldest); err != nil {
		return fmt.Errorf("photo: limits: %w", err)
	}
	if n >= PerDay {
		return &DailyLimitError{RetryAfterS: int(max(1, oldest+24*3600-now.Unix()))}
	}
	var held, pending int64
	if err := q.QueryRowContext(ctx, qHeld, userID).Scan(&held, &pending); err != nil {
		return fmt.Errorf("photo: limits: %w", err)
	}
	if held >= MaxHeld {
		return &LimitError{"total"}
	}
	if pending >= MaxPending {
		return &LimitError{"pending"}
	}
	return nil
}

// Used is the disk all copies take, by their rows.
func Used(ctx context.Context, q querier) (int64, error) {
	var n int64
	if err := q.QueryRowContext(ctx, qUsed).Scan(&n); err != nil {
		return 0, fmt.Errorf("photo: used: %w", err)
	}
	return n, nil
}

// Standing is what the disk budget needs to know of an account and of the photos still waiting: the bytes those take in
// all, whether the account has a photo the owner accepted, and whether it is muted.
func Standing(ctx context.Context, q querier, userID int64) (waiting int64, known, muted bool, err error) {
	err = q.QueryRowContext(ctx, qStanding, userID, userID).Scan(&waiting, &known, &muted)
	if err != nil {
		err = fmt.Errorf("photo: standing: %w", err)
	}
	return waiting, known, muted, err
}

// ExpireMuted ends the waiting photos of accounts muted for longer than MutedKept, as ExpirePending does for old ones, and
// returns their keys so the caller deletes the files. The owner is not shown a muted account's photos, so nothing else
// would free the room they take before 90 days have passed.
func ExpireMuted(ctx context.Context, db *store.DB, now time.Time) (keys []string, err error) {
	before := now.Add(-MutedKept).Unix()
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		rows, e := tx.QueryContext(ctx, qMutedWaiting, before)
		if e != nil {
			return e
		}
		for rows.Next() {
			var k string
			if e := rows.Scan(&k); e != nil {
				rows.Close()
				return e
			}
			keys = append(keys, k)
		}
		rows.Close()
		if e := rows.Err(); e != nil || len(keys) == 0 {
			return e
		}
		_, e = tx.ExecContext(ctx, `UPDATE photos SET state = 'expired', `+clearSQL+`, decided_at = ? WHERE state = 'pending' AND user_id IN
			(SELECT id FROM users WHERE muted_at IS NOT NULL AND muted_at < ?)`, now.Unix(), before)
		return e
	})
	if err != nil {
		return nil, fmt.Errorf("photo: expire muted: %w", err)
	}
	return keys, nil
}

// Insert stores a new pending photo whose copies are already written under key, in one transaction. A row already
// there under the same id (a repeat that raced the first) is returned with created false when its SHA-256 is the
// same, ErrIDConflict otherwise; the caller then deletes its own files.
func Insert(ctx context.Context, db *store.DB, now time.Time, userID int64, rec *Record, key string, c *Copies) (it Item, created bool, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		old, e := scan(tx.QueryRowContext(ctx, qOwnByID, userID, rec.ID))
		switch {
		case e == nil:
			if string(old.SHA256) != string(rec.SHA256[:]) {
				return ErrIDConflict
			}
			it = old
			return nil
		case !errors.Is(e, sql.ErrNoRows):
			return e
		}
		var lat, lon, acc, from any
		if rec.Pos != nil {
			lat, lon, from = e5(rec.Pos.Lat), e5(rec.Pos.Lon), rec.Pos.From
			if rec.Pos.AccuracyM != nil {
				acc = *rec.Pos.AccuracyM
			}
		}
		var report any
		if rec.Report != nil {
			report = *rec.Report
		}
		res, e := tx.ExecContext(ctx, `INSERT INTO photos(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, report_id,
			taken_day, source, pos_lat5, pos_lon5, pos_acc_m, pos_from, credit, licence, agreement, agreed_at, sha256, width, height,
			disk_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			rec.ID, userID, key, rec.Place.ID, rec.Place.Layer, rec.Place.Name, e5(rec.Place.Pos[0]), e5(rec.Place.Pos[1]), report,
			rec.TakenDay, rec.Source, lat, lon, acc, from, rec.Credit, rec.Licence, rec.Agreement, rec.AgreedAtMs/1000, rec.SHA256[:],
			c.W, c.H, c.Bytes(), now.Unix())
		if e != nil {
			return e
		}
		seq, _ := res.LastInsertId()
		if e = hiding.Photos.Arrived(ctx, tx, seq); e != nil { // where an automatic check would go (decision I-92)
			return e
		}
		it, e = scan(tx.QueryRowContext(ctx, qBySeq, seq))
		created = e == nil
		return e
	})
	if err != nil {
		return Item{}, false, err
	}
	return it, created, nil
}

// ListOwn is an account's photos in every state, newest first (E30); place filters by place id when not empty.
// before is the cursor (0 for the first page); next is 0 on the last page.
func ListOwn(ctx context.Context, db *store.DB, userID int64, place string, before int64, limit int) (items []Item, next int64, err error) {
	if before <= 0 {
		before = 1 << 62
	}
	if place != "" {
		items, err = scanAll(db.R.QueryContext(ctx, qListPlace, userID, place, before, limit+1))
	} else {
		items, err = scanAll(db.R.QueryContext(ctx, qListOwn, userID, before, limit+1))
	}
	if err != nil {
		return nil, 0, fmt.Errorf("photo: list: %w", err)
	}
	if len(items) > limit {
		items = items[:limit]
		next = items[limit-1].Seq
	}
	return items, next, nil
}

// OfPlace is what everyone sees of a place (E33): accepted, not hidden, of authors neither muted nor sandbox, the most
// recently taken first (Edward, 28 December 2026: "most recent photo always"), at most limit.
func OfPlace(ctx context.Context, db *store.DB, place string, limit int) ([]Item, error) {
	items, err := scanAll(db.R.QueryContext(ctx, qOfPlace(), place, limit))
	if err != nil {
		return nil, fmt.Errorf("photo: of place: %w", err)
	}
	return items, nil
}

// Public is the row of a public file (E35) by its key, under the same gate as OfPlace; ErrNotFound otherwise.
func Public(ctx context.Context, db *store.DB, key string) (Item, error) {
	it, err := scan(db.R.QueryRowContext(ctx, qPublic(), key))
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, ErrNotFound
	}
	if err != nil {
		return Item{}, fmt.Errorf("photo: public: %w", err)
	}
	return it, nil
}

// Shared is the photo for the page of a visit a person shared: the one they chose, by its client id, while it may be shown,
// else their newest of that place from the visit's day on; ErrNotFound when there is none. It is on that page only, so the
// store reviewer's photo is shown there too.
func Shared(ctx context.Context, db *store.DB, userID int64, id, place, day string) (Item, error) {
	it, err := scan(db.R.QueryRowContext(ctx, qShared, userID, id, place, day))
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, ErrNotFound
	}
	if err != nil {
		return Item{}, fmt.Errorf("photo: shared: %w", err)
	}
	return it, nil
}

// Remove is the author's removal (E32): the state becomes removed, the position and the disk bytes are cleared and
// decided_at holds the time, in one transaction. It is idempotent. hadFiles says whether the caller must now delete
// the two files (after the commit).
func Remove(ctx context.Context, db *store.DB, now time.Time, userID int64, id string) (it Item, hadFiles bool, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		old, e := scan(tx.QueryRowContext(ctx, qOwnByID, userID, id))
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
		hadFiles = HasFiles(old.State)
		if _, e := tx.ExecContext(ctx, `UPDATE photos SET state = 'removed', pos_lat5 = NULL, pos_lon5 = NULL, pos_acc_m = NULL,
			pos_from = NULL, disk_bytes = 0, decided_at = ? WHERE seq = ?`, now.Unix(), old.Seq); e != nil {
			return e
		}
		it, e = scan(tx.QueryRowContext(ctx, qBySeq, old.Seq))
		return e
	})
	if err != nil {
		return Item{}, false, err
	}
	return it, hadFiles, nil
}

// PruneRemoved deletes rows removed more than 30 days ago (section 6.3: other phones learn of a removal meanwhile).
func PruneRemoved(ctx context.Context, db *store.DB, now time.Time) (n int64, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		res, e := tx.ExecContext(ctx, `DELETE FROM photos WHERE state = 'removed' AND decided_at < ?`, now.Add(-RemovedKeptFor).Unix())
		if e != nil {
			return e
		}
		n, e = res.RowsAffected()
		return e
	})
	return n, err
}

// Files is the folder of the copies, PHOTO_DIR/files.
type Files string

// Path is the file of one copy: size "d" (display) or "t" (thumb).
func (f Files) Path(key, size string) string { return filepath.Join(string(f), key+"-"+size+".jpg") }

// Write puts both copies in place, each written to a temporary name and renamed, so a file under a key is always
// whole. On an error neither is left.
func (f Files) Write(key string, c *Copies) error {
	for _, w := range []struct {
		size string
		b    []byte
	}{{"d", c.Display}, {"t", c.Thumb}} {
		tmp, err := os.CreateTemp(string(f), ".w-*")
		if err == nil {
			_, err = tmp.Write(w.b)
			if cerr := tmp.Close(); err == nil {
				err = cerr
			}
			if err == nil {
				err = os.Rename(tmp.Name(), f.Path(key, w.size))
			}
			if err != nil {
				os.Remove(tmp.Name())
			}
		}
		if err != nil {
			f.Delete(key)
			return fmt.Errorf("photo: write copies: %w", err)
		}
	}
	return nil
}

// Delete removes both copies of a key; a file already gone is not an error.
func (f Files) Delete(key string) error {
	var first error
	for _, s := range []string{"d", "t"} {
		if err := os.Remove(f.Path(key, s)); err != nil && !errors.Is(err, os.ErrNotExist) && first == nil {
			first = err
		}
	}
	return first
}

// SweepTmp deletes files in dir older than age (the start-up sweep of PHOTO_DIR/tmp) and says how many went.
func SweepTmp(dir string, now time.Time, age time.Duration) int {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return 0
	}
	n := 0
	for _, e := range ents {
		info, err := e.Info()
		if err != nil || !info.Mode().IsRegular() || now.Sub(info.ModTime()) < age {
			continue
		}
		if os.Remove(filepath.Join(dir, e.Name())) == nil {
			n++
		}
	}
	return n
}
