package suggestions

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"time"

	"interestingrocks/internal/store"
)

// The owner's side of suggestions (api.md 13.4, E25): the list by status and the status change.

// Statuses are every status a suggestion can have; SetStatuses are the ones a reviewer may set.
var (
	Statuses    = []string{"new", "seen", "accepted", "declined", "done"}
	SetStatuses = []string{"seen", "accepted", "declined", "done"}
)

// Errors of the review side.
var (
	ErrNotFound  = errors.New("suggestions: no such suggestion")
	ErrBadStatus = errors.New("suggestions: not a status a reviewer may set")
)

// ReviewItem is one suggestion as the reviewer sees it: the E17 fields, its status and day, the author's handle
// ("" once the sender's account is gone) and, only when the sender ticked contactOk, their address.
type ReviewItem struct {
	Suggestion
	Status     string `json:"status"`
	CreatedDay string `json:"createdDay"`
	Author     string `json:"author"`
	Contact    string `json:"contact,omitempty"`
}

const reviewListSQL = `SELECT s.id, s.name, COALESCE(s.url, ''), s.covers, COALESCE(s.layer, ''), COALESCE(s.size, ''), s.format, s.licence,
	COALESCE(s.why, ''), s.i_run_it, s.contact_ok, s.status, s.created_at, s.user_id, CASE WHEN s.contact_ok = 1 THEN u.email END
	FROM suggestions s LEFT JOIN users u ON u.id = s.user_id
	WHERE s.status = ? ORDER BY s.seq LIMIT ? OFFSET ?`

func init() {
	store.RegisterQuery("suggestions.review_list", reviewListSQL)
}

// ValidStatus reports whether s is a status (for the list's filter).
func ValidStatus(s string) bool { return slices.Contains(Statuses, s) }

// ReviewList returns the suggestions with a status, oldest first, from offset, at most limit, and whether there
// are more. handle turns a user id into the author handle. A failed read is an error, never an empty list.
func ReviewList(ctx context.Context, r *sql.DB, handle func(userID int64) string, status string, offset, limit int) ([]ReviewItem, bool, error) {
	rows, err := r.QueryContext(ctx, reviewListSQL, status, limit+1, offset)
	if err != nil {
		return nil, false, fmt.Errorf("review suggestions: %w", err)
	}
	defer rows.Close()
	out := []ReviewItem{}
	for rows.Next() {
		var it ReviewItem
		var runs, contactOK int
		var created int64
		var uid sql.NullInt64
		var contact sql.NullString
		if err := rows.Scan(&it.ID, &it.Name, &it.URL, &it.Covers, &it.Layer, &it.Size, &it.Format, &it.Licence, &it.Why,
			&runs, &contactOK, &it.Status, &created, &uid, &contact); err != nil {
			return nil, false, fmt.Errorf("review suggestions: %w", err)
		}
		it.IRunIt, it.ContactOK, it.CreatedDay = runs == 1, contactOK == 1, day(created)
		if uid.Valid {
			it.Author = handle(uid.Int64)
			it.Contact = contact.String
		}
		out = append(out, it)
	}
	if err := rows.Err(); err != nil {
		return nil, false, fmt.Errorf("review suggestions: %w", err)
	}
	more := len(out) > limit
	if more {
		out = out[:limit]
	}
	return out, more, nil
}

// SetStatus sets a suggestion's status (seen, accepted, declined or done) and its updated time. Ids are unique per
// account only; should two accounts have used the same id, the earliest stored suggestion is the one changed.
func SetStatus(ctx context.Context, db *store.DB, now time.Time, id, status string) error {
	if !slices.Contains(SetStatuses, status) {
		return ErrBadStatus
	}
	return db.Tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE suggestions SET status = ?, updated_at = ? WHERE seq = (SELECT min(seq) FROM suggestions WHERE id = ?)`,
			status, now.Unix(), id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return nil
	})
}
