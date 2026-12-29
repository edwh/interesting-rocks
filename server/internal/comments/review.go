package comments

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"interestingrocks/internal/hiding"
	"interestingrocks/internal/store"
)

// The review of comments (docs/app/design/comments.md 4.2 E50 and E51, 4.3, 4.6, build step 3): the queue of pending
// comments, the list of accepted comments with open reports, and the reviewer's decisions. Nothing here is public.

// RejectReasons are the reason codes of a comment not used (E51), in the order the review page offers them: the
// app's comment.reason.* words.
var RejectReasons = []string{"personal", "offensive", "advert", "off_topic", "unsafe", "copied", "rules"}

// The item errors of a decision (E51), as the review page and the JSON answer name them.
const (
	ErrCodeNotFound    = "not_found"
	ErrCodeNotPending  = "not_pending" // the comment is not in a state this decision can change
	ErrCodeBadDecision = "bad_decision"
	ErrCodeBadReason   = "bad_reason"
	ErrCodeCannotUndo  = "cannot_undo"
)

// DecisionError is a decision refused for one of the codes above; nothing was changed.
type DecisionError struct{ Code string }

func (e *DecisionError) Error() string { return "comments: decision refused: " + e.Code }

// writerCounts is the review queue's rule for writers: neither muted nor the store reviewer's (section 4.6).
const writerCounts = `u.muted_at IS NULL AND u.sandbox = 0`

const (
	qQueue = `SELECT ` + cols + ` FROM comments c JOIN users u ON u.id = c.user_id
		WHERE c.state = 'pending' AND ` + writerCounts + ` AND c.seq > ? ORDER BY c.seq LIMIT ?`
	qCountQueue = `SELECT count(*), COALESCE(sum(c.seq > ?), 0) FROM comments c JOIN users u ON u.id = c.user_id
		WHERE c.state = 'pending' AND ` + writerCounts
	// Open reports count on accepted comments only: a comment removed, taken down or undone leaves nothing to answer.
	flagsFrom = `FROM comment_flags f JOIN comments c ON c.seq = f.comment_seq WHERE f.state = 'open' AND c.state = 'accepted'`
	qFlagged  = `SELECT ` + cols + `, count(*), min(f.created_at), max(f.created_at), max(f.seq), group_concat(f.reason, ' ') ` + flagsFrom +
		` GROUP BY c.seq
		ORDER BY max((SELECT d.user_id IS NOT NULL FROM devices d WHERE d.id = f.device_id)) DESC, min(f.created_at), c.seq LIMIT ?`
	qFlagNotes  = `SELECT note FROM comment_flags WHERE comment_seq = ? AND state = 'open' AND note IS NOT NULL AND note <> '' ORDER BY seq LIMIT 20`
	qCountFlags = `SELECT count(DISTINCT c.seq), count(DISTINCT CASE WHEN f.seq > ? THEN c.seq END) ` + flagsFrom
	qLastKeep   = `SELECT max(decided_at) FROM comment_flags WHERE comment_seq = ? AND state = 'kept'`
	qOpenFlags  = `SELECT count(*) FROM comment_flags WHERE comment_seq = ? AND state = 'open'`
	// qRecent are the decisions of the last day that can be undone: this reviewer's accepts and rejects, and keeps.
	qRecent = `SELECT ` + cols + `, c.state, c.decided_at FROM comments c WHERE c.state IN ('accepted','rejected') AND c.decided_by = ? AND c.decided_at >= ?
		UNION ALL SELECT ` + cols + `, 'kept', max(f.decided_at) FROM comments c JOIN comment_flags f ON f.comment_seq = c.seq
		WHERE c.state = 'accepted' AND f.state = 'kept' AND f.decided_at >= ? GROUP BY c.seq
		ORDER BY 25 DESC LIMIT 50`
)

func init() {
	for name, q := range map[string]string{
		"comment.queue": qQueue, "comment.count_queue": qCountQueue, "comment.flagged": qFlagged, "comment.flag_notes": qFlagNotes,
		"comment.count_flags": qCountFlags, "comment.last_keep": qLastKeep, "comment.open_flags": qOpenFlags, "comment.recent": qRecent,
	} {
		store.RegisterQuery(name, q)
	}
}

// Queue is a page of the review queue (E50): pending comments of writers neither muted nor the store reviewer's,
// oldest first, after the comment numbered after (0 for the first page). next is 0 on the last page; pending counts
// them all.
func Queue(ctx context.Context, db *store.DB, after int64, limit int) (items []Item, next int64, pending int, err error) {
	items, err = ScanAll(db.R.QueryContext(ctx, qQueue, after, limit+1))
	if err != nil {
		return nil, 0, 0, fmt.Errorf("comments: queue: %w", err)
	}
	if len(items) > limit {
		items = items[:limit]
		next = items[limit-1].Seq
	}
	pending, _, err = CountQueue(ctx, db.R, 0)
	return items, next, pending, err
}

// CountQueue counts the comments in the review queue by the queue's own rule, and those of them numbered above
// afterSeq: the ones that came in since (the review notice, design server.md 8.6).
func CountQueue(ctx context.Context, q Querier, afterSeq int64) (all, newer int, err error) {
	if err := q.QueryRowContext(ctx, qCountQueue, afterSeq).Scan(&all, &newer); err != nil {
		return 0, 0, fmt.Errorf("comments: count the queue: %w", err)
	}
	return all, newer, nil
}

// CountFlagged counts the accepted comments with open reports, and those of them with a report numbered above
// afterSeq (the review notice).
func CountFlagged(ctx context.Context, q Querier, afterSeq int64) (all, newer int, err error) {
	if err := q.QueryRowContext(ctx, qCountFlags, afterSeq).Scan(&all, &newer); err != nil {
		return 0, 0, fmt.Errorf("comments: count reports: %w", err)
	}
	return all, newer, nil
}

// Flagged is an accepted comment with open reports: how many devices reported it, the reasons they gave (each once,
// in the order of FlagReasons), the words typed, and when the first and the latest came.
type Flagged struct {
	Item
	Devices        int
	Reasons, Notes []string
	First, Latest  int64
	Seen           int64 // the newest report listed; a keep answers the reports up to it, not one that came since
}

// Flags lists the comments with open reports, the longest waiting first, at most limit.
func Flags(ctx context.Context, db *store.DB, limit int) ([]Flagged, error) {
	rows, err := db.R.QueryContext(ctx, qFlagged, limit)
	if err != nil {
		return nil, fmt.Errorf("comments: reports: %w", err)
	}
	out := []Flagged{}
	for rows.Next() {
		var f Flagged
		var reasons string
		it, err := Scan(rows, &f.Devices, &f.First, &f.Latest, &f.Seen, &reasons)
		if err != nil {
			rows.Close()
			return nil, fmt.Errorf("comments: reports: %w", err)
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
		return nil, fmt.Errorf("comments: reports: %w", err)
	}
	for i := range out {
		nr, err := db.R.QueryContext(ctx, qFlagNotes, out[i].Seq)
		if err != nil {
			return nil, fmt.Errorf("comments: report notes: %w", err)
		}
		for nr.Next() {
			var n string
			if err := nr.Scan(&n); err != nil {
				nr.Close()
				return nil, fmt.Errorf("comments: report notes: %w", err)
			}
			out[i].Notes = append(out[i].Notes, n)
		}
		nr.Close()
		if err := nr.Err(); err != nil {
			return nil, fmt.Errorf("comments: report notes: %w", err)
		}
	}
	return out, nil
}

// Recent is one of the decisions that can still be undone: "accepted" or "rejected" (by this reviewer), or "kept".
type Recent struct {
	Item
	Decision string
	At       int64
}

// RecentDecisions are the accepts and rejects of this reviewer and the keeps of the last UndoWithin, newest first, at
// most 50.
func RecentDecisions(ctx context.Context, db *store.DB, now time.Time, reviewerID int64) ([]Recent, error) {
	since := now.Add(-UndoWithin).Unix()
	rows, err := db.R.QueryContext(ctx, qRecent, reviewerID, since, since)
	if err != nil {
		return nil, fmt.Errorf("comments: recent: %w", err)
	}
	defer rows.Close()
	out := []Recent{}
	for rows.Next() {
		var r Recent
		it, err := Scan(rows, &r.Decision, &r.At)
		if err != nil {
			return nil, fmt.Errorf("comments: recent: %w", err)
		}
		r.Item = it
		out = append(out, r)
	}
	return out, rows.Err()
}

// Decide applies one reviewer's decision to the comment of key, in one transaction (E51). The text is never changed:
//
//   - accept: pending to accepted, public on the next request.
//   - reject: pending to rejected, with a reason of RejectReasons.
//   - keep: an accepted comment's open reports are answered "kept" and it is shown again.
//   - take_down: accepted to taken_down; its open reports are answered so.
//   - undo: the latest accept, keep or reject within UndoWithin goes back (accepted or rejected to pending, kept
//     reports to open). A take-down cannot be undone.
//
// Then the comment is settled (package hiding): a comment no longer accepted keeps no open report, and the hidden
// mark follows the rule of three accounts.
//
// A refusal is a *DecisionError and changes nothing.
func Decide(ctx context.Context, db *store.DB, now time.Time, reviewerID int64, key, decision, reason string, seen int64) (it Item, err error) {
	at := now.Unix()
	since := now.Add(-UndoWithin).Unix()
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
			exec(`UPDATE comments SET state = 'accepted', reason = NULL, decided_at = ?, decided_by = ? WHERE seq = ?`, at, reviewerID, old.Seq)
			// One shown before review may have been reported (decision I-92): accepting it answers the reports the
			// reviewer was shown, as a keep does; later ones stay open.
			exec(`UPDATE comment_flags SET state = 'kept', decided_at = ? WHERE comment_seq = ? AND state = 'open' AND (? = 0 OR seq <= ?)`, at, old.Seq, seen, seen)
		case "reject":
			if !slices.Contains(RejectReasons, reason) {
				return &DecisionError{ErrCodeBadReason}
			}
			if old.State != "pending" {
				return &DecisionError{ErrCodeNotPending}
			}
			exec(`UPDATE comments SET state = 'rejected', reason = ?, decided_at = ?, decided_by = ? WHERE seq = ?`, reason, at, reviewerID, old.Seq)
		case "keep":
			if old.State != "accepted" || open == 0 {
				return &DecisionError{ErrCodeNotPending}
			}
			exec(`UPDATE comment_flags SET state = 'kept', decided_at = ? WHERE comment_seq = ? AND state = 'open' AND (? = 0 OR seq <= ?)`, at, old.Seq, seen, seen)
		case "take_down":
			if old.State != "accepted" {
				return &DecisionError{ErrCodeNotPending}
			}
			exec(`UPDATE comment_flags SET state = 'taken_down', decided_at = ? WHERE comment_seq = ? AND state = 'open'`, at, old.Seq)
			exec(`UPDATE comments SET state = 'taken_down', reason = NULL, hidden = 0, decided_at = ?, decided_by = ? WHERE seq = ?`, at, reviewerID, old.Seq)
		case "undo":
			switch old.State {
			case "accepted":
				var kept sql.NullInt64
				if e := tx.QueryRowContext(ctx, qLastKeep, old.Seq).Scan(&kept); e != nil {
					return e
				}
				switch {
				case kept.Valid && kept.Int64 >= since && (old.DecidedAt == nil || kept.Int64 >= *old.DecidedAt):
					exec(`UPDATE comment_flags SET state = 'open', decided_at = NULL WHERE comment_seq = ? AND state = 'kept' AND decided_at = ?`, old.Seq, kept.Int64)
				case old.DecidedAt != nil && *old.DecidedAt >= since:
					exec(`UPDATE comments SET state = 'pending', decided_at = NULL, decided_by = NULL WHERE seq = ?`, old.Seq)
				default:
					return &DecisionError{ErrCodeCannotUndo}
				}
			case "rejected":
				if old.DecidedAt == nil || *old.DecidedAt < since {
					return &DecisionError{ErrCodeCannotUndo}
				}
				exec(`UPDATE comments SET state = 'pending', reason = NULL, decided_at = NULL, decided_by = NULL WHERE seq = ?`, old.Seq)
			default:
				return &DecisionError{ErrCodeCannotUndo}
			}
		default:
			return &DecisionError{ErrCodeBadDecision}
		}
		if e != nil {
			return e
		}
		// Every decision ends with the comment settled: its open reports closed if it left the accepted state, its
		// hidden mark worked out by the rule shared with photos.
		if e = hiding.Comments.SettleTx(ctx, tx, now, old.Seq); e != nil {
			return e
		}
		it, e = ByKey(ctx, tx, key)
		return e
	})
	if err != nil {
		return Item{}, err
	}
	return it, nil
}
