package places

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"slices"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"interestingrocks/internal/reports"
	"interestingrocks/internal/store"
)

// The review of new places (docs/app/design/new-places.md 4.2 E42 and E43, 4.3, 4.5, build step 3): the queue of
// pending proposals, the accepted ones, what the reviewer sees around each, the decisions, and the expiry the daily
// prune does. Nothing here is public.

// Rules of the review (section 4.2 E43, 4.3).
const (
	UndoRejectWithin = 24 * time.Hour      // a rejection can be undone for this long
	PendingKept      = 90 * 24 * time.Hour // a proposal nobody decided becomes expired
	MaxMoveM         = 5000                // the reviewer may move a place this far from where it was sent
	AboutMax         = 1000                // the published description, in code points
	OthersWithinM    = 150                 // other people's proposals shown around one
	OthersShown      = 20                  // the most of them shown, the nearest
)

// Reasons are the reason codes of a rejection or a take-down (E43), in the order the review page offers them; the
// sender reads them as place_mine.reason.*.
var Reasons = []string{"exists", "unconfirmed", "no_layer", "private", "outside", "copied", "rules"}

// The item errors of a decision (E43), as the review page and the JSON answer name them.
const (
	ErrCodeNotFound    = "not_found"
	ErrCodeNotPending  = "not_pending" // not in a state this decision applies to
	ErrCodeBadDecision = "bad_decision"
	ErrCodeBadReason   = "bad_reason"
	ErrCodeBadLayer    = "bad_layer" // accept without a layer, or with one that is not a layer of the map
	ErrCodeBadName     = "bad_name"
	ErrCodeOutside     = "outside" // the corrected position is outside the map's box (or not a position)
	ErrCodeTooFar      = "too_far" // the corrected position is more than 5 km from the sent one
	ErrCodeBadAbout    = "bad_about"
	ErrCodeCannotUndo  = "cannot_undo"
)

// DecisionError is a decision refused for one of the codes above; nothing was changed.
type DecisionError struct{ Code string }

func (e *DecisionError) Error() string { return "places: decision refused: " + e.Code }

// authorCounts is the queue's rule for senders: neither muted nor the store reviewer's (section 4.5, as photos).
const authorCounts = `u.muted_at IS NULL AND u.sandbox = 0`

const (
	qQueue = `SELECT ` + cols + ` FROM proposals p JOIN users u ON u.id = p.user_id
		WHERE p.state = 'pending' AND ` + authorCounts + ` AND p.seq > ? ORDER BY p.seq LIMIT ?`
	qCountQueue = `SELECT count(*), COALESCE(sum(p.seq > ?), 0) FROM proposals p JOIN users u ON u.id = p.user_id
		WHERE p.state = 'pending' AND ` + authorCounts
	qAccepted = `SELECT ` + cols + ` FROM proposals p WHERE p.state = 'accepted' AND (p.decided_at < ? OR (p.decided_at = ? AND p.seq < ?))
		ORDER BY p.decided_at DESC, p.seq DESC LIMIT ?`
	qHistory = `SELECT COALESCE(sum(state = 'accepted'), 0), COALESCE(sum(state = 'rejected'), 0), COALESCE(sum(state = 'pending'), 0),
		(SELECT count(*) FROM reports WHERE user_id = ?), (SELECT created_at FROM users WHERE id = ?) FROM proposals WHERE user_id = ?`
	// qNear reads the nearest OthersShown proposals around one, with only the columns the list shows (the note, the
	// nearby list and the description are left out) and none of muted or sandbox senders, as the queue (security review
	// F22). Arguments: seq, the box twice, then the point and the width of a hundred-thousandth of longitude in those of
	// latitude, for the order; then the limit.
	qNear = `SELECT ` + nearCols + ` FROM proposals p LEFT JOIN users u ON u.id = p.user_id
		WHERE p.state IN ('pending','accepted') AND p.seq <> ? AND (u.id IS NULL OR (u.muted_at IS NULL AND u.sandbox = 0))
		AND ((p.lat5 BETWEEN ? AND ? AND p.lon5 BETWEEN ? AND ?) OR (p.final_lat5 BETWEEN ? AND ? AND p.final_lon5 BETWEEN ? AND ?))
		ORDER BY (coalesce(p.final_lat5, p.lat5) - ?) * (coalesce(p.final_lat5, p.lat5) - ?)
		  + (coalesce(p.final_lon5, p.lon5) - ?) * (coalesce(p.final_lon5, p.lon5) - ?) * ? * ?, p.seq LIMIT ?`
	nearCols = `p.seq, p.id, p.user_id, p.layer, p.name, NULL, p.lat5, p.lon5, p.method, p.acc_m, NULL, NULL, NULL,
	p.seen_day, '', NULL, p.agreement, p.agreed_at, p.flags, p.state, NULL, p.final_layer, p.final_name,
	p.final_lat5, p.final_lon5, NULL, p.created_at, p.decided_at, p.decided_by, p.exported_in, p.removed_in, NULL`
	qRecentRejected = `SELECT ` + cols + ` FROM proposals p WHERE p.state = 'rejected' AND p.decided_by = ? AND p.decided_at >= ?
		ORDER BY p.decided_at DESC, p.seq DESC LIMIT 50`
)

func init() {
	for name, q := range map[string]string{
		"place.queue": qQueue, "place.count_queue": qCountQueue, "place.accepted": qAccepted, "place.history": qHistory,
		"place.near": qNear, "place.recent_rejected": qRecentRejected,
	} {
		store.RegisterQuery(name, q)
	}
}

// Querier is a *sql.DB or a *sql.Tx.
type Querier = querier

// Queue is a page of the review queue (E42, state pending): pending proposals of senders neither muted nor sandbox,
// oldest first, after the one numbered after (0 for the first page). next is 0 on the last page; pending counts all.
func Queue(ctx context.Context, db *store.DB, after int64, limit int) (items []Item, next int64, pending int, err error) {
	items, err = ScanAll(db.R.QueryContext(ctx, qQueue, after, limit+1))
	if err != nil {
		return nil, 0, 0, fmt.Errorf("places: queue: %w", err)
	}
	if len(items) > limit {
		items = items[:limit]
		next = items[limit-1].Seq
	}
	pending, _, err = CountQueue(ctx, db.R, 0)
	return items, next, pending, err
}

// CountQueue counts the proposals in the review queue by the queue's own rule, and those of them numbered above
// afterSeq: the ones that came in since (the review notice, design server.md 8.6).
func CountQueue(ctx context.Context, q Querier, afterSeq int64) (all, newer int, err error) {
	if err := q.QueryRowContext(ctx, qCountQueue, afterSeq).Scan(&all, &newer); err != nil {
		return 0, 0, fmt.Errorf("places: count the queue: %w", err)
	}
	return all, newer, nil
}

// Cursor is a place in the list of accepted proposals: newest decided first.
type Cursor struct{ At, Seq int64 }

// Accepted is a page of accepted proposals, newest decided first (E42, state accepted), released ones included.
// next is nil on the last page.
func Accepted(ctx context.Context, db *store.DB, after *Cursor, limit int) (items []Item, next *Cursor, err error) {
	c := Cursor{At: math.MaxInt64, Seq: math.MaxInt64}
	if after != nil {
		c = *after
	}
	items, err = ScanAll(db.R.QueryContext(ctx, qAccepted, c.At, c.At, c.Seq, limit+1))
	if err != nil {
		return nil, nil, fmt.Errorf("places: accepted: %w", err)
	}
	if len(items) > limit {
		items = items[:limit]
		last := items[limit-1]
		next = &Cursor{At: *last.DecidedAt, Seq: last.Seq}
	}
	return items, next, nil
}

// History is what the reviewer sees of a sender (section 4.5): their proposals by state, their reports, and the age
// of their account in whole days.
type History struct {
	Accepted, Rejected, Pending, Reports, AccountDays int64
}

// HistoryOf is the history of an account at now.
func HistoryOf(ctx context.Context, q Querier, now time.Time, userID int64) (History, error) {
	var h History
	var created sql.NullInt64
	if err := q.QueryRowContext(ctx, qHistory, userID, userID, userID).Scan(&h.Accepted, &h.Rejected, &h.Pending, &h.Reports, &created); err != nil {
		return History{}, fmt.Errorf("places: history: %w", err)
	}
	if created.Valid {
		h.AccountDays = max(0, (now.Unix()-created.Int64)/86400)
	}
	return h, nil
}

// At is where a proposal is now: the reviewer's position once accepted, else the one sent.
func (it Item) At() [2]float64 {
	if it.FinalLat5 != nil && it.FinalLon5 != nil {
		return [2]float64{Deg(*it.FinalLat5), Deg(*it.FinalLon5)}
	}
	return [2]float64{Deg(it.Lat5), Deg(it.Lon5)}
}

// Shown is the name and layer of a proposal as it stands: the reviewer's once accepted, else the ones sent ("" for
// "not sure").
func (it Item) Shown() (name, layer string) {
	name = it.Name
	if it.FinalName != nil {
		name = *it.FinalName
	}
	if it.FinalLayer != nil {
		layer = *it.FinalLayer
	} else if it.Layer != nil {
		layer = *it.Layer
	}
	return name, layer
}

// Other is another proposal near one in review, with its distance and bearing from it.
type Other struct {
	Item
	DistanceM, Bearing int
}

// Others are the pending and accepted proposals within OthersWithinM of it, of accounts neither muted nor sandbox,
// nearest first, at most OthersShown, without their notes, nearby lists or descriptions.
func Others(ctx context.Context, q Querier, it Item, bearing func(a, b [2]float64) int) ([]Other, error) {
	at := it.At()
	dLat := OthersWithinM / 111000.0
	cos := math.Max(0.1, math.Cos(at[0]*math.Pi/180))
	dLon := dLat / cos
	la1, la2, lo1, lo2 := E5(at[0]-dLat), E5(at[0]+dLat), E5(at[1]-dLon), E5(at[1]+dLon)
	la, lo := E5(at[0]), E5(at[1])
	items, err := ScanAll(q.QueryContext(ctx, qNear, it.Seq, la1, la2, lo1, lo2, la1, la2, lo1, lo2, la, la, lo, lo, cos, cos, OthersShown))
	if err != nil {
		return nil, fmt.Errorf("places: others: %w", err)
	}
	out := []Other{}
	for _, o := range items {
		d := reports.DistanceM(at, o.At())
		if d > OthersWithinM {
			continue
		}
		out = append(out, Other{Item: o, DistanceM: int(math.Round(d)), Bearing: bearing(at, o.At())})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].DistanceM < out[j].DistanceM })
	return out, nil
}

// RecentRejected are this reviewer's rejections that can still be undone, newest first.
func RecentRejected(ctx context.Context, db *store.DB, now time.Time, reviewerID int64) ([]Item, error) {
	items, err := ScanAll(db.R.QueryContext(ctx, qRecentRejected, reviewerID, now.Add(-UndoRejectWithin).Unix()))
	if err != nil {
		return nil, fmt.Errorf("places: recent: %w", err)
	}
	return items, nil
}

// BySeq is a proposal by its server number, in any state; ErrNotFound otherwise.
func BySeq(ctx context.Context, q Querier, seq int64) (Item, error) {
	it, err := Scan(q.QueryRowContext(ctx, qBySeq, seq))
	if errors.Is(err, sql.ErrNoRows) {
		return Item{}, ErrNotFound
	}
	if err != nil {
		return Item{}, fmt.Errorf("places: by number: %w", err)
	}
	return it, nil
}

// Decision is one decision of E43. A nil field was not given: accept then keeps what was sent.
type Decision struct {
	Item                       int64
	Decision                   string
	Name, Layer, About, Reason *string
	Lat, Lon                   *float64
}

// Decide applies one reviewer's decision, in one transaction (E43):
//
//   - accept: pending to accepted. The layer (given, else the one sent; any layer of the map) is required; the name
//     (2 to 120, the record's rule) and position (inside the box, within 5 km of the one sent) are the given ones,
//     else the sent ones; about (0 to 1,000 characters, no control characters; empty is none) is the published
//     description. The final columns are written.
//   - reject: pending to rejected, with a reason of Reasons.
//   - take_down: accepted to taken_down, with a reason; the final values stay (the export then lists it in removed
//     once it was published).
//   - undo: accepted back to pending while not exported and still with its sender (the final values go); rejected
//     back to pending within 24 hours.
//
// A refusal is a *DecisionError and changes nothing.
func Decide(ctx context.Context, db *store.DB, now time.Time, reviewerID int64, d Decision) (it Item, err error) {
	at := now.Unix()
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		old, e := BySeq(ctx, tx, d.Item)
		if errors.Is(e, ErrNotFound) {
			return &DecisionError{ErrCodeNotFound}
		}
		if e != nil {
			return e
		}
		switch d.Decision {
		case "accept":
			if old.State != "pending" {
				return &DecisionError{ErrCodeNotPending}
			}
			f, code := finalValues(old, d)
			if code != "" {
				return &DecisionError{code}
			}
			_, e = tx.ExecContext(ctx, `UPDATE proposals SET state = 'accepted', reason = NULL, final_layer = ?, final_name = ?, final_lat5 = ?,
				final_lon5 = ?, about = ?, decided_at = ?, decided_by = ? WHERE seq = ?`,
				f.layer, f.name, f.lat5, f.lon5, f.about, at, reviewerID, old.Seq)
			if e == nil && old.ExportedIn != nil {
				// It went out before review (decision I-92): the next export writes it again with the accepted values,
				// which apply-corrections.mjs takes as an update ("already there" when nothing changed).
				_, e = tx.ExecContext(ctx, `UPDATE proposals SET exported_in = NULL WHERE seq = ?`, old.Seq)
			}
		case "reject", "take_down":
			if d.Reason == nil || !slices.Contains(Reasons, *d.Reason) {
				return &DecisionError{ErrCodeBadReason}
			}
			from, to := "pending", "rejected"
			if d.Decision == "take_down" {
				from, to = "accepted", "taken_down"
			}
			if old.State != from {
				return &DecisionError{ErrCodeNotPending}
			}
			_, e = tx.ExecContext(ctx, `UPDATE proposals SET state = ?, reason = ?, decided_at = ?, decided_by = ? WHERE seq = ?`,
				to, *d.Reason, at, reviewerID, old.Seq)
		case "undo":
			switch {
			case old.State == "accepted" && old.ExportedIn == nil && old.UserID != nil:
				_, e = tx.ExecContext(ctx, `UPDATE proposals SET state = 'pending', reason = NULL, final_layer = NULL, final_name = NULL,
					final_lat5 = NULL, final_lon5 = NULL, about = NULL, decided_at = NULL, decided_by = NULL WHERE seq = ?`, old.Seq)
			case old.State == "rejected" && old.DecidedAt != nil && *old.DecidedAt >= now.Add(-UndoRejectWithin).Unix():
				_, e = tx.ExecContext(ctx, `UPDATE proposals SET state = 'pending', reason = NULL, decided_at = NULL, decided_by = NULL WHERE seq = ?`, old.Seq)
			default:
				return &DecisionError{ErrCodeCannotUndo}
			}
		default:
			return &DecisionError{ErrCodeBadDecision}
		}
		if e != nil {
			return e
		}
		it, e = BySeq(ctx, tx, old.Seq)
		return e
	})
	if err != nil {
		return Item{}, err
	}
	return it, nil
}

type final struct {
	layer, name string
	lat5, lon5  int64
	about       any
}

// finalValues are the accepted values of a decision on old, or the code that refuses them.
func finalValues(old Item, d Decision) (final, string) {
	var f final
	switch {
	case d.Layer != nil && *d.Layer != "":
		f.layer = *d.Layer
	case old.Layer != nil:
		f.layer = *old.Layer
	}
	if !IsLayer(f.layer) {
		return f, ErrCodeBadLayer
	}
	f.name = old.Name
	if d.Name != nil {
		f.name = reports.CleanText(*d.Name)
		if NameOK(f.name) != "" {
			return f, ErrCodeBadName
		}
	}
	sent := [2]float64{Deg(old.Lat5), Deg(old.Lon5)}
	pos := sent
	if d.Lat != nil || d.Lon != nil {
		if d.Lat == nil || d.Lon == nil || math.IsNaN(*d.Lat) || math.IsNaN(*d.Lon) {
			return f, ErrCodeOutside
		}
		pos = [2]float64{reports.Round5(*d.Lat), reports.Round5(*d.Lon)}
		if !reports.InBox(pos[0], pos[1]) {
			return f, ErrCodeOutside
		}
		if reports.DistanceM(sent, pos) > MaxMoveM {
			return f, ErrCodeTooFar
		}
	}
	f.lat5, f.lon5 = E5(pos[0]), E5(pos[1])
	if d.About != nil {
		a := reports.CleanText(*d.About)
		if utf8.RuneCountInString(a) > AboutMax || reports.HasControl(a, false) {
			return f, ErrCodeBadAbout
		}
		if a != "" {
			f.about = a
		}
	}
	return f, ""
}

// ExpirePending makes every proposal pending for longer than PendingKept expired, decided_at the time of the prune,
// in one transaction (section 4.6). The sender still sees it, with its state.
func ExpirePending(ctx context.Context, db *store.DB, now time.Time) (n int64, err error) {
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		// never one already on the map, or going out with the next export (decision I-92)
		res, e := tx.ExecContext(ctx, `UPDATE proposals SET state = 'expired', decided_at = ? WHERE state = 'pending' AND created_at < ?
			AND exported_in IS NULL AND seq NOT IN (SELECT p.seq FROM proposals p LEFT JOIN users u ON u.id = p.user_id WHERE p.state = 'pending' AND `+Goes()+`)`,
			now.Unix(), now.Add(-PendingKept).Unix())
		if e != nil {
			return e
		}
		n, e = res.RowsAffected()
		return e
	})
	if err != nil {
		return 0, fmt.Errorf("places: expire: %w", err)
	}
	return n, nil
}

// OneLine is a note as the review page offers it for the description: its line breaks and runs of spaces made single
// spaces, so that it passes the description's own rule (one line, AboutMax code points; a note is shorter than that).
func OneLine(note string) string {
	return strings.Join(strings.Fields(note), " ")
}
