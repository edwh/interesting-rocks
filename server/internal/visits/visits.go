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
	Comment string // the client id of the comment whose words are shown, "" for none
	Report  string // the client id of the visit's report, "" for none

	// The name and the words. Make takes them only for a visit shared by hand (visit-share make), and ByKey shows them only
	// while the photo and the report they came from stand; otherwise ByKey gives the
	// comment's, while the comment may be shown, and the name is the photo's when there is no comment. A comment written since
	// the visit was shared takes the place of one that is gone, so an edited visit shows what it says now.
	Credit string
	Words  string

	// What that report says, while it stands. ByKey reads them; Make does not use them.
	Condition string   // good, fair, poor, very_poor, cant_tell or ""
	Needs     []string // repair, clean, vegetation, safety, path, signage, other

	// Unmarked: the person has taken the place off their visited list since, under the id the share has. The page goes with
	// it, unless the place is still on the list under another of its ids (see Withdrawn).
	Unmarked bool
}

// ErrNotFound: no visit is shared under this key, or its author's things are not shown to others.
var ErrNotFound = errors.New("visits: not found")

// KeyRE is what a key looks like.
var KeyRE = regexp.MustCompile(`^[A-Za-z0-9_-]{22}$`)

const (
	qSame = `SELECT key FROM visit_shares WHERE user_id = ? AND place_id = ? AND day = ? ORDER BY seq LIMIT 1`
	// Whose visits are shown: anyone's who is not muted. The store reviewer's too, unlike what is shown on a place: they see
	// the page people get, and their next sign-in deletes it (auth.wipeAccountTx).
	// The words and the name kept by visit-share make are shown only while what they were copied from stands: the words while
	// the named report is active (visit-share make always names one), the name while the named photo is pending or accepted
	// (decision I-79).
	qByKey = `SELECT v.key, v.user_id, v.place_id, v.day, COALESCE(v.photo_id, ''),
			COALESCE(CASE WHEN v.credit <> '' AND EXISTS (SELECT 1 FROM photos p WHERE p.user_id = v.user_id AND p.id = v.photo_id AND p.state IN ('pending','accepted')) THEN v.credit END, c.credit, ''),
			COALESCE(CASE WHEN v.words <> '' AND (v.report_id IS NULL OR EXISTS (SELECT 1 FROM reports x WHERE x.user_id = v.user_id AND x.id = v.report_id AND x.status = 'active')) THEN v.words END, c.body, ''),
			COALESCE(v.report_id, ''), COALESCE(v.comment_id, ''), COALESCE(r.condition, ''), COALESCE(r.needs, ''),
			EXISTS (SELECT 1 FROM sync_items s WHERE s.user_id = v.user_id AND s.kind = 'visited' AND s.place_id = v.place_id AND s.present = 0)
		FROM visit_shares v JOIN users u ON u.id = v.user_id
		-- An edited visit has another report and another comment than the ones named when it was shared: the newest that stand.
		LEFT JOIN reports r ON r.seq = (SELECT x.seq FROM reports x WHERE x.user_id = v.user_id AND x.status = 'active' AND x.outcome = 'found'
			AND (x.id = v.report_id OR x.place_id = v.place_id AND x.day = v.day) ORDER BY (x.condition IS NOT NULL OR x.needs <> '') DESC, x.seq DESC LIMIT 1)
		LEFT JOIN comments c ON c.seq = (SELECT x.seq FROM comments x WHERE x.user_id = v.user_id AND x.state IN ('pending','accepted') AND x.hidden = 0
			AND (x.id = v.comment_id OR x.place_id = v.place_id AND x.day >= v.day) ORDER BY x.id = v.comment_id DESC, x.seq DESC LIMIT 1)
		WHERE v.key = ? AND u.muted_at IS NULL`
	qMarked = `SELECT EXISTS (SELECT 1 FROM sync_items WHERE user_id = ? AND kind = 'visited' AND place_id = ? AND present = 1)`
)

const qAllOwn = `SELECT key, place_id, day, report_id, photo_id, comment_id, credit, words, created_at FROM visit_shares WHERE user_id = ? ORDER BY seq`

func init() {
	store.RegisterQuery("visits.all_own", qAllOwn)
	store.RegisterQuery("visits.same", qSame)
	store.RegisterQuery("visits.by_key", qByKey)
	store.RegisterQuery("visits.marked", qMarked)
}

// MaxShares is how many visits one account may share at once; ErrTooMany refuses one more.
const MaxShares = 2000

var ErrTooMany = errors.New("visits: the account shares too many")

// Make shares a visit and gives its key. A visit shared before (the same person, place and day) keeps its address, and what
// it shows becomes what is given now.
func Make(ctx context.Context, db *store.DB, now time.Time, s Share) (key string, err error) {
	or := func(id string) sql.NullString { return sql.NullString{String: id, Valid: id != ""} }
	photo, report, comment := or(s.PhotoID), or(s.Report), or(s.Comment)
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		switch e := tx.QueryRowContext(ctx, qSame, s.UserID, s.PlaceID, s.Day).Scan(&key); {
		case e == nil:
			_, e = tx.ExecContext(ctx, `UPDATE visit_shares SET report_id = ?, photo_id = ?, comment_id = ?, credit = ?, words = ? WHERE key = ?`, report, photo, comment, s.Credit, s.Words, key)
			return e
		case !errors.Is(e, sql.ErrNoRows):
			return e
		}
		var n int
		if e := tx.QueryRowContext(ctx, `SELECT count(*) FROM visit_shares WHERE user_id = ?`, s.UserID).Scan(&n); e != nil {
			return e
		}
		if n >= MaxShares {
			return ErrTooMany
		}
		var b [16]byte
		rand.Read(b[:])
		key = base64.RawURLEncoding.EncodeToString(b[:])
		_, e := tx.ExecContext(ctx, `INSERT INTO visit_shares(key, user_id, place_id, day, report_id, photo_id, comment_id, credit, words, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
			key, s.UserID, s.PlaceID, s.Day, report, photo, comment, s.Credit, s.Words, now.Unix())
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
	err := db.R.QueryRowContext(ctx, qByKey, key).Scan(&s.Key, &s.UserID, &s.PlaceID, &s.Day, &s.PhotoID, &s.Credit, &s.Words, &s.Report, &s.Comment, &s.Condition, &needs, &s.Unmarked)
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

// Withdrawn says whether a person has taken a place off their visited list under any of ids (the place's id now and the ids
// it had before) and has it on the list under none of them. A phone with older data marks and unmarks under an old id, and
// move-places moves a share but not the marks, so the share's own id is not enough (decision I-79). No mark at all is not
// a withdrawal: a visit can be shared before its mark arrives.
func Withdrawn(ctx context.Context, db *store.DB, userID int64, ids []string) (bool, error) {
	if len(ids) == 0 {
		return false, nil
	}
	marks := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	args := []any{userID}
	for _, id := range ids {
		args = append(args, id)
	}
	args = append(args, args...)
	var off, on bool
	err := db.R.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM sync_items WHERE user_id = ? AND kind = 'visited' AND present = 0 AND place_id IN (`+marks+`)),
		EXISTS (SELECT 1 FROM sync_items WHERE user_id = ? AND kind = 'visited' AND present = 1 AND place_id IN (`+marks+`))`, args...).Scan(&off, &on)
	if err != nil {
		return false, fmt.Errorf("visits: withdrawn: %w", err)
	}
	return off && !on, nil
}

// Marked says whether a place is on a person's visited list.
func Marked(ctx context.Context, db *store.DB, userID int64, placeID string) (bool, error) {
	var on bool
	if err := db.R.QueryRowContext(ctx, qMarked, userID, placeID).Scan(&on); err != nil {
		return false, fmt.Errorf("visits: marked: %w", err)
	}
	return on, nil
}

// Own is a shared visit as the download of a person's data gives it.
type Own struct {
	URL        string  `json:"url"`
	PlaceID    string  `json:"placeId"`
	Day        string  `json:"day"`
	Report     *string `json:"report"`  // the visit report's id, as in "reports"
	Photo      *string `json:"photo"`   // the photo's id, as in "photos"
	Comment    *string `json:"comment"` // the comment's id, as in "comments"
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
		if err := rows.Scan(&key, &o.PlaceID, &o.Day, &o.Report, &o.Photo, &o.Comment, &o.Credit, &o.Words, &created); err != nil {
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
