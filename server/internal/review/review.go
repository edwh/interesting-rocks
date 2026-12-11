package review

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"interestingrocks/internal/hiding"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/status"
	"interestingrocks/internal/store"
)

// ErrNotFound is an unknown author handle.
var ErrNotFound = errors.New("review: not found")

// ErrAmbiguousHandle is a handle that two or more accounts share (it is 24 bits, so with a few thousand accounts
// it happens). Muting by it would mute whichever account the scan met first, so it is refused.
var ErrAmbiguousHandle = errors.New("review: author handle is shared by more than one account")

func init() {
	store.RegisterQuery("review.candidates", candidatesSQL)
	store.RegisterQuery("review.count_queue", countQueueSQL)
	store.RegisterQuery("review.users", `SELECT id FROM users`)
}

// Handle is the author handle the reviewer sees instead of an address: the first 6 hex characters of
// HMAC-SHA256(secret, user id in decimal).
func Handle(secret []byte, userID int64) string {
	m := hmac.New(sha256.New, secret)
	m.Write([]byte(strconv.FormatInt(userID, 10)))
	return hex.EncodeToString(m.Sum(nil))[:6]
}

// KindOf is the part name without its index: detail:2 is detail.
func KindOf(part string) string {
	if strings.HasPrefix(part, "detail:") {
		return "detail"
	}
	return part
}

// ValidKind is true for the kinds the queue filters on.
func ValidKind(k string) bool {
	_, ok := kindOrder[k]
	return ok
}

// Item is one queue entry (api.md 13.1).
type Item struct {
	// ItemID names the stored report the part belongs to (its server number, as text). Report ids are chosen by
	// the phone and unique per account only, so two accounts can share one; a decision names the item so that it
	// lands on the report the reviewer was shown (review round 2, SL-02).
	ItemID         string         `json:"item"`
	ReportID       string         `json:"reportId"`
	Part           string         `json:"part"`
	PlaceID        string         `json:"placeId"`
	Layer          string         `json:"layer"`
	PlaceName      string         `json:"placeName"`
	Day            string         `json:"day"`
	Author         string         `json:"author"`
	Presence       any            `json:"presence"`
	Payload        map[string]any `json:"payload"`
	CorroboratedBy int            `json:"corroboratedBy"`
	Flags          []string       `json:"flags"`
	CreatedDay     string         `json:"createdDay"`
	// NameChangesID is true for a name detail of a place whose id is its name's slug: accepting it exports nothing
	// for the name (design 8.4), and the page says so.
	NameChangesID bool `json:"nameChangesId,omitempty"`
	// PlaceSrc is the source id the phone sent for the place, shown so that the reviewer sees which record is meant
	// (the name alone can be anything; the export carries id and src to the site build).
	PlaceSrc string `json:"placeSrc,omitempty"`
	// Fix is where the report's phone was, seen from the pin (api.md 8.0.4); nil when the report has none.
	Fix *FixView `json:"fix,omitempty"`
	// PlacePos is the pin of the place as the report's phone showed it.
	PlacePos [2]float64 `json:"-"`

	seq     int64
	userID  int64
	created int64
	agree   agreeKey
	band    string
}

// Band is the presence band of the report ("unknown" when it had no presence).
func (it Item) Band() string {
	if it.band == "" {
		return "unknown"
	}
	return it.band
}

// Kind is the part kind (detail for detail:n).
func (it Item) Kind() string { return KindOf(it.Part) }

// Queue is the E22 answer.
type Queue struct {
	Items   []Item  `json:"items"`
	Next    *string `json:"next"`
	Pending int     `json:"pending"`
	Waiting int     `json:"waiting"`
}

// candidatesSQL reads every part that is pending (from an active report), and the accepted parts of the places that
// have a pending one, of accounts that are neither muted nor sandbox: the queue is built from the pending ones,
// corroboration from all.
const candidatesSQL = `SELECT p.report_seq, p.part, p.review, p.created_at, r.id, r.user_id, r.place_id, r.layer, r.day, r.body, r.status
	` + queueFrom + `
	WHERE ` + authorCounts + ` AND ((` + partWaits + `) OR (p.review = 'accepted' AND r.place_id IN
	  (SELECT r2.place_id FROM report_parts p2 JOIN reports r2 ON r2.seq = p2.report_seq WHERE p2.review = 'pending' AND r2.status = 'active')))`

// The queue's rule (design 8.1), in one place: a part is in the queue when its author counts and the part waits.
// LoadQueue and CountQueue (the review notice, design 8.6) both use it.
const (
	queueFrom    = `FROM report_parts p JOIN reports r ON r.seq = p.report_seq JOIN users u ON u.id = r.user_id`
	authorCounts = `u.muted_at IS NULL AND u.sandbox = 0`
	partWaits    = `p.review = 'pending' AND r.status = 'active'`
)

// countQueueSQL counts the parts in the queue, and those of them whose report's server number is above ?.
const countQueueSQL = `SELECT count(*), COALESCE(sum(r.seq > ?), 0) ` + queueFrom + ` WHERE ` + authorCounts + ` AND ` + partWaits

// Querier is a *sql.DB or a *sql.Tx.
type Querier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// CountQueue counts the parts in the review queue by the queue's own rule (the same as LoadQueue's Pending), and
// how many of them belong to reports whose server number is above afterSeq: the ones that came in since then.
func CountQueue(ctx context.Context, q Querier, afterSeq int64) (all, newer int, err error) {
	if err := q.QueryRowContext(ctx, countQueueSQL, afterSeq).Scan(&all, &newer); err != nil {
		return 0, 0, fmt.Errorf("count the review queue: %w", err)
	}
	return all, newer, nil
}

type agreeKey struct {
	kind  string
	place string
	pos   [2]float64 // position proposals
	value string     // access value, or detail field + folded text
}

type candidate struct {
	item    Item
	review  string
	stored  reports.Stored
	partIdx int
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

func detailIndex(part string) (int, bool) {
	if !strings.HasPrefix(part, "detail:") {
		return 0, false
	}
	n, err := strconv.Atoi(part[7:])
	return n, err == nil && n >= 0
}

// buildItem fills the queue item of one part from its stored report (parsed once per report: st is only read).
func buildItem(secret []byte, seq, userID, created int64, id, part, place, layer, day string, st reports.Stored) (Item, error) {
	it := Item{
		ItemID: strconv.FormatInt(seq, 10), ReportID: id, Part: part, PlaceID: place, Layer: layer, PlaceName: st.Place.Name, Day: day,
		Author: Handle(secret, userID), Flags: []string{}, CreatedDay: time.Unix(created, 0).UTC().Format("2006-01-02"),
		seq: seq, userID: userID, created: created, agree: agreeKey{kind: KindOf(part), place: place},
	}
	if st.Presence != nil {
		it.Presence = st.Presence
		it.band = st.Presence.Band
	}
	if st.Place.Src != nil {
		it.PlaceSrc = *st.Place.Src
	}
	it.PlacePos = st.Place.Pos
	if st.Fix != nil {
		v := ViewFix(st.Place.Pos, *st.Fix)
		it.Fix = &v
	}
	switch k := KindOf(part); k {
	case "position":
		if st.Position == nil {
			return Item{}, fmt.Errorf("report %d has no position", seq)
		}
		to := [2]float64{st.Position.Lat, st.Position.Lon}
		it.Payload = map[string]any{"from": st.Place.Pos, "to": to, "movedM": int64(math.Round(reports.DistanceM(st.Place.Pos, to))), "method": st.Position.Method}
		it.agree.pos = to
	case "gone":
		it.Payload = map[string]any{}
	case "access":
		v := ""
		if st.Access != nil {
			v = *st.Access
		}
		it.Payload = map[string]any{"value": v}
		it.agree.value = v
	case "detail":
		n, _ := detailIndex(part)
		if n >= len(st.Details) {
			return Item{}, fmt.Errorf("report %d has no %s", seq, part)
		}
		d := st.Details[n]
		it.Payload = map[string]any{"field": d.Field, "text": d.Text}
		it.agree.value = d.Field + "\x00" + foldText(d.Text)
		it.Flags = reports.FlagNames(reports.TextFlags(d.Text))
		it.NameChangesID = d.Field == "name" && reports.NameChangesID(place, st.Place.Name)
	case "note":
		text := ""
		if st.Note != nil {
			text = *st.Note
		}
		it.Payload = map[string]any{"text": text}
		it.Flags = reports.FlagNames(reports.TextFlags(text))
	}
	return it, nil
}

func agrees(a, b agreeKey) bool {
	if a.kind != b.kind || a.place != b.place {
		return false
	}
	switch a.kind {
	case "position":
		return reports.DistanceM(a.pos, b.pos) <= AgreeWithinM
	case "gone":
		return true
	case "access", "detail":
		return a.value == b.value
	}
	return false
}

// LoadQueue builds the queue (design 8.1): pending parts of active reports of accounts that are neither muted nor
// sandbox, ordered by corroboration, kind and age; the first QueueWindow of them are shown. kind filters ("" for
// all); a page is the first limit parts of the window after the cursor (nil for the start), and Next is the cursor
// of its last part when more follow.
func LoadQueue(ctx context.Context, db *store.DB, secret []byte, kind string, after *Cursor, limit int) (Queue, error) {
	rows, err := db.R.QueryContext(ctx, candidatesSQL)
	if err != nil {
		return Queue{}, fmt.Errorf("review queue: %w", err)
	}
	var pending []Item
	var accepted []Item
	parsed := map[int64]reports.Stored{} // a report's parts share its body
	for rows.Next() {
		var seq, user, created int64
		var part, rv, id, place, layer, day, body, rstatus string
		if err := rows.Scan(&seq, &part, &rv, &created, &id, &user, &place, &layer, &day, &body, &rstatus); err != nil {
			rows.Close()
			return Queue{}, fmt.Errorf("review queue: %w", err)
		}
		st, ok := parsed[seq]
		if !ok {
			if st, err = reports.ParseStored(body); err != nil {
				rows.Close()
				return Queue{}, fmt.Errorf("review queue: %w", err)
			}
			parsed[seq] = st
		}
		it, err := buildItem(secret, seq, user, created, id, part, place, layer, day, st)
		if err != nil {
			rows.Close()
			return Queue{}, fmt.Errorf("review queue: %w", err)
		}
		if rv == "pending" {
			pending = append(pending, it)
		} else {
			accepted = append(accepted, it)
		}
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return Queue{}, fmt.Errorf("review queue: %w", err)
	}
	// Only parts of the same kind at the same place can agree, so compare within those groups (a scan of every
	// pair was quadratic: 2 seconds for 14,000 pending parts, found by the sizing test).
	type group struct{ kind, place string }
	groups := map[group][]Item{}
	for _, lists := range [][]Item{pending, accepted} {
		for _, it := range lists {
			g := group{it.agree.kind, it.agree.place}
			groups[g] = append(groups[g], it)
		}
	}
	for i := range pending {
		if pending[i].agree.kind == "note" {
			continue
		}
		others := map[int64]bool{}
		for _, o := range groups[group{pending[i].agree.kind, pending[i].agree.place}] {
			if o.userID != pending[i].userID && agrees(pending[i].agree, o.agree) {
				others[o.userID] = true
			}
		}
		pending[i].CorroboratedBy = len(others)
	}
	sort.SliceStable(pending, func(i, j int) bool { return keyOf(pending[i]).before(keyOf(pending[j])) })
	q := Queue{Items: []Item{}, Pending: len(pending)}
	var list []Item
	for _, it := range pending {
		if kind == "" || it.agree.kind == kind {
			list = append(list, it)
		}
	}
	if len(list) > QueueWindow {
		q.Waiting = len(list) - QueueWindow
		list = list[:QueueWindow]
	}
	start := 0
	if after != nil {
		start = sort.Search(len(list), func(i int) bool { return after.before(keyOf(list[i])) })
	}
	end := min(start+limit, len(list))
	q.Items = append(q.Items, list[start:end]...)
	if end < len(list) {
		n := keyOf(list[end-1]).String()
		q.Next = &n
	}
	return q, nil
}

// Cursor is a place in the queue's order: the sort key of the last item a page showed (review round 2, SL-06).
// The next page starts after it, so parts decided meanwhile do not make the next page skip any; an offset did.
type Cursor struct {
	corr, kind   int
	created, seq int64
	part         string
}

func keyOf(it Item) Cursor {
	return Cursor{corr: it.CorroboratedBy, kind: kindOrder[it.agree.kind], created: it.created, seq: it.seq, part: it.Part}
}

// before is the queue's order (design 8.1): more corroboration first, then kind (gone, position, access, detail,
// note), then the oldest, then the report and the part.
func (a Cursor) before(b Cursor) bool {
	if a.corr != b.corr {
		return a.corr > b.corr
	}
	if a.kind != b.kind {
		return a.kind < b.kind
	}
	if a.created != b.created {
		return a.created < b.created
	}
	if a.seq != b.seq {
		return a.seq < b.seq
	}
	return a.part < b.part
}

// String is the cursor as the queue gives it: corroboration, kind order, created, report number and part,
// separated by dots.
func (a Cursor) String() string {
	return fmt.Sprintf("%d.%d.%d.%d.%s", a.corr, a.kind, a.created, a.seq, a.part)
}

// ErrBadCursor is a cursor this server did not give.
var ErrBadCursor = errors.New("review: not a queue cursor")

// ParseCursor reads a cursor the queue gave ("" is the start: nil).
func ParseCursor(s string) (*Cursor, error) {
	if s == "" {
		return nil, nil
	}
	f := strings.SplitN(s, ".", 5)
	if len(f) != 5 || !validPart(f[4]) {
		return nil, ErrBadCursor
	}
	var n [4]int64
	for i := range 4 {
		v, err := strconv.ParseInt(f[i], 10, 64)
		if err != nil || v < 0 || strconv.FormatInt(v, 10) != f[i] {
			return nil, ErrBadCursor
		}
		n[i] = v
	}
	c := Cursor{corr: int(n[0]), kind: int(n[1]), created: n[2], seq: n[3], part: f[4]}
	if c.seq == 0 || n[0] > math.MaxInt32 || kindOrder[KindOf(c.part)] != c.kind {
		return nil, ErrBadCursor
	}
	return &c, nil
}

// Decision is one decision of E23. Item is the queue item's "item"; without it the report id must name one
// report only.
type Decision struct {
	Item     string  `json:"item,omitempty"`
	ReportID string  `json:"reportId"`
	Part     string  `json:"part"`
	Decision string  `json:"decision"`
	Text     *string `json:"text"`
}

// Result is the answer for one decision: the new review state, or an item error.
type Result struct {
	Item     string `json:"item,omitempty"`
	ReportID string `json:"reportId"`
	Part     string `json:"part"`
	Review   string `json:"review,omitempty"`
	Error    string `json:"error,omitempty"`
}

// Item errors of E23.
var (
	errNotFound        = errors.New("not_found")
	errNotPending      = errors.New("not_pending")
	errBadDecision     = errors.New("bad_decision")
	errAlreadyExported = errors.New("already_exported")
	errBadText         = errors.New("bad_text")
	errAmbiguous       = errors.New("ambiguous")
)

// ParseItem reads an item as the queue gave it: the decimal server number of a report, nothing else.
func ParseItem(s string) (int64, bool) {
	n, err := strconv.ParseInt(s, 10, 64)
	return n, err == nil && n > 0 && strconv.FormatInt(n, 10) == s
}

func allowed(kind, decision string) bool {
	switch kind {
	case "position", "gone", "access", "detail":
		return decision == "accept" || decision == "reject" || decision == "undo"
	case "note":
		return decision == "publish" || decision == "keep" || decision == "reject" || decision == "undo"
	}
	return false
}

func validPart(p string) bool {
	if n, ok := detailIndex(p); ok {
		return strconv.Itoa(n) == p[7:]
	}
	return p == "position" || p == "gone" || p == "access" || p == "note"
}

// cleanFinal checks a reviewer's wording: detail 1 to 200 code points, note 1 to 500, no control characters (a note
// may hold line feeds).
func cleanFinal(kind string, text *string) (*string, error) {
	if text == nil {
		return nil, nil
	}
	if kind != "detail" && kind != "note" {
		return nil, errBadText
	}
	s := reports.CleanText(*text)
	n := utf8.RuneCountInString(s)
	max := 200
	if kind == "note" {
		max = 500
	}
	if n < 1 || n > max {
		return nil, errBadText
	}
	if reports.HasControl(s, kind == "note") {
		return nil, errBadText
	}
	return &s, nil
}

// Decide applies each decision in its own transaction (design 8.2) and answers one result per decision, in order.
// Decisions change the export, never the status.
func Decide(ctx context.Context, db *store.DB, now time.Time, reviewerID int64, ds []Decision) []Result {
	out := make([]Result, 0, len(ds))
	for _, d := range ds {
		res := Result{Item: d.Item, ReportID: d.ReportID, Part: d.Part}
		review, err := decideOne(ctx, db, now, reviewerID, d)
		if err != nil {
			code := err.Error()
			switch {
			case errors.Is(err, errNotFound), errors.Is(err, errNotPending), errors.Is(err, errBadDecision), errors.Is(err, errAlreadyExported), errors.Is(err, errBadText), errors.Is(err, errAmbiguous):
			default:
				code = "internal"
			}
			res.Error = code
		} else {
			res.Review = review
		}
		out = append(out, res)
	}
	return out
}

func decideOne(ctx context.Context, db *store.DB, now time.Time, reviewerID int64, d Decision) (string, error) {
	if !validPart(d.Part) {
		return "", errNotFound
	}
	kind := KindOf(d.Part)
	if !allowed(kind, d.Decision) {
		return "", errBadDecision
	}
	final, err := cleanFinal(kind, d.Text)
	if err != nil {
		return "", err
	}
	if d.Decision == "undo" && d.Text != nil {
		return "", errBadText
	}
	item := int64(0)
	if d.Item != "" {
		n, ok := ParseItem(d.Item)
		if !ok {
			return "", errNotFound
		}
		item = n
	}
	var review string
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		// Report ids are unique per account only: the item names the stored report; without it the id must name
		// one report, or the decision could land on another account's report than the one shown.
		const sel = `SELECT r.seq, r.status, p.review, r.body, r.day, r.place_id, r.layer, u.muted_at IS NOT NULL, r.created_at
			FROM reports r JOIN report_parts p ON p.report_seq = r.seq JOIN users u ON u.id = r.user_id
			WHERE r.id = ? AND p.part = ? AND u.sandbox = 0 AND (? = 0 OR r.seq = ?) ORDER BY r.seq LIMIT 2`
		rows, err := tx.QueryContext(ctx, sel, d.ReportID, d.Part, item, item)
		if err != nil {
			return err
		}
		var seq, created int64
		var rstatus, review0, body, day, place, layer string
		var muted int
		n := 0
		for rows.Next() {
			n++
			if n == 1 {
				if err := rows.Scan(&seq, &rstatus, &review0, &body, &day, &place, &layer, &muted, &created); err != nil {
					rows.Close()
					return err
				}
			}
		}
		err = rows.Err()
		rows.Close()
		switch {
		case err != nil:
			return err
		case n == 0:
			return errNotFound
		case n > 1:
			return errAmbiguous
		}
		if d.Decision == "undo" {
			if review0 != "accepted" && review0 != "rejected" {
				return errNotPending
			}
			var exported sql.NullInt64
			e := tx.QueryRowContext(ctx, `SELECT exported_in FROM corrections WHERE report_seq = ? AND part = ?`, seq, d.Part).Scan(&exported)
			if e != nil && !errors.Is(e, sql.ErrNoRows) {
				return e
			}
			if exported.Valid {
				return errAlreadyExported
			}
			if _, e := tx.ExecContext(ctx, `DELETE FROM corrections WHERE report_seq = ? AND part = ?`, seq, d.Part); e != nil {
				return e
			}
			if _, e := tx.ExecContext(ctx, `UPDATE report_parts SET review = 'pending', decided_at = NULL, decided_by = NULL, final_text = NULL, publish = 0
				WHERE report_seq = ? AND part = ?`, seq, d.Part); e != nil {
				return e
			}
			review = "pending"
			return nil
		}
		if review0 != "pending" || rstatus != "active" || muted == 1 {
			return errNotPending
		}
		review = "accepted"
		publish := 0
		switch d.Decision {
		case "reject":
			review = "rejected"
		case "publish":
			publish = 1
		}
		var finalV any
		if final != nil {
			finalV = *final
		}
		if _, e := tx.ExecContext(ctx, `UPDATE report_parts SET review = ?, decided_at = ?, decided_by = ?, final_text = ?, publish = ? WHERE report_seq = ? AND part = ?`,
			review, now.Unix(), reviewerID, finalV, publish, seq, d.Part); e != nil {
			return e
		}
		if review != "accepted" {
			return nil
		}
		corr, ok, e := correctionFor(d.Part, d.Decision, final, body)
		if e != nil || !ok {
			return e
		}
		payload, _ := json.Marshal(corr.payload)
		_, e = tx.ExecContext(ctx, `INSERT INTO corrections(report_seq, part, place_id, layer, place_name, place_src, kind, payload, day, decided_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, seq, d.Part, place, layer, corr.name, corr.src, corr.kind, string(payload), day, now.Unix())
		return e
	})
	return review, err
}

type correction struct {
	kind    string
	payload any
	name    string
	src     any
}

// correctionFor is the table of design 8.2: which corrections row an accepted part writes, if any.
func correctionFor(part, decision string, final *string, body string) (correction, bool, error) {
	st, err := reports.ParseStored(body)
	if err != nil {
		return correction{}, false, err
	}
	c := correction{name: st.Place.Name}
	if st.Place.Src != nil && *st.Place.Src != "" {
		c.src = *st.Place.Src
	}
	pick := func(orig string) string {
		if final != nil {
			return *final
		}
		return orig
	}
	switch kind := KindOf(part); kind {
	case "position":
		if st.Position == nil {
			return c, false, errors.New("no position")
		}
		to := [2]float64{st.Position.Lat, st.Position.Lon}
		c.kind = "move"
		c.payload = map[string]any{"from": st.Place.Pos, "to": to, "movedM": int64(math.Round(reports.DistanceM(st.Place.Pos, to))), "method": st.Position.Method}
	case "gone":
		c.kind, c.payload = "gone", map[string]any{}
	case "access":
		if st.Access == nil {
			return c, false, errors.New("no access")
		}
		c.kind, c.payload = "access", map[string]any{"value": *st.Access}
	case "detail":
		n, _ := detailIndex(part)
		if n >= len(st.Details) {
			return c, false, errors.New("no such detail")
		}
		dt := st.Details[n]
		switch dt.Field {
		case "name", "kind", "year", "artist", "description":
			c.kind, c.payload = "set", map[string]any{"field": dt.Field, "text": pick(dt.Text)}
		default:
			return c, false, nil // acknowledged; nothing the build can apply
		}
	case "note":
		if decision != "publish" {
			return c, false, nil
		}
		orig := ""
		if st.Note != nil {
			orig = *st.Note
		}
		c.kind, c.payload = "note", map[string]any{"text": pick(orig)}
	}
	return c, true, nil
}

// UserByHandle finds the account behind an author handle.
func UserByHandle(ctx context.Context, q interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, secret []byte, handle string) (int64, error) {
	rows, err := q.QueryContext(ctx, `SELECT id FROM users`)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	found, matches := int64(0), 0
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return 0, err
		}
		if Handle(secret, id) == handle {
			found, matches = id, matches+1
		}
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	switch matches {
	case 0:
		return 0, ErrNotFound
	case 1:
		return found, nil
	}
	return 0, ErrAmbiguousHandle
}

// Mute hides (or, with mute false, shows again) an author's reports from the status and the queue, and recomputes
// every place they reported, in one transaction. The author is not told. A muted account's reports of photos and
// comments stop counting toward hiding them (package hiding), so every item's hidden mark is worked out again.
func Mute(ctx context.Context, db *store.DB, secret []byte, now time.Time, handle string, mute bool) error {
	return db.Tx(ctx, func(tx *sql.Tx) error {
		id, err := UserByHandle(ctx, tx, secret, handle)
		if err != nil {
			return err
		}
		if mute {
			_, err = tx.ExecContext(ctx, `UPDATE users SET muted_at = COALESCE(muted_at, ?) WHERE id = ?`, now.Unix(), id)
		} else {
			_, err = tx.ExecContext(ctx, `UPDATE users SET muted_at = NULL WHERE id = ?`, id)
		}
		if err != nil {
			return err
		}
		if _, err := hiding.Everything(ctx, tx); err != nil {
			return err
		}
		return status.RecomputeUser(ctx, tx, now, id)
	})
}
