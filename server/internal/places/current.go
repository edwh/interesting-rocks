package places

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"time"

	"interestingrocks/internal/hiding"
	"interestingrocks/internal/store"
)

// Publishing the places people add (new-places.md 5.1, decision I-92). The server never marks a place as published
// until the data that holds it has gone live: places-current (Current) prints every app-added place that should be on
// the map now, marking nothing, and the weekly run replaces its whole list with it; once the new data has been
// published and read back, places-published (Published) records which places it holds. A failed or undone data run
// therefore loses nothing: the next one prints the same places again.

// PostReviewFrom is the first version of the place agreement under which a new place goes on the map before the owner
// has looked at it, and is checked afterwards (decision I-92). Under older versions the phone said every place is
// checked first, and that promise is kept while hiding.KeepOldPromise.
const PostReviewFrom = 3

// UnreviewedMax is how many of one account's places may go on the map unreviewed and not yet published: past it, those
// not yet published wait for the owner (decision I-92), so that one account cannot fill the map before he looks.
// Accepted places always go, and so do places already published.
const UnreviewedMax = 20

// PublishedMax bounds the list places-published reads.
const PublishedMax = 100000

// postReviewFrom is the oldest version whose waiting places go out: all of them once the promise is switched off.
func postReviewFrom() int64 {
	if hiding.KeepOldPromise() {
		return PostReviewFrom
	}
	return 0
}

// Goes is the SQL of whether proposal p (joined to its sender u, if any) belongs on the map, the rule of UnreviewedMax
// apart: accepted; or waiting, sent under post-review, with a layer chosen (one sent as "not sure" waits for the owner to
// choose), from an account neither muted nor the store reviewer's; or waiting, already published and released by its
// sender (it stays on the map, as an accepted one does). GoesUnchecked is its Go twin for a waiting one.
func Goes() string {
	return `(p.state = 'accepted' OR p.state = 'pending' AND (p.agreement >= ` + fmt.Sprint(postReviewFrom()) +
		` AND p.layer IS NOT NULL AND u.id IS NOT NULL AND u.muted_at IS NULL AND u.sandbox = 0 OR p.user_id IS NULL AND p.exported_in IS NOT NULL AND p.removed_in IS NULL))`
}

// GoesUnchecked says whether a waiting proposal goes on the map before review (the account's standing apart).
func (it Item) GoesUnchecked() bool {
	return it.State == "pending" && it.Agreement >= postReviewFrom() && it.Layer != nil
}

// Live is whether a proposal is on the map now: published by places-published and not removed since.
func (it Item) Live() bool { return it.ExportedIn != nil && it.RemovedIn == nil }

func qCandidates() string {
	return `SELECT ` + cols + ` FROM proposals p LEFT JOIN users u ON u.id = p.user_id WHERE ` + Goes() + ` ORDER BY p.id`
}

const (
	qHeldCount = `SELECT count(*) FROM proposals p WHERE p.user_id = ? AND p.state = 'pending' AND p.exported_in IS NULL
		AND p.layer IS NOT NULL AND p.agreement >= ?`
	qAllIDs = `SELECT seq, id, exported_in, removed_in FROM proposals`
)

func init() {
	store.RegisterQuery("place.candidates", qCandidates())
	store.RegisterQuery("place.held_count", qHeldCount)
	store.RegisterQuery("place.all_ids", qAllIDs)
}

// CurrentPlace is one place of places-current: the public id, the layer, name and position (the owner's when he
// accepted it, else the ones sent), the description when there is one (the owner's, or the note as sent under rules
// that publish it), and the day it was accepted, or arrived if not reviewed. Nothing of its sender.
type CurrentPlace struct {
	ID    string     `json:"id"`
	Layer string     `json:"layer"`
	Name  string     `json:"name"`
	LL    [2]float64 `json:"ll"`
	About string     `json:"about,omitempty"`
	Added string     `json:"added"`
}

func (it Item) current() CurrentPlace {
	name, layer := it.Shown()
	p := CurrentPlace{ID: it.PlaceID(), Layer: layer, Name: name, LL: it.At()}
	switch {
	case it.State == "accepted":
		if it.About != nil {
			p.About = *it.About
		}
		if it.DecidedAt != nil {
			p.Added = DayOf(*it.DecidedAt)
		}
	default:
		if it.Note != nil && it.Agreement >= NotePublicFrom {
			p.About = *it.Note
		}
		p.Added = DayOf(it.CreatedAt)
	}
	return p
}

// HeldBack lists, of items that go on the map, the unreviewed ones not yet published of accounts with more than
// UnreviewedMax such places, by number: they wait for the owner (decision I-92).
func HeldBack(items []Item) map[int64]bool {
	count := map[int64]int{}
	for _, it := range items {
		if it.State == "pending" && it.ExportedIn == nil && it.UserID != nil {
			count[*it.UserID]++
		}
	}
	held := map[int64]bool{}
	for _, it := range items {
		if it.State == "pending" && it.ExportedIn == nil && it.UserID != nil && count[*it.UserID] > UnreviewedMax {
			held[it.Seq] = true
		}
	}
	return held
}

// Held is, of every place that would go on the map, the unreviewed ones the rule of UnreviewedMax holds back, by number,
// and how many it holds back of each account (the review pages say so).
func Held(ctx context.Context, q Querier) (held map[int64]bool, perAccount map[int64]int, err error) {
	items, err := ScanAll(q.QueryContext(ctx, qCandidates()))
	if err != nil {
		return nil, nil, fmt.Errorf("places: held: %w", err)
	}
	held = HeldBack(items)
	perAccount = map[int64]int{}
	for _, it := range items {
		if held[it.Seq] {
			perAccount[*it.UserID]++
		}
	}
	return held, perAccount, nil
}

// Current is every app-added place that should be on the map now, published before or not, sorted by id
// (places-current). It reads and marks nothing else.
func Current(ctx context.Context, q Querier) ([]CurrentPlace, error) {
	items, err := ScanAll(q.QueryContext(ctx, qCandidates()))
	if err != nil {
		return nil, fmt.Errorf("places: current: %w", err)
	}
	held := HeldBack(items)
	out := []CurrentPlace{}
	for _, it := range items {
		if !held[it.Seq] {
			out = append(out, it.current())
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

// AccountHeld says whether an account has more than UnreviewedMax unreviewed places that go on the map and are not
// yet published, so that those wait (what the sender is told, and the review page).
func AccountHeld(ctx context.Context, q interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}, userID int64) (bool, error) {
	var n int
	if err := q.QueryRowContext(ctx, qHeldCount, userID, postReviewFrom()).Scan(&n); err != nil {
		return false, fmt.Errorf("places: held: %w", err)
	}
	return n > UnreviewedMax, nil
}

// publicIDRE is the public id of an app-added place: "ir-" and the proposal's UUIDv7.
var publicIDRE = regexp.MustCompile(`^ir-[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

// ErrEmptyList is a places-published list with no place while some are published: refused unless none says so.
var ErrEmptyList = errors.New("the list is empty but places are published: pass --none if the data really holds no place added through the app")

// PublishedResult says what places-published changed.
type PublishedResult struct{ Published, Removed, Back int }

// Published records, in one transaction, that the data now live holds exactly the app-added places ids
// (places-published): exported_in is set where it is missing, removed_in where a place published before is absent, and
// cleared where a removed place is back. An id that is not an app-added place this server knows refuses the whole
// list and changes nothing. The same list twice changes nothing the second time.
func Published(ctx context.Context, db *store.DB, now time.Time, ids []string, none bool) (res PublishedResult, err error) {
	if len(ids) > PublishedMax {
		return res, fmt.Errorf("the list has %d ids, more than %d", len(ids), PublishedMax)
	}
	want := map[string]bool{}
	for i, id := range ids {
		if !publicIDRE.MatchString(id) {
			return res, fmt.Errorf("item %d, %q, is not the id of a place added through the app (ir- and a UUIDv7)", i, id)
		}
		want[id] = true
	}
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		rows, e := tx.QueryContext(ctx, qAllIDs)
		if e != nil {
			return e
		}
		type row struct {
			seq               int64
			exported, removed bool
		}
		known := map[string]row{}
		live := 0
		for rows.Next() {
			var r row
			var id string
			var ex, rm sql.NullInt64
			if e := rows.Scan(&r.seq, &id, &ex, &rm); e != nil {
				rows.Close()
				return e
			}
			r.exported, r.removed = ex.Valid, rm.Valid
			if r.exported && !r.removed {
				live++
			}
			known[PlaceIDOf(id)] = r
		}
		rows.Close()
		if e := rows.Err(); e != nil {
			return e
		}
		for _, id := range ids {
			if _, ok := known[id]; !ok {
				return fmt.Errorf("%s is not a place added through the app on this server: nothing was changed", id)
			}
		}
		if len(want) == 0 && live > 0 && !none {
			return ErrEmptyList
		}
		var change []func(batch int64) error
		for id, r := range known {
			switch {
			case want[id] && !r.exported:
				res.Published++
				change = append(change, func(b int64) error {
					_, e := tx.ExecContext(ctx, `UPDATE proposals SET exported_in = ?, removed_in = NULL WHERE seq = ?`, b, r.seq)
					return e
				})
			case want[id] && r.removed:
				res.Back++
				change = append(change, func(int64) error {
					_, e := tx.ExecContext(ctx, `UPDATE proposals SET removed_in = NULL WHERE seq = ?`, r.seq)
					return e
				})
			case !want[id] && r.exported && !r.removed:
				res.Removed++
				change = append(change, func(b int64) error {
					_, e := tx.ExecContext(ctx, `UPDATE proposals SET removed_in = ? WHERE seq = ?`, b, r.seq)
					return e
				})
			}
		}
		if len(change) == 0 {
			return nil
		}
		r, e := tx.ExecContext(ctx, `INSERT INTO export_batches(created_at, changes, file) VALUES (?, ?, 'places-published')`, now.Unix(), len(change))
		if e != nil {
			return e
		}
		batch, _ := r.LastInsertId()
		for _, c := range change {
			if e := c(batch); e != nil {
				return e
			}
		}
		return nil
	})
	return res, err
}
