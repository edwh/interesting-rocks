package review

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/status"
	"interestingrocks/internal/store"
)

// The queue's work is bounded in SQL (security review F14, F117, F138): it reads narrow columns of at most QueueScan
// pending parts, no more than PerAuthorScan of any one account, counts agreement with maps keyed by what is agreed on
// (no comparison of every pair), and reads the stored bodies of the shown page only. The counts it gives (pending,
// waiting) come from SQL and so are right however much waits.

const (
	// QueueScan is the most pending parts the queue reads to order them, the oldest first; the rest are counted as
	// waiting.
	QueueScan = 20000
	// PerAuthorScan is the most pending parts of one account the queue reads, its oldest: one account's flood
	// cannot push everyone else's reports out of the window. It is the window itself, so one account can still
	// fill a page.
	PerAuthorScan = QueueWindow
	// PerAuthorFair is how many of one account's parts are ordered with everyone else's; the rest of its parts come
	// after all of those, so one account's flood cannot fill the window ahead of other people (with no account past
	// it, the order is design 8.1's).
	PerAuthorFair = 50
	// AgreeScan is the most accepted parts read as agreement for the places of the scan, the newest first.
	AgreeScan = 20000
	// cellsPerAuthor is the most positions of one account kept in one cell of the agreement grid.
	cellsPerAuthor = 4
)

// minAccountAge is how old an account must be before it counts as another person who says the same, or as a finder
// whose position is evidence (decision I-80, security review F51, F256): the public status's MinAccountAge.
var minAccountAge = status.MinAccountAge

// SetMinAccountAgeForTest changes the minimum account age of the review pages and returns what puts it back.
func SetMinAccountAgeForTest(d time.Duration) (restore func()) {
	old := minAccountAge
	minAccountAge = d
	return func() { minAccountAge = old }
}

// Trust is what decides which accounts count as other people: the time, and the reviewer allow-list, whose accounts
// count at once, as in the public status (decisions.md I-08 revised).
type Trust struct {
	Now    time.Time
	Exempt []string
}

func (t Trust) args() (cutoff int64, exempt string) {
	b, _ := json.Marshal(append([]string{}, t.Exempt...))
	return t.Now.Add(-minAccountAge).Unix(), string(b)
}

// counts is the SQL truth for "this account counts as another person": old enough (?3 is the latest creation time
// that is), or on the allow-list (?6, a JSON list of addresses). Every query that uses it numbers its arguments so.
const counts = `(u.created_at <= ?3 OR u.email IN (SELECT value FROM json_each(?6)))`

// narrowCols are the columns agreement needs, without the body.
const narrowCols = `r.user_id, r.place_id, r.layer, ` + counts + `,
	coalesce(json_extract(r.body, '$.place.src'), ''), json_extract(r.body, '$.position.lat'), json_extract(r.body, '$.position.lon'),
	coalesce(r.access, ''),
	CASE WHEN p.part LIKE 'detail:%' THEN coalesce(json_extract(r.body, '$.details[' || substr(p.part, 8) || '].field'), '') ELSE '' END,
	CASE WHEN p.part LIKE 'detail:%' THEN coalesce(json_extract(r.body, '$.details[' || substr(p.part, 8) || '].text'), '') ELSE '' END`

// kindIs filters parts by kind ("" for all).
const kindIs = `(?1 = '' OR p.part = ?1 OR (?1 = 'detail' AND p.part LIKE 'detail:%'))`

// scanSQL reads the pending parts of the queue, narrow, oldest first: at most PerAuthorScan of an account, QueueScan
// in all. Arguments: ?1 kind, ?2 per author, ?3 cutoff, ?5 limit, ?6 exempt.
const scanSQL = `WITH c AS (SELECT p.report_seq AS seq, p.part AS part, p.created_at AS created,
	  row_number() OVER (PARTITION BY r.user_id ORDER BY p.created_at, p.report_seq, p.part) AS n
	  ` + queueFrom + ` WHERE ` + authorCounts + ` AND ` + partWaits + ` AND ` + kindIs + `)
	SELECT c.seq, c.part, c.created, c.n > ` + perAuthorFair + `, ` + narrowCols + `
	FROM c JOIN report_parts p ON p.report_seq = c.seq AND p.part = c.part JOIN reports r ON r.seq = c.seq JOIN users u ON u.id = r.user_id
	WHERE c.n <= ?2 ORDER BY c.created, c.seq, c.part LIMIT ?5`

// agreeSQL reads accepted parts of the given places, narrow, the newest first. Arguments: ?3 cutoff, ?4 places (JSON),
// ?5 limit, ?6 exempt.
const agreeSQL = `SELECT p.report_seq, p.part, p.created_at, ` + narrowCols + `
	` + queueFrom + ` WHERE ` + authorCounts + ` AND p.review = 'accepted' AND r.place_id IN (SELECT value FROM json_each(?4))
	ORDER BY p.decided_at DESC LIMIT ?5`

// countKindSQL counts the queue's parts of a kind.
const perAuthorFair = "50" // PerAuthorFair, in SQL

const countKindSQL = `SELECT count(*) ` + queueFrom + ` WHERE ` + authorCounts + ` AND ` + partWaits + ` AND ` + kindIs

// pageSQL reads the stored reports of the parts shown.
const pageSQL = `SELECT r.seq, r.id, r.user_id, r.place_id, r.layer, r.day, r.body FROM reports r WHERE r.seq IN (SELECT value FROM json_each(?))`

func init() {
	store.RegisterQuery("review.scan", scanSQL)
	store.RegisterQuery("review.agree", agreeSQL)
	store.RegisterQuery("review.count_kind", countKindSQL)
	store.RegisterQuery("review.page", pageSQL)
}

// part is one part as the queue orders it.
type part struct {
	seq, created, user int64
	tier               int
	part, place, layer string
	src                string
	counts             bool
	pos                *[2]float64
	access             string
	field, text        string
	corr               int
}

func (p part) kind() string { return KindOf(p.part) }

func (p part) key() Cursor {
	return Cursor{tier: p.tier, corr: p.corr, kind: kindOrder[p.kind()], created: p.created, seq: p.seq, part: p.part}
}

// which is what makes two parts say the same, apart from a position: the kind and the record named (layer, id and
// source id: security review F233), and the value.
type which struct{ kind, layer, place, src, value string }

func (p part) which() which {
	w := which{kind: p.kind(), layer: p.layer, place: p.place, src: p.src}
	switch w.kind {
	case "access":
		w.value = p.access
	case "detail":
		w.value = p.field + "\x00" + foldText(p.text)
	}
	return w
}

func foldText(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if r != ' ' && r != '\t' && r != '\n' && r != '\r' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func scanParts(ctx context.Context, rows *sql.Rows, withTier bool) ([]part, error) {
	defer rows.Close()
	var out []part
	for rows.Next() {
		if len(out)%1024 == 0 {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
		}
		var p part
		var lat, lon sql.NullFloat64
		dest := []any{&p.seq, &p.part, &p.created, &p.user, &p.place, &p.layer, &p.counts, &p.src, &lat, &lon, &p.access, &p.field, &p.text}
		if withTier {
			dest = append(dest[:3], append([]any{&p.tier}, dest[3:]...)...)
		}
		if err := rows.Scan(dest...); err != nil {
			return nil, err
		}
		if lat.Valid && lon.Valid {
			p.pos = &[2]float64{lat.Float64, lon.Float64}
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// grid holds the positions proposed for one record in cells at least AgreeWithinM wide everywhere in the map's
// area, so the positions within AgreeWithinM of one are in its cell or the eight around it.
type cell struct {
	w      which
	la, lo int64
}

type spot struct {
	user int64
	pos  [2]float64
}

// latStep is AgreeWithinM in degrees of latitude; a cell of longitude is as wide at 62° north, so wider further south.
var latStep = float64(AgreeWithinM) / 111195

var lonStep = latStep / math.Cos(62*math.Pi/180)

func cellOf(w which, p [2]float64) cell {
	return cell{w: w, la: int64(math.Floor(p[0] / latStep)), lo: int64(math.Floor(p[1] / lonStep))}
}

// corroborate sets each pending part's count of other accounts that say the same, from the parts that count.
func corroborate(pending, accepted []part) {
	same := map[which]map[int64]bool{}
	grid := map[cell][]spot{}
	perCell := map[[2]any]int{}
	add := func(p part) {
		if !p.counts || p.kind() == "note" {
			return
		}
		w := p.which()
		if w.kind == "position" {
			if p.pos == nil {
				return
			}
			c := cellOf(w, *p.pos)
			k := [2]any{c, p.user}
			if perCell[k] >= cellsPerAuthor {
				return
			}
			perCell[k]++
			grid[c] = append(grid[c], spot{p.user, *p.pos})
			return
		}
		if same[w] == nil {
			same[w] = map[int64]bool{}
		}
		same[w][p.user] = true
	}
	for _, p := range pending {
		add(p)
	}
	for _, p := range accepted {
		add(p)
	}
	for i := range pending {
		p := &pending[i]
		w := p.which()
		switch w.kind {
		case "note":
		case "position":
			if p.pos == nil {
				continue
			}
			c := cellOf(w, *p.pos)
			others := map[int64]bool{}
			for dl := int64(-1); dl <= 1; dl++ {
				for dn := int64(-1); dn <= 1; dn++ {
					for _, s := range grid[cell{w: w, la: c.la + dl, lo: c.lo + dn}] {
						if s.user != p.user && !others[s.user] && reports.DistanceM(*p.pos, s.pos) <= AgreeWithinM {
							others[s.user] = true
						}
					}
				}
			}
			p.corr = len(others)
		default:
			n := len(same[w])
			if same[w][p.user] {
				n--
			}
			p.corr = n
		}
	}
}

// LoadQueue builds the queue (design 8.1): pending parts of active reports of accounts that are neither muted nor
// sandbox, ordered by corroboration, kind and age; the first QueueWindow of them are shown. kind filters ("" for
// all); a page is the first limit parts of the window after the cursor (nil for the start), and Next is the cursor
// of its last part when more follow. Only accounts that trust counts (old enough, or reviewers) count as others who
// say the same.
func LoadQueue(ctx context.Context, db *store.DB, secret []byte, trust Trust, kind string, after *Cursor, limit int) (Queue, error) {
	cutoff, exempt := trust.args()
	fail := func(err error) (Queue, error) { return Queue{}, fmt.Errorf("review queue: %w", err) }
	rows, err := db.R.QueryContext(ctx, scanSQL, kind, PerAuthorScan, cutoff, nil, QueueScan, exempt)
	if err != nil {
		return fail(err)
	}
	pending, err := scanParts(ctx, rows, true)
	if err != nil {
		return fail(err)
	}
	places := map[string]bool{}
	var list []string
	for _, p := range pending {
		if !places[p.place] {
			places[p.place] = true
			list = append(list, p.place)
		}
	}
	var accepted []part
	if len(list) > 0 {
		b, _ := json.Marshal(list)
		rows, err := db.R.QueryContext(ctx, agreeSQL, nil, nil, cutoff, string(b), AgreeScan, exempt)
		if err != nil {
			return fail(err)
		}
		if accepted, err = scanParts(ctx, rows, false); err != nil {
			return fail(err)
		}
	}
	corroborate(pending, accepted)
	sort.SliceStable(pending, func(i, j int) bool { return pending[i].key().before(pending[j].key()) })

	q := Queue{Items: []Item{}}
	all, _, err := CountQueue(ctx, db.R, 0)
	if err != nil {
		return fail(err)
	}
	q.Pending = all
	ofKind := all
	if kind != "" {
		if err := db.R.QueryRowContext(ctx, countKindSQL, kind).Scan(&ofKind); err != nil {
			return fail(err)
		}
	}
	window := pending
	if len(window) > QueueWindow {
		window = window[:QueueWindow]
	}
	q.Waiting = max(ofKind-len(window), 0)
	start := 0
	if after != nil {
		start = sort.Search(len(window), func(i int) bool { return after.before(window[i].key()) })
	}
	end := min(start+limit, len(window))
	shown := window[start:end]
	if end < len(window) {
		n := window[end-1].key().String()
		q.Next = &n
	}
	if q.Items, err = loadItems(ctx, db, secret, shown); err != nil {
		return fail(err)
	}
	return q, nil
}

// loadItems reads the reports of the parts shown and makes their items, in order.
func loadItems(ctx context.Context, db *store.DB, secret []byte, shown []part) ([]Item, error) {
	out := make([]Item, 0, len(shown))
	if len(shown) == 0 {
		return out, nil
	}
	seqs := make([]int64, len(shown))
	for i, p := range shown {
		seqs[i] = p.seq
	}
	b, _ := json.Marshal(seqs)
	rows, err := db.R.QueryContext(ctx, pageSQL, string(b))
	if err != nil {
		return nil, err
	}
	type stored struct {
		id, place, layer, day string
		user                  int64
		st                    reports.Stored
	}
	got := map[int64]stored{}
	for rows.Next() {
		var seq int64
		var s stored
		var body string
		if err := rows.Scan(&seq, &s.id, &s.user, &s.place, &s.layer, &s.day, &body); err != nil {
			rows.Close()
			return nil, err
		}
		if s.st, err = reports.ParseStored(body); err != nil {
			rows.Close()
			return nil, err
		}
		got[seq] = s
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	for _, p := range shown {
		s, ok := got[p.seq]
		if !ok {
			return nil, fmt.Errorf("report %d has gone", p.seq)
		}
		it, err := buildItem(secret, p.seq, s.user, p.created, s.id, p.part, s.place, s.layer, s.day, s.st)
		if err != nil {
			return nil, err
		}
		it.CorroboratedBy = p.corr
		out = append(out, it)
	}
	return out, nil
}

// CheckPlaces looks up the place of each item in our own data (decision I-80; security review F92, F243, F263): the
// item then carries our name, layer and pin, its move and its phone's position are measured from our pin, and
// PlaceCheck says what the phone sent where it differs. Without a database (c has none) the items keep what the
// phone sent and PlaceCheck says it was not checked.
func CheckPlaces(items []Item, c *placecheck.Checker) {
	for i := range items {
		it := &items[i]
		res := c.Check(placecheck.Sent{ID: it.PlaceID, Layer: it.Layer, Name: it.PlaceName, Src: it.PlaceSrc, Pos: it.PlacePos, HasPos: true})
		it.PlaceCheck = &res
		if !res.Known {
			continue
		}
		it.PlaceName, it.Layer, it.PlacePos = res.Name, res.Layer, res.Pos
		if it.NameChangesID || (it.Kind() == "detail" && toS(it.Payload["field"]) == "name") {
			it.NameChangesID = reports.NameChangesID(it.PlaceID, res.Name) // by our name, not the phone's (F269)
		}
		if f := it.Fix; f != nil {
			v := ViewFix(res.Pos, reports.StoredFix{Lat: f.Lat, Lon: f.Lon, AccuracyM: f.AccuracyM})
			it.Fix = &v
		}
		if it.Kind() == "position" {
			if to, ok := it.Payload["to"].([2]float64); ok {
				it.Payload["from"] = res.Pos
				it.Payload["movedM"] = int64(math.Round(reports.DistanceM(res.Pos, to)))
			}
		}
	}
}

func toS(v any) string {
	s, _ := v.(string)
	return s
}
