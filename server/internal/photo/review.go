package photo

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"interestingrocks/internal/hiding"
	"interestingrocks/internal/store"
)

// The review of photos (docs/app/design/photos.md 6.2 to 6.4, build step 3): the queue of pending photos, the list of
// photos with open reports, the reviewer's decisions, and the clean-up the daily prune does. Nothing here is public.

// Times of the review and the prune (photos.md 6.3).
const (
	UndoWithin   = 24 * time.Hour      // an accept or a keep can be undone for this long
	PendingKept  = 90 * 24 * time.Hour // a photo nobody decided becomes expired
	FlagsKept    = 180 * 24 * time.Hour
	OrphanMinAge = time.Hour // a file younger than this may belong to an upload whose row is not stored yet
)

// RejectReasons are the reason codes of a reject (E37), in the order the review page offers them.
var RejectReasons = []string{"blurry", "other_place", "people", "private", "rules", "copy", "duplicate"}

// The item errors of a decision (E37), as the review pages and the JSON answer name them.
const (
	ErrCodeNotFound    = "not_found"
	ErrCodeNotPending  = "not_pending" // the photo is not in a state this decision can change
	ErrCodeBadDecision = "bad_decision"
	ErrCodeBadReason   = "bad_reason"
	ErrCodeCannotUndo  = "cannot_undo"
)

// DecisionError is a decision refused for one of the codes above; nothing was changed.
type DecisionError struct{ Code string }

func (e *DecisionError) Error() string { return "photo: decision refused: " + e.Code }

// authorCounts is the review queue's rule for authors: neither muted nor the store reviewer's (photos.md 6.4).
const authorCounts = `u.muted_at IS NULL AND u.sandbox = 0`

// visitSQL is the outcome of the visit log a photo names, when that report is stored and active.
const visitSQL = `(SELECT r.outcome FROM reports r WHERE r.user_id = p.user_id AND r.id = p.report_id AND r.status = 'active' ORDER BY r.seq DESC LIMIT 1)`

const (
	qQueue = `SELECT ` + cols + `, ` + visitSQL + ` FROM photos p JOIN users u ON u.id = p.user_id
		WHERE p.state = 'pending' AND ` + authorCounts + ` AND p.seq > ? ORDER BY p.seq LIMIT ?`
	qCountQueue = `SELECT count(*), COALESCE(sum(p.seq > ?), 0) FROM photos p JOIN users u ON u.id = p.user_id
		WHERE p.state = 'pending' AND ` + authorCounts
	// Open reports count on accepted photos only: a photo removed, taken down or undone leaves nothing to answer.
	flagsFrom = `FROM photo_flags f JOIN photos p ON p.seq = f.photo_seq WHERE f.state = 'open' AND p.state = 'accepted'`
	qFlagged  = `SELECT ` + cols + `, count(*), min(f.created_at), max(f.created_at), max(f.seq), group_concat(f.reason, ' ') ` + flagsFrom +
		` GROUP BY p.seq
		ORDER BY max((SELECT d.user_id IS NOT NULL FROM devices d WHERE d.id = f.device_id)) DESC, min(f.created_at), p.seq LIMIT ?`
	qFlagNotes  = `SELECT note FROM photo_flags WHERE photo_seq = ? AND state = 'open' AND note IS NOT NULL AND note <> '' ORDER BY seq LIMIT 20`
	qCountFlags = `SELECT count(DISTINCT p.seq), count(DISTINCT CASE WHEN f.seq > ? THEN p.seq END) ` + flagsFrom
	qLastKeep   = `SELECT max(decided_at) FROM photo_flags WHERE photo_seq = ? AND state = 'kept'`
	qOpenFlags  = `SELECT count(*) FROM photo_flags WHERE photo_seq = ? AND state = 'open'`
	qRecent     = `SELECT ` + cols + `, 'accepted', p.decided_at FROM photos p WHERE p.state = 'accepted' AND p.decided_by = ? AND p.decided_at >= ?
		UNION ALL SELECT ` + cols + `, 'kept', max(f.decided_at) FROM photos p JOIN photo_flags f ON f.photo_seq = p.seq
		WHERE p.state = 'accepted' AND f.state = 'kept' AND f.decided_at >= ? GROUP BY p.seq
		ORDER BY 31 DESC LIMIT 50`
	qWithFiles = `SELECT key FROM photos WHERE state IN ('pending','accepted')`
)

// qStale are the photos that waited too long: never one that is shown before review (decision I-92), which must not
// vanish because nobody looked at it.
func notShown() string { return `NOT ` + hiding.Photos.Live("photos") }

func qStale() string {
	return `SELECT key FROM photos WHERE state = 'pending' AND created_at < ? AND ` + notShown()
}

func init() {
	for name, q := range map[string]string{
		"photo.queue": qQueue, "photo.count_queue": qCountQueue, "photo.flagged": qFlagged, "photo.flag_notes": qFlagNotes,
		"photo.count_flags": qCountFlags, "photo.last_keep": qLastKeep, "photo.open_flags": qOpenFlags, "photo.recent": qRecent,
		"photo.with_files": qWithFiles, "photo.stale": qStale(),
	} {
		store.RegisterQuery(name, q)
	}
}

// Queued is a pending photo as the reviewer sees it: the row and the outcome of its visit log ("" when the report is
// not stored, withdrawn or deleted).
type Queued struct {
	Item
	Outcome string
}

// Queue is a page of the review queue (E36): pending photos of authors neither muted nor sandbox, oldest first,
// after the photo numbered after (0 for the first page). next is 0 on the last page; pending counts them all.
func Queue(ctx context.Context, db *store.DB, after int64, limit int) (items []Queued, next int64, pending int, err error) {
	rows, err := db.R.QueryContext(ctx, qQueue, after, limit+1)
	if err != nil {
		return nil, 0, 0, fmt.Errorf("photo: queue: %w", err)
	}
	defer rows.Close()
	items = []Queued{}
	for rows.Next() {
		var outcome sql.NullString
		it, err := scan(rows, &outcome)
		if err != nil {
			return nil, 0, 0, fmt.Errorf("photo: queue: %w", err)
		}
		items = append(items, Queued{Item: it, Outcome: outcome.String})
	}
	if err := rows.Err(); err != nil {
		return nil, 0, 0, fmt.Errorf("photo: queue: %w", err)
	}
	if len(items) > limit {
		items = items[:limit]
		next = items[limit-1].Seq
	}
	pending, _, err = CountQueue(ctx, db.R, 0)
	return items, next, pending, err
}

// Querier is a *sql.DB or a *sql.Tx.
type Querier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// CountQueue counts the photos in the review queue by the queue's own rule, and those of them numbered above
// afterSeq: the ones that came in since (the review notice, design server.md 8.6).
func CountQueue(ctx context.Context, q Querier, afterSeq int64) (all, newer int, err error) {
	if err := q.QueryRowContext(ctx, qCountQueue, afterSeq).Scan(&all, &newer); err != nil {
		return 0, 0, fmt.Errorf("photo: count the queue: %w", err)
	}
	return all, newer, nil
}

// CountFlagged counts the accepted photos with open reports, and those of them with a report numbered above
// afterSeq (the review notice).
func CountFlagged(ctx context.Context, q Querier, afterSeq int64) (all, newer int, err error) {
	if err := q.QueryRowContext(ctx, qCountFlags, afterSeq).Scan(&all, &newer); err != nil {
		return 0, 0, fmt.Errorf("photo: count reports: %w", err)
	}
	return all, newer, nil
}

// Flagged is an accepted photo with open reports: how many devices reported it, the reasons they gave (each once,
// in the order of photo_flags' reasons), the words typed, and when the first and the latest came.
type Flagged struct {
	Item
	Devices        int
	Reasons, Notes []string
	First, Latest  int64
	Seen           int64 // the newest report listed; a keep answers the reports up to it, not one that came since
}

// FlagReasons are the reasons of a report of a photo (E34), in the order the pages list them.
var FlagReasons = []string{"person", "offensive", "unlawful", "private", "copy", "wrong_place", "other"}

// Flags lists the photos with open reports, the longest waiting first, at most limit.
func Flags(ctx context.Context, db *store.DB, limit int) ([]Flagged, error) {
	rows, err := db.R.QueryContext(ctx, qFlagged, limit)
	if err != nil {
		return nil, fmt.Errorf("photo: reports: %w", err)
	}
	out := []Flagged{}
	for rows.Next() {
		var f Flagged
		var reasons string
		it, err := scan(rows, &f.Devices, &f.First, &f.Latest, &f.Seen, &reasons)
		if err != nil {
			rows.Close()
			return nil, fmt.Errorf("photo: reports: %w", err)
		}
		f.Item = it
		have := strings.Fields(reasons)
		for _, r := range FlagReasons {
			if slices.Contains(have, r) {
				f.Reasons = append(f.Reasons, r)
			}
		}
		out = append(out, f)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("photo: reports: %w", err)
	}
	for i := range out {
		nr, err := db.R.QueryContext(ctx, qFlagNotes, out[i].Seq)
		if err != nil {
			return nil, fmt.Errorf("photo: report notes: %w", err)
		}
		for nr.Next() {
			var n string
			if err := nr.Scan(&n); err != nil {
				nr.Close()
				return nil, fmt.Errorf("photo: report notes: %w", err)
			}
			out[i].Notes = append(out[i].Notes, n)
		}
		nr.Close()
		if err := nr.Err(); err != nil {
			return nil, fmt.Errorf("photo: report notes: %w", err)
		}
	}
	return out, nil
}

// Recent is one of the reviewer's decisions that can still be undone: "accepted" (by this reviewer) or "kept".
type Recent struct {
	Item
	Decision string
	At       int64
}

// RecentDecisions are the accepts of this reviewer and the keeps of the last UndoWithin, newest first, at most 50.
func RecentDecisions(ctx context.Context, db *store.DB, now time.Time, reviewerID int64) ([]Recent, error) {
	since := now.Add(-UndoWithin).Unix()
	rows, err := db.R.QueryContext(ctx, qRecent, reviewerID, since, since)
	if err != nil {
		return nil, fmt.Errorf("photo: recent: %w", err)
	}
	defer rows.Close()
	out := []Recent{}
	for rows.Next() {
		var r Recent
		it, err := scan(rows, &r.Decision, &r.At)
		if err != nil {
			return nil, fmt.Errorf("photo: recent: %w", err)
		}
		r.Item = it
		out = append(out, r)
	}
	return out, rows.Err()
}

// ByKey is a photo by its key, in any state; ErrNotFound otherwise.
func ByKey(ctx context.Context, q Querier, key string) (Item, error) {
	it, err := scan(q.QueryRowContext(ctx, qByKey, key))
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, ErrNotFound
	}
	if err != nil {
		return Item{}, fmt.Errorf("photo: by key: %w", err)
	}
	return it, nil
}

// clearSQL is the change of a row that loses its files: the position goes, and the disk it took.
const clearSQL = `pos_lat5 = NULL, pos_lon5 = NULL, pos_acc_m = NULL, pos_from = NULL, disk_bytes = 0, hidden = 0`

// Decide applies one reviewer's decision to the photo of key, in one transaction (E37):
//
//   - accept: pending to accepted; open reports up to seen (a photo shown before review, decision I-92) are kept.
//   - reject: pending to rejected, with a reason of RejectReasons; position and files go.
//   - keep: an accepted photo's open reports are answered "kept" and it is shown again.
//   - take_down: accepted to taken_down; its open reports are answered so; position and files go.
//   - undo: the latest accept or keep within UndoWithin goes back (accepted to pending, kept reports to open, and
//     the photo's hidden mark worked out again by the one rule of package hiding, decision I-58). A reject or a
//     take-down cannot be undone: the files are gone.
//
// seen is the newest report the reviewer was shown (Flagged.Seen): a keep leaves later ones open. 0 answers them all.
//
// hadFiles says whether the caller must now delete the photo's files (after the commit). A refusal is a
// *DecisionError and changes nothing.
func Decide(ctx context.Context, db *store.DB, now time.Time, reviewerID int64, key, decision, reason string, seen int64) (it Item, hadFiles bool, err error) {
	at := now.Unix()
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		old, e := ByKey(ctx, tx, key)
		if errors.Is(e, ErrNotFound) {
			return &DecisionError{ErrCodeNotFound}
		}
		if e != nil {
			return e
		}
		var open int
		if e := tx.QueryRowContext(ctx, qOpenFlags, old.Seq).Scan(&open); e != nil {
			return e
		}
		exec := func(q string, args ...any) {
			if e == nil {
				_, e = tx.ExecContext(ctx, q, args...)
			}
		}
		switch decision {
		case "accept":
			if old.State != "pending" {
				return &DecisionError{ErrCodeNotPending}
			}
			exec(`UPDATE photos SET state = 'accepted', reason = NULL, decided_at = ?, decided_by = ? WHERE seq = ?`, at, reviewerID, old.Seq)
			// One shown before review may have been reported (decision I-92): accepting it answers the reports the
			// reviewer was shown, as a keep does; later ones stay open.
			exec(`UPDATE photo_flags SET state = 'kept', decided_at = ? WHERE photo_seq = ? AND state = 'open' AND (? = 0 OR seq <= ?)`, at, old.Seq, seen, seen)
		case "reject":
			if !slices.Contains(RejectReasons, reason) {
				return &DecisionError{ErrCodeBadReason}
			}
			if old.State != "pending" {
				return &DecisionError{ErrCodeNotPending}
			}
			exec(`UPDATE photos SET state = 'rejected', reason = ?, `+clearSQL+`, decided_at = ?, decided_by = ? WHERE seq = ?`, reason, at, reviewerID, old.Seq)
			hadFiles = true
		case "keep":
			if old.State != "accepted" || open == 0 {
				return &DecisionError{ErrCodeNotPending}
			}
			exec(`UPDATE photo_flags SET state = 'kept', decided_at = ? WHERE photo_seq = ? AND state = 'open' AND (? = 0 OR seq <= ?)`, at, old.Seq, seen, seen)
			exec(`UPDATE photos SET hidden = 0 WHERE seq = ?`, old.Seq)
		case "take_down":
			if old.State != "accepted" {
				return &DecisionError{ErrCodeNotPending}
			}
			exec(`UPDATE photo_flags SET state = 'taken_down', decided_at = ? WHERE photo_seq = ? AND state = 'open'`, at, old.Seq)
			exec(`UPDATE photos SET state = 'taken_down', reason = NULL, `+clearSQL+`, decided_at = ?, decided_by = ? WHERE seq = ?`, at, reviewerID, old.Seq)
			hadFiles = true
		case "undo":
			if old.State != "accepted" {
				return &DecisionError{ErrCodeCannotUndo}
			}
			var kept sql.NullInt64
			if e := tx.QueryRowContext(ctx, qLastKeep, old.Seq).Scan(&kept); e != nil {
				return e
			}
			since := now.Add(-UndoWithin).Unix()
			switch {
			case kept.Valid && kept.Int64 >= since && (old.DecidedAt == nil || kept.Int64 >= *old.DecidedAt):
				exec(`UPDATE photo_flags SET state = 'open', decided_at = NULL WHERE photo_seq = ? AND state = 'kept' AND decided_at = ?`, old.Seq, kept.Int64)
				if e == nil {
					e = hiding.Photos.Item(ctx, tx, old.Seq)
				}
			case old.DecidedAt != nil && *old.DecidedAt >= since:
				exec(`UPDATE photos SET state = 'pending', decided_at = NULL, decided_by = NULL WHERE seq = ?`, old.Seq)
			default:
				return &DecisionError{ErrCodeCannotUndo}
			}
		default:
			return &DecisionError{ErrCodeBadDecision}
		}
		if e != nil {
			return e
		}
		it, e = ByKey(ctx, tx, key)
		return e
	})
	if err != nil {
		return Item{}, false, err
	}
	return it, hadFiles, nil
}

// ExpirePending makes every photo pending for longer than PendingKept expired (position and disk cleared, decided_at
// the time of the prune), in one transaction, and returns their keys so the caller deletes their files after it.
func ExpirePending(ctx context.Context, db *store.DB, now time.Time) (keys []string, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		rows, e := tx.QueryContext(ctx, qStale(), now.Add(-PendingKept).Unix())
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
		if e := rows.Err(); e != nil {
			return e
		}
		_, e = tx.ExecContext(ctx, `UPDATE photos SET state = 'expired', `+clearSQL+`, decided_at = ? WHERE state = 'pending' AND created_at < ? AND `+notShown(),
			now.Unix(), now.Add(-PendingKept).Unix())
		return e
	})
	if err != nil {
		return nil, fmt.Errorf("photo: expire: %w", err)
	}
	return keys, nil
}

// PruneFlags deletes reports of photos decided more than FlagsKept ago (the privacy notice: "deleted 180 days after
// it is decided").
func PruneFlags(ctx context.Context, db *store.DB, now time.Time) (n int64, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		res, e := tx.ExecContext(ctx, `DELETE FROM photo_flags WHERE state <> 'open' AND decided_at < ?`, now.Add(-FlagsKept).Unix())
		if e != nil {
			return e
		}
		n, e = res.RowsAffected()
		return e
	})
	return n, err
}

// WithFiles is the set of keys whose rows keep files (pending and accepted).
func WithFiles(ctx context.Context, q interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}) (map[string]bool, error) {
	rows, err := q.QueryContext(ctx, qWithFiles)
	if err != nil {
		return nil, fmt.Errorf("photo: keys: %w", err)
	}
	defer rows.Close()
	keep := map[string]bool{}
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			return nil, fmt.Errorf("photo: keys: %w", err)
		}
		keep[k] = true
	}
	return keep, rows.Err()
}

// Sweep deletes the files of the folder that no row keeps: a copy whose key is not in keep, and a half-written
// copy (".w-*"), each only when older than minAge, so an upload whose files are written but whose row is not yet
// stored keeps them. It says how many files went; a file it could not delete is counted in failed.
func (f Files) Sweep(keep map[string]bool, now time.Time, minAge time.Duration) (deleted, failed int) {
	ents, err := os.ReadDir(string(f))
	if err != nil {
		return 0, 0
	}
	for _, e := range ents {
		name := e.Name()
		key := strings.TrimSuffix(strings.TrimSuffix(name, "-d.jpg"), "-t.jpg")
		if key != name && keep[key] {
			continue
		}
		info, err := e.Info()
		if err != nil || !info.Mode().IsRegular() || now.Sub(info.ModTime()) < minAge {
			continue
		}
		if os.Remove(filepath.Join(string(f), name)) == nil {
			deleted++
		} else {
			failed++
		}
	}
	return deleted, failed
}
