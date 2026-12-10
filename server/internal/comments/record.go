// Package comments is comments from people on a place (docs/app/design/comments.md, decisions I-47 to I-52): the
// comment record's checks (E45), the comments store, the limits and the duplicate rule, removal, reports of comments,
// review and the prune. Its handlers are api/comments.go and api/comment_review.go; with COMMENTS_ENABLED empty they
// are not registered.
package comments

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"io"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"interestingrocks/internal/photo"
	"interestingrocks/internal/reports"
)

// The record's limits (section 4.5): a report's note's.
const (
	TextMin, TextMax = 2, 500
	TextMaxLines     = 8
	PlaceNameMax     = 200
	MaxRecordBytes   = 16 << 10
	dayMs            = 86400000
	maxDayAgo        = 400
)

// Licence is the one licence a comment is sent under (decision I-48), the photos' licence.
const Licence = photo.Licence

// Place is the snapshot of the place the comment was written on.
type Place struct {
	ID, Layer, Name string
	Pos             [2]float64
}

// Record is a validated comment (E45): known fields only, text, credit and place name in NFC and trimmed, the
// place's position at 5 decimals, with its text flags, its canonical text and that text's SHA-256 (the idempotency
// check).
type Record struct {
	ID         string
	Place      Place
	Day        string
	Text       string
	Credit     string
	Agreement  int64
	AgreedAtMs int64
	Flags      int
	Canonical  []byte
	Hash       [32]byte
}

var uuid7RE = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

// IsID is true for a comment's client id: a lower-case UUIDv7.
func IsID(s string) bool { return uuid7RE.MatchString(s) }

type failure struct{ f reports.Fault }

func bad(field, reason string) {
	if reason == "missing" || reason == "wrong_type" {
		panic(failure{reports.Fault{Status: 400, Code: "bad_request", Field: field, Reason: reason}})
	}
	panic(failure{reports.Fault{Status: 422, Code: "invalid", Field: field, Reason: reason}})
}

type obj = map[string]any

// ValidateRecord decodes and checks a comment at now, with agreement the version of the comment agreement in force
// (COMMENT_AGREEMENT). The order of the checks and every rule are those of core/fixtures/comments/records.json's
// about (which the app's tests read too): v, id, place (id, layer, name, pos), day, text, credit, licence, agreement
// (version, atMs); the first failure is the answer. A missing field or a wrong JSON type is 400 bad_request; a bad
// value 422 invalid; an agreement other than the one in force 422 agreement_outdated, reason bad_value.
func ValidateRecord(raw []byte, now time.Time, agreement int64) (r *Record, fault *reports.Fault) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, &reports.Fault{Status: 400, Code: "bad_request", Field: "", Reason: "wrong_type"}
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, &reports.Fault{Status: 400, Code: "bad_request", Field: "", Reason: "wrong_type"}
	}
	defer func() {
		if p := recover(); p != nil {
			f, ok := p.(failure)
			if !ok {
				panic(p)
			}
			r, fault = nil, &f.f
		}
	}()
	r = check(v, now.UnixMilli(), agreement)
	r.Flags = reports.TextFlags(r.Text)
	r.Canonical = reports.CanonicalJSON(r.tree())
	r.Hash = sha256.Sum256(r.Canonical)
	return r, nil
}

func req(o obj, key, path string) any {
	v, ok := o[key]
	if !ok {
		bad(path, "missing")
	}
	return v
}

func reqObj(o obj, key, path string) obj {
	m, ok := req(o, key, path).(map[string]any)
	if !ok {
		bad(path, "wrong_type")
	}
	return m
}

func reqString(o obj, key, path string) string {
	s, ok := req(o, key, path).(string)
	if !ok {
		bad(path, "wrong_type")
	}
	return s
}

func number(v any) (float64, bool) {
	n, ok := v.(json.Number)
	if !ok {
		return 0, false
	}
	f, err := strconv.ParseFloat(string(n), 64)
	if err != nil || math.IsInf(f, 0) || math.IsNaN(f) {
		return 0, false
	}
	return f, true
}

func reqInt(o obj, key, path string) int64 {
	f, ok := number(req(o, key, path))
	if !ok || f != math.Trunc(f) || math.Abs(f) > 1<<53 {
		bad(path, "wrong_type")
	}
	return int64(f)
}

func floorDiv(a, b int64) int64 {
	q := a / b
	if (a%b != 0) && ((a < 0) != (b < 0)) {
		q--
	}
	return q
}

// TextFault is the rule of a comment's text after cleaning (section 4.5), in the order the design lists: 2 to 500
// code points (bad_length), at least one letter or decimal digit (bad_format), no character refused by
// reports.HasControl with the line feed allowed (control_char), at most 8 line feeds (too_many_lines). It returns
// the reason, or "" when the text is good.
func TextFault(text string) string {
	if n := utf8.RuneCountInString(text); n < TextMin || n > TextMax {
		return "bad_length"
	}
	if strings.IndexFunc(text, func(c rune) bool { return unicode.IsLetter(c) || unicode.Is(unicode.Nd, c) }) < 0 {
		return "bad_format"
	}
	if reports.HasControl(text, true) {
		return "control_char"
	}
	if strings.Count(text, "\n") > TextMaxLines {
		return "too_many_lines"
	}
	return ""
}

func check(input any, nowMs, agreement int64) *Record {
	o, ok := input.(map[string]any)
	if !ok {
		bad("", "wrong_type")
	}
	if vn := reqInt(o, "v", "v"); vn != 1 {
		bad("v", "bad_value")
	}

	r := &Record{ID: reqString(o, "id", "id")}
	if !uuid7RE.MatchString(r.ID) {
		bad("id", "bad_format")
	}
	idMs := reports.IDTimeMs(r.ID)
	if idMs < reports.EarliestIDMs {
		bad("id", "too_old")
	}
	if idMs > nowMs+dayMs {
		bad("id", "in_future")
	}

	// The place, by a report's rules, as a photo's.
	p := reqObj(o, "place", "place")
	r.Place.ID = reqString(p, "id", "place.id")
	if !reports.PlaceIDRE.MatchString(r.Place.ID) {
		bad("place.id", "bad_format")
	}
	r.Place.Layer = reqString(p, "layer", "place.layer")
	if !reports.LayerRE.MatchString(r.Place.Layer) {
		bad("place.layer", "bad_format")
	}
	r.Place.Name = reports.CleanText(reqString(p, "name", "place.name"))
	if n := utf8.RuneCountInString(r.Place.Name); n < 1 || n > PlaceNameMax {
		bad("place.name", "bad_length")
	}
	if reports.HasControl(r.Place.Name, false) {
		bad("place.name", "control_char")
	}
	pair, ok := req(p, "pos", "place.pos").([]any)
	if !ok || len(pair) != 2 {
		bad("place.pos", "wrong_type")
	}
	lat, ok1 := number(pair[0])
	lon, ok2 := number(pair[1])
	if !ok1 || !ok2 {
		bad("place.pos", "wrong_type")
	}
	r.Place.Pos = [2]float64{reports.Round5(lat), reports.Round5(lon)}
	if !reports.InBox(r.Place.Pos[0], r.Place.Pos[1]) {
		bad("place.pos", "out_of_range")
	}

	r.Day = reqString(o, "day", "day")
	dn, ok := reports.DayNumber(r.Day)
	if !ok {
		bad("day", "bad_format")
	}
	today := floorDiv(nowMs, dayMs)
	if dn < today-maxDayAgo {
		bad("day", "too_old")
	}
	if dn > today+1 {
		bad("day", "in_future")
	}

	r.Text = reports.CleanText(reqString(o, "text", "text"))
	if reason := TextFault(r.Text); reason != "" {
		bad("text", reason)
	}

	r.Credit = reports.CleanText(reqString(o, "credit", "credit"))
	if n := utf8.RuneCountInString(r.Credit); n < photo.CreditMin || n > photo.CreditMax {
		bad("credit", "bad_length")
	}
	if !photo.CreditOK(r.Credit) {
		bad("credit", "bad_format")
	}

	if reqString(o, "licence", "licence") != Licence {
		bad("licence", "bad_value")
	}

	a := reqObj(o, "agreement", "agreement")
	r.Agreement = reqInt(a, "version", "agreement.version")
	if r.Agreement != agreement {
		panic(failure{reports.Fault{Status: 422, Code: "agreement_outdated", Field: "agreement.version", Reason: "bad_value"}})
	}
	// Any positive time: a phone with a wrong clock must not be locked out, and the row has its own time of arrival.
	r.AgreedAtMs = reqInt(a, "atMs", "agreement.atMs")
	if r.AgreedAtMs < 1 {
		bad("agreement.atMs", "out_of_range")
	}
	return r
}

// tree is the record as nested maps for its canonical text: known fields only.
func (r *Record) tree() map[string]any {
	return map[string]any{
		"v": int64(1), "id": r.ID, "day": r.Day, "text": r.Text, "credit": r.Credit, "licence": Licence,
		"place":     map[string]any{"id": r.Place.ID, "layer": r.Place.Layer, "name": r.Place.Name, "pos": []any{r.Place.Pos[0], r.Place.Pos[1]}},
		"agreement": map[string]any{"version": r.Agreement, "atMs": r.AgreedAtMs},
	}
}
