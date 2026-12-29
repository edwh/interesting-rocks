// Package hiding is the one rule that hides a reported photo or comment from everyone until the owner decides
// (photos.md 9.2, comments.md 4.2 E49; it replaces "three devices" of decision I-50, 11 December 2026).
//
// Since decision I-92 (post-review) an item is shown in one of two ways: accepted by the owner, or still waiting but
// sent under an agreement that says it is shown at once and checked afterwards (Live). A shown item is hidden while
// both hold:
//
//   - open reports of it exist from devices signed in to at least AtAccounts different accounts (an accepted item) or
//     AtAccountsUnchecked (one nobody has checked yet), counting only
//     accounts that are neither muted nor the store reviewer's (users.sandbox), the account being the one the
//     reporting device is signed in to when the count is taken; and
//   - the owner has not already kept it: an item with a report in state kept is not hidden again by later reports
//     (they still reach the owner).
//
// Reports, signed in or not, are stored, listed for the owner and counted by the review notice, up to MostOpen of one
// item (MostUnsigned from phones with no account); past that a report is answered as any other and not kept, since it
// could tell the owner nothing new (I-81). Only the hidden mark goes by this rule. The mark is worked out again at every event that can change it (a new report, a
// keep and its undo, an account's deletion, a mute or unmute) and once a day by the prune, so that anything missed
// puts itself right.
package hiding

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"interestingrocks/internal/store"
)

// AtAccounts is how many different accounts' open reports hide an accepted item; AtAccountsUnchecked one that is shown
// before the owner has looked at it (decision I-92): the first report from a signed-in account hides it until he does.
const (
	AtAccounts          = 3
	AtAccountsUnchecked = 1
)

// Everything is reviewed after it is shown (decision I-92; Edward, 29 December 2026: "definitely not check before
// show. everything is post review. we may put ai in the loop later"). The one exception is a promise: an item sent
// under the old words ("checked before it's shown", agreement version 1) is shown only once accepted. PostReviewFrom
// is, for each kind, the first version without that promise; KeepOldPromise (SHOW_OLD_UNCHECKED switches it off)
// says whether the promise is still kept. This and Live are the one place that decides who sees an item, from the
// version stored on the row.
const (
	PhotoPostReviewFrom   = 2
	CommentPostReviewFrom = 2
)

var keepOldPromise = true

// KeepOldPromise says whether items sent under the old words wait until accepted.
func KeepOldPromise() bool { return keepOldPromise }

// SetKeepOldPromise sets it, from SHOW_OLD_UNCHECKED when the server starts, and returns what puts it back (tests).
func SetKeepOldPromise(on bool) (restore func()) {
	old := keepOldPromise
	keepOldPromise = on
	return func() { keepOldPromise = old }
}

// How many open reports of one item are kept, and how many of them from devices signed in to no account.
const (
	MostOpen     = 200
	MostUnsigned = 20
)

// Kind names the tables of one kind of reported item.
type Kind struct {
	name, items, flags, fk string
	postReviewFrom         int64
}

var (
	Photos   = Kind{"photos", "photos", "photo_flags", "photo_seq", PhotoPostReviewFrom}
	Comments = Kind{"comments", "comments", "comment_flags", "comment_seq", CommentPostReviewFrom}
)

// from is the oldest agreement version whose waiting items are shown: all of them once the promise is switched off.
func (k Kind) from() int64 {
	if keepOldPromise {
		return k.postReviewFrom
	}
	return 0
}

// ShownUnchecked says whether a waiting item sent under agreement is shown before the owner checks it. The Go twin of
// Live.
func (k Kind) ShownUnchecked(agreement int64) bool { return agreement >= k.from() }

// Live is the SQL expression of whether the row of alias is shown, hidden mark, account and mute apart: accepted, or
// waiting and not under the old promise (ShownUnchecked). It is built when called, so that the setting holds.
func (k Kind) Live(alias string) string {
	return `(` + alias + `.state = 'accepted' OR ` + alias + `.state = 'pending' AND ` + alias + `.agreement >= ` + fmt.Sprint(k.from()) + `)`
}

// Arrived is what happens when an item arrives, in the transaction that stores it: the one place where an automatic
// check would go (decision I-92). Today nothing is checked, so the item is shown at once by Live. A check that finds
// something wrong would hide the item until the owner decides, for instance by storing a report of its own that this
// package's rule counts like a signed-in person's.
func (k Kind) Arrived(ctx context.Context, tx Execer, seq int64) error { return nil }

// Kinds are every kind of reported item.
var Kinds = []Kind{Photos, Comments}

// Rule is the SQL expression, 1 or 0, of whether the row of the kind's table (referred to by the table's own name)
// is to be hidden.
func (k Kind) Rule() string {
	return `(` + k.Live(k.items) + `
		AND NOT EXISTS (SELECT 1 FROM ` + k.flags + ` kf WHERE kf.` + k.fk + ` = ` + k.items + `.seq AND kf.state = 'kept')
		AND (SELECT count(DISTINCT d.user_id) FROM ` + k.flags + ` f JOIN devices d ON d.id = f.device_id JOIN users u ON u.id = d.user_id
			WHERE f.` + k.fk + ` = ` + k.items + `.seq AND f.state = 'open' AND u.muted_at IS NULL AND u.sandbox = 0) >=
			CASE WHEN ` + k.items + `.state = 'accepted' THEN ` + fmt.Sprint(AtAccounts) + ` ELSE ` + fmt.Sprint(AtAccountsUnchecked) + ` END)`
}

// Execer is a *sql.Tx (or a *sql.DB).
type Execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// Item works out the hidden mark of one item again.
func (k Kind) Item(ctx context.Context, tx Execer, seq int64) error {
	if _, err := tx.ExecContext(ctx, `UPDATE `+k.items+` SET hidden = `+k.Rule()+` WHERE seq = ? AND hidden <> `+k.Rule(), seq); err != nil {
		return fmt.Errorf("hiding: %s: %w", k.name, err)
	}
	return nil
}

// All works out the hidden mark again of every item of the kind that is hidden or has open reports, and says how
// many marks changed.
func (k Kind) All(ctx context.Context, tx Execer) (int64, error) {
	res, err := tx.ExecContext(ctx, `UPDATE `+k.items+` SET hidden = `+k.Rule()+`
		WHERE (hidden = 1 OR seq IN (SELECT `+k.fk+` FROM `+k.flags+` WHERE state = 'open')) AND hidden <> `+k.Rule())
	if err != nil {
		return 0, fmt.Errorf("hiding: %s: %w", k.name, err)
	}
	return res.RowsAffected()
}

// Everything runs All for every kind.
func Everything(ctx context.Context, tx Execer) (changed int64, err error) {
	for _, k := range Kinds {
		n, err := k.All(ctx, tx)
		if err != nil {
			return changed, err
		}
		changed += n
	}
	return changed, nil
}

// ErrNotFound is a report of a key that is no shown item of the kind.
var ErrNotFound = errors.New("hiding: no shown item has this key")

// Report records a report of the shown item of key (Live: accepted, or shown before review) by a device, in one
// transaction, and works the item's mark out again (photos E34, comments E49). A device's second report of the same
// item changes nothing (created is false), whatever state its first is in. ErrNotFound when no shown item of the kind
// has the key.
func (k Kind) Report(ctx context.Context, db *store.DB, now time.Time, key, deviceID, reason string, note *string) (created bool, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		var seq int64
		if e := tx.QueryRowContext(ctx, `SELECT seq FROM `+k.items+` WHERE key = ? AND `+k.Live(k.items), key).Scan(&seq); errors.Is(e, sql.ErrNoRows) {
			return ErrNotFound
		} else if e != nil {
			return e
		}
		var signedIn bool
		if e := tx.QueryRowContext(ctx, `SELECT user_id IS NOT NULL FROM devices WHERE id = ?`, deviceID).Scan(&signedIn); e != nil {
			return e
		}
		var open, unsigned int
		if e := tx.QueryRowContext(ctx, `SELECT count(*), COALESCE(sum(d.user_id IS NULL), 0) FROM `+k.flags+` f JOIN devices d ON d.id = f.device_id
			WHERE f.`+k.fk+` = ? AND f.state = 'open'`, seq).Scan(&open, &unsigned); e != nil {
			return e
		}
		if open >= MostOpen || !signedIn && unsigned >= MostUnsigned {
			return nil
		}
		var n any
		if note != nil && *note != "" {
			n = *note
		}
		res, e := tx.ExecContext(ctx, `INSERT INTO `+k.flags+`(`+k.fk+`, device_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(`+k.fk+`, device_id) DO NOTHING`, seq, deviceID, reason, n, now.Unix())
		if e != nil {
			return e
		}
		if c, e := res.RowsAffected(); e != nil || c == 0 {
			return e
		}
		created = true
		if !signedIn {
			return nil // it can never count towards hiding
		}
		return k.Item(ctx, tx, seq)
	})
	if err != nil && !errors.Is(err, ErrNotFound) {
		err = fmt.Errorf("hiding: report of %s: %w", k.name, err)
	}
	return created, err
}

// Settle is what follows any change of one item's state or reports, in one transaction: its open reports are
// closed if it is no longer shown (CloseOrphans), and its mark is worked out again.
func (k Kind) Settle(ctx context.Context, db *store.DB, now time.Time, seq int64) error {
	return db.Tx(ctx, func(tx *sql.Tx) error { return k.SettleTx(ctx, tx, now, seq) })
}

// SettleTx is Settle inside the caller's transaction.
func (k Kind) SettleTx(ctx context.Context, tx Execer, now time.Time, seq int64) error {
	if _, err := k.CloseOrphans(ctx, tx, now.Unix(), seq); err != nil {
		return err
	}
	return k.Item(ctx, tx, seq)
}

// Daily is the prune's part for the kind, in one transaction: every open report of an item no longer shown is
// closed, and the mark of every hidden or reported item is worked out again.
func (k Kind) Daily(ctx context.Context, db *store.DB, now time.Time) (closed, changed int64, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		var e error
		if closed, e = k.CloseOrphans(ctx, tx, now.Unix(), 0); e != nil {
			return e
		}
		changed, e = k.All(ctx, tx)
		return e
	})
	return closed, changed, err
}

// CloseOrphans closes, with the time, every open report of an item of the kind that is not shown (finding S6 of
// the review of 10 December 2026; Live since decision I-92): no report stays open on an item that is no longer shown, so the 180-day
// rule deletes it. The state written is taken_down, the closed state of the schema. seq 0 means every item.
func (k Kind) CloseOrphans(ctx context.Context, tx Execer, now int64, seq int64) (int64, error) {
	q := `UPDATE ` + k.flags + ` SET state = 'taken_down', decided_at = ? WHERE state = 'open' AND ` + k.fk +
		` IN (SELECT seq FROM ` + k.items + ` WHERE NOT ` + k.Live(k.items)
	args := []any{now}
	if seq != 0 {
		q += ` AND seq = ?`
		args = append(args, seq)
	}
	res, err := tx.ExecContext(ctx, q+`)`, args...)
	if err != nil {
		return 0, fmt.Errorf("hiding: close reports of %s: %w", k.name, err)
	}
	return res.RowsAffected()
}

// Open is what the open reports of one item say: how many, the newest one's number (the "seen" of a decision that
// answers them), and the reasons given, each once, in the order first given.
type Open struct {
	Count   int
	Seen    int64
	Reasons []string
}

// Querier is a *sql.DB or a *sql.Tx.
type Querier interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

func (k Kind) openSQL() string {
	return `SELECT ` + k.fk + `, count(*), max(seq), group_concat(reason, ' ') FROM ` + k.flags + `
		WHERE state = 'open' AND ` + k.fk + ` IN (SELECT value FROM json_each(?)) GROUP BY ` + k.fk
}

func init() {
	for _, k := range Kinds {
		store.RegisterQuery("hiding.open_"+k.name, k.openSQL())
	}
}

// OpenOf reads the open reports of the items numbered seqs (one page of a review list: the caller bounds it), by number;
// an item with none is absent. The review pages show them on an item shown before review (decision I-92).
func (k Kind) OpenOf(ctx context.Context, q Querier, seqs []int64) (map[int64]Open, error) {
	out := map[int64]Open{}
	if len(seqs) == 0 {
		return out, nil
	}
	b, _ := json.Marshal(seqs)
	rows, err := q.QueryContext(ctx, k.openSQL(), string(b))
	if err != nil {
		return nil, fmt.Errorf("hiding: open reports of %s: %w", k.name, err)
	}
	defer rows.Close()
	for rows.Next() {
		var seq int64
		var o Open
		var reasons string
		if err := rows.Scan(&seq, &o.Count, &o.Seen, &reasons); err != nil {
			return nil, fmt.Errorf("hiding: open reports of %s: %w", k.name, err)
		}
		for _, r := range strings.Fields(reasons) {
			if !slices.Contains(o.Reasons, r) {
				o.Reasons = append(o.Reasons, r)
			}
		}
		out[seq] = o
	}
	return out, rows.Err()
}
