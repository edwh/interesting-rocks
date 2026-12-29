// Package hiding is the one rule that hides a reported photo or comment from everyone until the owner decides
// (photos.md 9.2, comments.md 4.2 E49; it replaces "three devices" of decision I-50, 11 December 2026).
//
// An accepted item is hidden while both hold:
//
//   - open reports of it exist from devices signed in to at least AtAccounts different accounts, counting only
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
	"errors"
	"fmt"
	"time"

	"interestingrocks/internal/store"
)

// AtAccounts is how many different accounts' open reports hide an item.
const AtAccounts = 3

// How many open reports of one item are kept, and how many of them from devices signed in to no account.
const (
	MostOpen     = 200
	MostUnsigned = 20
)

// Kind names the tables of one kind of reported item.
type Kind struct {
	name, items, flags, fk string
}

var (
	Photos   = Kind{"photos", "photos", "photo_flags", "photo_seq"}
	Comments = Kind{"comments", "comments", "comment_flags", "comment_seq"}
)

// Kinds are every kind of reported item.
var Kinds = []Kind{Photos, Comments}

// Rule is the SQL expression, 1 or 0, of whether the row of the kind's table (referred to by the table's own name)
// is to be hidden.
func (k Kind) Rule() string {
	return `(` + k.items + `.state = 'accepted'
		AND NOT EXISTS (SELECT 1 FROM ` + k.flags + ` kf WHERE kf.` + k.fk + ` = ` + k.items + `.seq AND kf.state = 'kept')
		AND (SELECT count(DISTINCT d.user_id) FROM ` + k.flags + ` f JOIN devices d ON d.id = f.device_id JOIN users u ON u.id = d.user_id
			WHERE f.` + k.fk + ` = ` + k.items + `.seq AND f.state = 'open' AND u.muted_at IS NULL AND u.sandbox = 0) >= ` + fmt.Sprint(AtAccounts) + `)`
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

// ErrNotFound is a report of a key that is no accepted item of the kind.
var ErrNotFound = errors.New("hiding: no accepted item has this key")

// Report records a report of the accepted item of key by a device, in one transaction, and works the item's mark
// out again (photos E34, comments E49). A device's second report of the same item changes nothing (created is
// false), whatever state its first is in. ErrNotFound when no accepted item of the kind has the key.
func (k Kind) Report(ctx context.Context, db *store.DB, now time.Time, key, deviceID, reason string, note *string) (created bool, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		var seq int64
		if e := tx.QueryRowContext(ctx, `SELECT seq FROM `+k.items+` WHERE key = ? AND state = 'accepted'`, key).Scan(&seq); errors.Is(e, sql.ErrNoRows) {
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
// closed if it is no longer accepted (CloseOrphans), and its mark is worked out again.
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

// Daily is the prune's part for the kind, in one transaction: every open report of an item no longer accepted is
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

// CloseOrphans closes, with the time, every open report of an item of the kind that is not accepted (finding S6 of
// the review of 10 December 2026): no report stays open on an item that has left the accepted state, so the 180-day
// rule deletes it. The state written is taken_down, the closed state of the schema. seq 0 means every item.
func (k Kind) CloseOrphans(ctx context.Context, tx Execer, now int64, seq int64) (int64, error) {
	q := `UPDATE ` + k.flags + ` SET state = 'taken_down', decided_at = ? WHERE state = 'open' AND ` + k.fk +
		` IN (SELECT seq FROM ` + k.items + ` WHERE state <> 'accepted'`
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
