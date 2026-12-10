package suggestions

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strconv"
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
	ErrAmbiguous = errors.New("suggestions: the id is used by more than one account and no item was named")
)

// ReviewItem is one suggestion as the reviewer sees it: the E17 fields, its status and day, the author's handle
// ("" once the sender's account is gone) and, only when the sender ticked contactOk, their address.
type ReviewItem struct {
	Suggestion
	// Item names the stored suggestion (its server number, as text): ids are chosen by the phone and unique per
	// account only, so the status change names the item to change the suggestion the reviewer was shown.
	Item       string `json:"item"`
	Status     string `json:"status"`
	CreatedDay string `json:"createdDay"`
	Author     string `json:"author"`
	Contact    string `json:"contact,omitempty"`
}

const reviewListSQL = `SELECT s.seq, s.id, s.name, COALESCE(s.url, ''), s.covers, COALESCE(s.layer, ''), COALESCE(s.size, ''), s.format, s.licence,
	COALESCE(s.why, ''), s.i_run_it, s.contact_ok, s.status, s.created_at, s.user_id, CASE WHEN s.contact_ok = 1 THEN u.email END
	FROM suggestions s LEFT JOIN users u ON u.id = s.user_id
	WHERE s.status = ? AND s.seq > ? AND ` + listed + ` ORDER BY s.seq LIMIT ?`

// listed is the reviewer's rule for whose suggestions are shown: not the store-reviewer account's (a deleted
// sender's still show). ReviewList and CountWaiting both use it.
const listed = `(u.id IS NULL OR u.sandbox = 0)`

// countWaitingSQL counts the suggestions that await the reviewer (status new, as the list shows them), and those of
// them whose server number is above ?.
const countWaitingSQL = `SELECT count(*), COALESCE(sum(s.seq > ?), 0) FROM suggestions s LEFT JOIN users u ON u.id = s.user_id
	WHERE s.status = 'new' AND ` + listed

func init() {
	store.RegisterQuery("suggestions.review_list", reviewListSQL)
	store.RegisterQuery("suggestions.count_waiting", countWaitingSQL)
}

// CountWaiting counts the suggestions that await the reviewer (status new, by the list's own rule), and how many of
// them have a server number above afterSeq: the ones that came in since then. q is a *sql.DB or a *sql.Tx.
func CountWaiting(ctx context.Context, q interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}, afterSeq int64) (all, newer int, err error) {
	if err := q.QueryRowContext(ctx, countWaitingSQL, afterSeq).Scan(&all, &newer); err != nil {
		return 0, 0, fmt.Errorf("count waiting suggestions: %w", err)
	}
	return all, newer, nil
}

// ParseItem reads an item (or a list cursor) as the list gave it: the decimal server number of a suggestion.
func ParseItem(s string) (int64, bool) {
	n, err := strconv.ParseInt(s, 10, 64)
	return n, err == nil && n > 0 && strconv.FormatInt(n, 10) == s
}

// ValidStatus reports whether s is a status (for the list's filter).
func ValidStatus(s string) bool { return slices.Contains(Statuses, s) }

// ReviewList returns the suggestions with a status, oldest first, after the one whose item is after (0 for the
// start), at most limit, and whether there are more. The next page starts after the last item shown, so statuses
// set meanwhile do not make it skip any (an offset did: review round 2, SL-06). handle turns a user id into the
// author handle. The store-reviewer account's suggestions are left out, as its reports are (server.md S-35); a
// deleted sender's still show. A failed read is an error, never an empty list.
func ReviewList(ctx context.Context, r *sql.DB, handle func(userID int64) string, status string, after int64, limit int) ([]ReviewItem, bool, error) {
	rows, err := r.QueryContext(ctx, reviewListSQL, status, after, limit+1)
	if err != nil {
		return nil, false, fmt.Errorf("review suggestions: %w", err)
	}
	defer rows.Close()
	out := []ReviewItem{}
	for rows.Next() {
		var it ReviewItem
		var runs, contactOK int
		var created, seq int64
		var uid sql.NullInt64
		var contact sql.NullString
		if err := rows.Scan(&seq, &it.ID, &it.Name, &it.URL, &it.Covers, &it.Layer, &it.Size, &it.Format, &it.Licence, &it.Why,
			&runs, &contactOK, &it.Status, &created, &uid, &contact); err != nil {
			return nil, false, fmt.Errorf("review suggestions: %w", err)
		}
		it.Item = strconv.FormatInt(seq, 10)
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
// account only, so item (the list's "item") names the stored suggestion; with item "" the id must name one
// suggestion only, else ErrAmbiguous and nothing changes (review round 2, SL-02: never the other account's).
func SetStatus(ctx context.Context, db *store.DB, now time.Time, id, item, status string) error {
	if !slices.Contains(SetStatuses, status) {
		return ErrBadStatus
	}
	seq := int64(0)
	if item != "" {
		n, ok := ParseItem(item)
		if !ok {
			return ErrNotFound
		}
		seq = n
	}
	return db.Tx(ctx, func(tx *sql.Tx) error {
		var n int
		var target int64
		if err := tx.QueryRowContext(ctx, `SELECT count(*), COALESCE(min(seq), 0) FROM suggestions WHERE id = ? AND (? = 0 OR seq = ?)`, id, seq, seq).
			Scan(&n, &target); err != nil {
			return err
		}
		switch {
		case n == 0:
			return ErrNotFound
		case n > 1:
			return ErrAmbiguous
		}
		_, err := tx.ExecContext(ctx, `UPDATE suggestions SET status = ?, updated_at = ? WHERE seq = ?`, status, now.Unix(), target)
		return err
	})
}
