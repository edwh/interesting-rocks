package review

import (
	"context"
	"fmt"
	"strconv"
	"time"

	"interestingrocks/internal/reports"
	"interestingrocks/internal/store"
)

// RecentWithin is how far back the review page lists a reviewer's own decisions for undo: one session's life.
const RecentWithin = SessionLife

// RecentMax is the most recent decisions the page lists.
const RecentMax = 20

// Recent is one of a reviewer's own decisions that can still be undone (decided, its correction not exported).
type Recent struct {
	Item                             string // the report's server number, which the undo form names (see Item.ItemID)
	ReportID, Part, PlaceName, Layer string
	Review                           string // accepted or rejected
	Publish                          bool   // a note accepted for the map (published) rather than kept private
	DecidedDay                       string
}

// Kind is the part kind (detail for detail:n).
func (r Recent) Kind() string { return KindOf(r.Part) }

const recentSQL = `SELECT r.seq, r.id, p.part, r.layer, r.body, p.review, p.publish, p.decided_at
	FROM report_parts p JOIN reports r ON r.seq = p.report_seq
	LEFT JOIN corrections c ON c.report_seq = p.report_seq AND c.part = p.part
	WHERE p.decided_by = ? AND p.review IN ('accepted', 'rejected') AND p.decided_at >= ? AND c.exported_in IS NULL
	ORDER BY p.decided_at DESC, p.report_seq DESC, p.part LIMIT ?`

func init() {
	store.RegisterQuery("review.recent", recentSQL)
}

// RecentDecisions lists a reviewer's own decisions of the last RecentWithin that can still be undone, newest
// first, at most RecentMax. A failed read is an error, never an empty list.
func RecentDecisions(ctx context.Context, db *store.DB, now time.Time, reviewerID int64) ([]Recent, error) {
	rows, err := db.R.QueryContext(ctx, recentSQL, reviewerID, now.Add(-RecentWithin).Unix(), RecentMax)
	if err != nil {
		return nil, fmt.Errorf("recent decisions: %w", err)
	}
	defer rows.Close()
	out := []Recent{}
	for rows.Next() {
		var it Recent
		var body string
		var publish int
		var decided, seq int64
		if err := rows.Scan(&seq, &it.ReportID, &it.Part, &it.Layer, &body, &it.Review, &publish, &decided); err != nil {
			return nil, fmt.Errorf("recent decisions: %w", err)
		}
		if st, err := reports.ParseStored(body); err == nil {
			it.PlaceName = st.Place.Name
		}
		it.Item = strconv.FormatInt(seq, 10)
		it.Publish = publish == 1
		it.DecidedDay = time.Unix(decided, 0).UTC().Format("2006-01-02")
		out = append(out, it)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("recent decisions: %w", err)
	}
	return out, nil
}
