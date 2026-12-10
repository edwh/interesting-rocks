package photo

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"interestingrocks/internal/store"
)

// Reports of photos (photos.md 6.2 E34 and 9): anybody's device may report an accepted photo once; the reports wait
// for the reviewer on /review/flags; when HideAt devices have open reports on a photo it is hidden from everyone
// until the reviewer keeps it (shown again) or takes it down (its files deleted).

// MaxFlagNote is the most characters of the words that may go with a report.
const MaxFlagNote = 300

const qFlagTarget = `SELECT seq FROM photos WHERE key = ? AND state = 'accepted'`

func init() {
	store.RegisterQuery("photo.flag_target", qFlagTarget)
}

// Flag records a report of the accepted photo of key by a device, in one transaction, and hides the photo once
// HideAt devices have open reports on it. A device's second report of the same photo changes nothing (created is
// false), whatever state its first is in. ErrNotFound when no accepted photo has the key.
func Flag(ctx context.Context, db *store.DB, now time.Time, key, deviceID, reason string, note *string) (created bool, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		var seq int64
		if e := tx.QueryRowContext(ctx, qFlagTarget, key).Scan(&seq); errors.Is(e, sql.ErrNoRows) {
			return ErrNotFound
		} else if e != nil {
			return e
		}
		var n any
		if note != nil && *note != "" {
			n = *note
		}
		res, e := tx.ExecContext(ctx, `INSERT INTO photo_flags(photo_seq, device_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(photo_seq, device_id) DO NOTHING`, seq, deviceID, reason, n, now.Unix())
		if e != nil {
			return e
		}
		k, e := res.RowsAffected()
		if e != nil || k == 0 {
			return e
		}
		created = true
		_, e = tx.ExecContext(ctx, `UPDATE photos SET hidden = 1 WHERE seq = ? AND hidden = 0
			AND (SELECT count(*) FROM photo_flags WHERE photo_seq = ? AND state = 'open') >= ?`, seq, seq, HideAt)
		return e
	})
	if err != nil && !errors.Is(err, ErrNotFound) {
		err = fmt.Errorf("photo: flag: %w", err)
	}
	return created, err
}
