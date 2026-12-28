// Package visits holds the visits people chose to share by a link (docs/app/design/server.md section 18, decision I-72): who,
// where, when, their words and which of their photos. The page itself is package placepages, the photo is package photo.
package visits

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"interestingrocks/internal/store"
)

// Share is one shared visit.
type Share struct {
	Key     string // the random part of its address; Make chooses it
	UserID  int64
	PlaceID string
	Day     string // YYYY-MM-DD
	PhotoID string // the client id of the photo the person chose, "" for none
	Credit  string // the name shown, "" for none
	Words   string // the person's comment, "" for none
	Report  string // the client id of the visit's report, "" for none

	// What that report says, while it stands. ByKey reads them; Make does not use them.
	Condition string   // good, fair, poor, very_poor, cant_tell or ""
	Needs     []string // repair, clean, vegetation, safety, path, signage, other
}

// ErrNotFound: no visit is shared under this key, or its author's things are not shown to others.
var ErrNotFound = errors.New("visits: not found")

// KeyRE is what a key looks like.
var KeyRE = regexp.MustCompile(`^[A-Za-z0-9_-]{22}$`)

const (
	qSame = `SELECT key FROM visit_shares WHERE user_id = ? AND place_id = ? AND day = ? ORDER BY seq LIMIT 1`
	// the gate of everything else people send that others may see: an author neither muted nor the store reviewer
	qByKey = `SELECT v.key, v.user_id, v.place_id, v.day, COALESCE(v.photo_id, ''), v.credit, v.words, COALESCE(v.report_id, ''), COALESCE(r.condition, ''), COALESCE(r.needs, '')
		FROM visit_shares v JOIN users u ON u.id = v.user_id LEFT JOIN reports r ON r.user_id = v.user_id AND r.id = v.report_id AND r.status = 'active'
		WHERE v.key = ? AND u.muted_at IS NULL AND u.sandbox = 0`
)

const qAllOwn = `SELECT key, place_id, day, report_id, photo_id, credit, words, created_at FROM visit_shares WHERE user_id = ? ORDER BY seq`

func init() {
	store.RegisterQuery("visits.all_own", qAllOwn)
	store.RegisterQuery("visits.same", qSame)
	store.RegisterQuery("visits.by_key", qByKey)
}

// Make shares a visit and gives its key. A visit shared before (the same person, place and day) keeps its address, and what
// it shows becomes what is given now.
func Make(ctx context.Context, db *store.DB, now time.Time, s Share) (key string, err error) {
	photo := sql.NullString{String: s.PhotoID, Valid: s.PhotoID != ""}
	report := sql.NullString{String: s.Report, Valid: s.Report != ""}
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		switch e := tx.QueryRowContext(ctx, qSame, s.UserID, s.PlaceID, s.Day).Scan(&key); {
		case e == nil:
			_, e = tx.ExecContext(ctx, `UPDATE visit_shares SET report_id = ?, photo_id = ?, credit = ?, words = ? WHERE key = ?`, report, photo, s.Credit, s.Words, key)
			return e
		case !errors.Is(e, sql.ErrNoRows):
			return e
		}
		var b [16]byte
		rand.Read(b[:])
		key = base64.RawURLEncoding.EncodeToString(b[:])
		_, e := tx.ExecContext(ctx, `INSERT INTO visit_shares(key, user_id, place_id, day, report_id, photo_id, credit, words, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
			key, s.UserID, s.PlaceID, s.Day, report, photo, s.Credit, s.Words, now.Unix())
		return e
	})
	if err != nil {
		return "", fmt.Errorf("visits: make: %w", err)
	}
	return key, nil
}

// ByKey is the shared visit at an address.
func ByKey(ctx context.Context, db *store.DB, key string) (Share, error) {
	var s Share
	var needs string
	if !KeyRE.MatchString(key) {
		return s, ErrNotFound
	}
	err := db.R.QueryRowContext(ctx, qByKey, key).Scan(&s.Key, &s.UserID, &s.PlaceID, &s.Day, &s.PhotoID, &s.Credit, &s.Words, &s.Report, &s.Condition, &needs)
	if errors.Is(err, sql.ErrNoRows) {
		return Share{}, ErrNotFound
	}
	if err != nil {
		return Share{}, fmt.Errorf("visits: by key: %w", err)
	}
	if needs != "" {
		s.Needs = strings.Split(needs, ",")
	}
	return s, nil
}

// Own is a shared visit as the download of a person's data gives it.
type Own struct {
	URL        string  `json:"url"`
	PlaceID    string  `json:"placeId"`
	Day        string  `json:"day"`
	Report     *string `json:"report"` // the visit report's id, as in "reports"
	Photo      *string `json:"photo"`  // the photo's id, as in "photos"
	Credit     string  `json:"credit"`
	Words      string  `json:"words"`
	CreatedDay string  `json:"createdDay"`
}

// AllOwn is every visit a person shares, oldest first; site is the website's address, with no slash at its end.
func AllOwn(ctx context.Context, tx *sql.Tx, userID int64, site string) ([]Own, error) {
	rows, err := tx.QueryContext(ctx, qAllOwn, userID)
	if err != nil {
		return nil, fmt.Errorf("visits: all own: %w", err)
	}
	defer rows.Close()
	var out []Own
	for rows.Next() {
		var o Own
		var key string
		var created int64
		if err := rows.Scan(&key, &o.PlaceID, &o.Day, &o.Report, &o.Photo, &o.Credit, &o.Words, &created); err != nil {
			return nil, fmt.Errorf("visits: all own: %w", err)
		}
		o.URL, o.CreatedDay = site+"/visit/"+key, time.Unix(created, 0).UTC().Format("2006-01-02")
		out = append(out, o)
	}
	return out, rows.Err()
}

// Remove ends a share: its address leads nowhere from then on. ErrNotFound when there is none.
func Remove(ctx context.Context, db *store.DB, key string) error {
	return db.Tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `DELETE FROM visit_shares WHERE key = ?`, key)
		if err != nil {
			return fmt.Errorf("visits: remove: %w", err)
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return nil
	})
}
