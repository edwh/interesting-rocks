// Package reports holds the report model and its store: validation against the rules of api.md section 8.0 (the
// same answers as core/src/reports/validate.ts, both read core/fixtures/reports), the canonical form and content
// hash, and create, list, read and withdraw. It has no net/http in it (D-SRV-05).
package reports

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// Fault is a refusal: the status (400 or 422), the error code (bad_request or invalid), the dotted field and the
// reason of core/fixtures/reports/README.md.
type Fault struct {
	Status int
	Code   string
	Field  string
	Reason string
}

// Presence is the phone's answer to "was the person at the place" (api.md 8.0.2).
type Presence struct {
	Band      string
	DistanceM *int64
	AccuracyM *int64
}

// Fix is where the phone was when the report was written (api.md 8.0.4, decision I-31): 5 decimals, accuracy in whole
// metres 0 to 100. It is never public: the author and the reviewer see it, nothing else does.
type Fix struct {
	Lat, Lon  float64
	AccuracyM int64
}

// FixAccuracyMaxM is the most a fix's accuracy may be: the presence rule's own limit.
const FixAccuracyMaxM = 100

// Position is a proposed position for the place.
type Position struct {
	Lat, Lon  float64
	Method    string
	AccuracyM *int64
}

// Detail is one "this fact is wrong" entry.
type Detail struct {
	Field string
	Text  string
}

// Place is the snapshot of the place the phone showed.
type Place struct {
	ID, Layer, Name string
	Pos             [2]float64
	Src             *string
	Wikidata        *string
	DataVersion     *string
}

// Report is a validated, normalised report: known fields only, strings in NFC and trimmed, positions at 5
// decimals, needs sorted.
type Report struct {
	ID         string
	Place      Place
	Day        string
	Outcome    string
	Origin     *string
	Presence   *Presence
	Fix        *Fix
	Condition  *string
	Needs      []string
	Gone       bool
	Access     *string
	Position   *Position
	Details    []Detail
	Note       *string
	ClientApp  string
	ClientPlat string
}

// Value lists (api.md 8.0).
var (
	Outcomes     = []string{"found", "not_found", "not_looked"}
	Origins      = []string{"sheet", "notification"}
	Conditions   = []string{"good", "fair", "poor", "very_poor", "cant_tell"}
	NeedValues   = []string{"repair", "clean", "vegetation", "safety", "path", "signage", "other"}
	Accesses     = []string{"open", "limited", "restricted"}
	Methods      = []string{"gps", "map"}
	DetailFields = []string{"name", "kind", "year", "artist", "description", "layer", "position", "other"}
	Bands        = []string{"at", "near", "away", "unknown"}
	Platforms    = []string{"android", "ios", "web"}
)

// partMatrix says which parts each outcome may carry (D-API-30).
var partMatrix = map[string][]string{
	"found":      {"presence", "fix", "condition", "needs", "access", "position", "details", "note"},
	"not_found":  {"presence", "fix", "gone", "access", "details", "note"},
	"not_looked": {"presence", "details", "note"},
}

// The UK and Ireland box, the move limits and the id and day windows.
const (
	LatMin, LatMax = 49.8, 61.0
	LonMin, LonMax = -10.7, 2.0
	MinMoveM       = 5
	MaxMoveM       = 50000
	EarliestIDMs   = 1767225600000 // 2026-01-01T00:00:00Z
	EarthRadiusM   = 6371008.8
	dayMs          = 86400000
	maxDayAgo      = 400
)

var (
	uuid7RE       = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	PlaceIDRE     = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,79}$`)
	LayerRE       = regexp.MustCompile(`^[a-z0-9-]{1,32}$`)
	wikidataRE    = regexp.MustCompile(`^Q[0-9]{1,12}$`)
	dataVersionRE = regexp.MustCompile(`^[A-Za-z0-9._-]{1,40}$`)
	semverRE      = regexp.MustCompile(`^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$`)
	dayRE         = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})$`)
)

type failure struct{ f Fault }

func bad(field, reason string) {
	if reason == "missing" || reason == "wrong_type" {
		panic(failure{Fault{400, "bad_request", field, reason}})
	}
	panic(failure{Fault{422, "invalid", field, reason}})
}

type obj = map[string]any

// Validate decodes and checks a report as the server does at now. The first failure in the order of the fixture
// README is the answer.
func Validate(raw []byte, now time.Time) (r *Report, fault *Fault) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, &Fault{400, "bad_request", "", "wrong_type"}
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
	return check(v, now.UnixMilli()), nil
}

// ValidateValue is Validate for an already decoded value (numbers as json.Number).
func ValidateValue(v any, now time.Time) (r *Report, fault *Fault) {
	defer func() {
		if p := recover(); p != nil {
			f, ok := p.(failure)
			if !ok {
				panic(p)
			}
			r, fault = nil, &f.f
		}
	}()
	return check(v, now.UnixMilli()), nil
}

func isObj(v any) (obj, bool) {
	o, ok := v.(map[string]any)
	return o, ok
}

func req(o obj, key, path string) any {
	v, ok := o[key]
	if !ok {
		bad(path, "missing")
	}
	return v
}

func reqObj(o obj, key, path string) obj {
	m, ok := isObj(req(o, key, path))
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

func optString(o obj, key, path string) *string {
	v, ok := o[key]
	if !ok {
		return nil
	}
	s, ok := v.(string)
	if !ok {
		bad(path, "wrong_type")
	}
	return &s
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

func integer(v any) (int64, bool) {
	f, ok := number(v)
	if !ok || f != math.Trunc(f) || math.Abs(f) > 1<<53 {
		return 0, false
	}
	return int64(f), true
}

func reqNumber(o obj, key, path string) float64 {
	f, ok := number(req(o, key, path))
	if !ok {
		bad(path, "wrong_type")
	}
	return f
}

func optInt(o obj, key, path string) *int64 {
	v, ok := o[key]
	if !ok {
		return nil
	}
	n, ok := integer(v)
	if !ok {
		bad(path, "wrong_type")
	}
	return &n
}

func oneOf(s string, list []string, path string) string {
	for _, x := range list {
		if x == s {
			return s
		}
	}
	bad(path, "bad_value")
	return ""
}

// Round5 rounds to 5 decimals, half away from zero; negative zero becomes 0.
func Round5(x float64) float64 {
	r := math.Round(math.Abs(x)*1e5) / 1e5
	if r == 0 {
		return 0
	}
	if x < 0 {
		return -r
	}
	return r
}

// DistanceM is the haversine distance in metres.
func DistanceM(a, b [2]float64) float64 {
	const rad = math.Pi / 180
	h := math.Pow(math.Sin((b[0]-a[0])*rad/2), 2) + math.Cos(a[0]*rad)*math.Cos(b[0]*rad)*math.Pow(math.Sin((b[1]-a[1])*rad/2), 2)
	return 2 * EarthRadiusM * math.Asin(math.Sqrt(h))
}

// InBox is true inside the UK and Ireland box.
func InBox(lat, lon float64) bool {
	return lat >= LatMin && lat <= LatMax && lon >= LonMin && lon <= LonMax
}

func posPair(v any, path string) [2]float64 {
	a, ok := v.([]any)
	if !ok || len(a) != 2 {
		bad(path, "wrong_type")
	}
	lat, ok1 := number(a[0])
	lon, ok2 := number(a[1])
	if !ok1 || !ok2 {
		bad(path, "wrong_type")
	}
	return [2]float64{Round5(lat), Round5(lon)}
}

// CleanText puts s in NFC, then trims U+0020, U+0009, U+000A and U+000D from both ends and nothing else.
func CleanText(s string) string {
	return strings.Trim(NFC(s), " \t\n\r")
}

func hasControl(s string, allowLF bool) bool { return HasControl(s, allowLF) }

// HasControl is true when s holds a character that must not be in free text: a C0 or C1 control (U+0000 to U+001F
// and U+007F to U+009F; line feed is allowed with allowLF), a character that changes the direction text is drawn
// in (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069), an invisible one (U+200B zero-width space,
// U+2060 word joiner, U+FEFF), or the line and paragraph separators (U+2028, U+2029). One unclosed override can
// reverse the rest of a line, including other people's notes after it. The joiners U+200C and U+200D stay, because
// emoji sequences and some scripts need them. The reviewer's wording is held to the same rule.
func HasControl(s string, allowLF bool) bool {
	for _, r := range s {
		switch {
		case r == '\n' && allowLF:
		case r < 0x20 || (r >= 0x7f && r <= 0x9f):
			return true
		case r == 0x061c, r == 0x200b, r == 0x200e, r == 0x200f, r >= 0x202a && r <= 0x202e,
			r == 0x2028, r == 0x2029, r == 0x2060, r >= 0x2066 && r <= 0x2069, r == 0xfeff:
			return true
		}
	}
	return false
}

// DayNumber is the number of days since 1970-01-01 of a real calendar date YYYY-MM-DD.
func DayNumber(s string) (int64, bool) {
	m := dayRE.FindStringSubmatch(s)
	if m == nil {
		return 0, false
	}
	y, _ := strconv.Atoi(m[1])
	mo, _ := strconv.Atoi(m[2])
	d, _ := strconv.Atoi(m[3])
	if mo < 1 || mo > 12 || d < 1 {
		return 0, false
	}
	t := time.Date(y, time.Month(mo), d, 0, 0, 0, 0, time.UTC)
	if t.Year() != y || int(t.Month()) != mo || t.Day() != d {
		return 0, false
	}
	return floorDiv(t.UnixMilli(), dayMs), true
}

func floorDiv(a, b int64) int64 {
	q := a / b
	if (a%b != 0) && ((a < 0) != (b < 0)) {
		q--
	}
	return q
}

// IDTimeMs is the millisecond time inside a UUIDv7 report id.
func IDTimeMs(id string) int64 {
	n, _ := strconv.ParseInt(id[0:8]+id[9:13], 16, 64)
	return n
}

func check(input any, nowMs int64) *Report {
	o, ok := isObj(input)
	if !ok {
		bad("", "wrong_type")
	}

	vRaw := req(o, "v", "v")
	vn, ok := integer(vRaw)
	if !ok {
		bad("v", "wrong_type")
	}
	if vn > 1 {
		bad("v", "report_version_unsupported")
	}
	if vn != 1 {
		bad("v", "bad_value")
	}

	id := reqString(o, "id", "id")
	if !uuid7RE.MatchString(id) {
		bad("id", "bad_format")
	}
	idMs := IDTimeMs(id)
	if idMs < EarliestIDMs {
		bad("id", "too_old")
	}
	if idMs > nowMs+dayMs {
		bad("id", "in_future")
	}

	p := reqObj(o, "place", "place")
	r := &Report{ID: id}
	r.Place.ID = reqString(p, "id", "place.id")
	if !PlaceIDRE.MatchString(r.Place.ID) {
		bad("place.id", "bad_format")
	}
	r.Place.Layer = reqString(p, "layer", "place.layer")
	if !LayerRE.MatchString(r.Place.Layer) {
		bad("place.layer", "bad_format")
	}
	r.Place.Name = CleanText(reqString(p, "name", "place.name"))
	if n := utf8.RuneCountInString(r.Place.Name); n < 1 || n > 200 {
		bad("place.name", "bad_length")
	}
	if hasControl(r.Place.Name, false) {
		bad("place.name", "control_char")
	}
	r.Place.Pos = posPair(req(p, "pos", "place.pos"), "place.pos")
	if !InBox(r.Place.Pos[0], r.Place.Pos[1]) {
		bad("place.pos", "out_of_range")
	}
	if src := optString(p, "src", "place.src"); src != nil {
		s := CleanText(*src)
		if utf8.RuneCountInString(s) > 200 {
			bad("place.src", "bad_length")
		}
		if hasControl(s, false) {
			bad("place.src", "control_char")
		}
		r.Place.Src = &s
	}
	if wd := optString(p, "wikidata", "place.wikidata"); wd != nil {
		if !wikidataRE.MatchString(*wd) {
			bad("place.wikidata", "bad_format")
		}
		r.Place.Wikidata = wd
	}
	if dv := optString(p, "dataVersion", "place.dataVersion"); dv != nil {
		if !dataVersionRE.MatchString(*dv) {
			bad("place.dataVersion", "bad_format")
		}
		r.Place.DataVersion = dv
	}

	r.Day = reqString(o, "day", "day")
	dn, ok := DayNumber(r.Day)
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

	r.Outcome = oneOf(reqString(o, "outcome", "outcome"), Outcomes, "outcome")
	if or := optString(o, "origin", "origin"); or != nil {
		s := oneOf(*or, Origins, "origin")
		r.Origin = &s
	}
	notification := r.Origin != nil && *r.Origin == "notification"
	if notification && r.Outcome != "found" {
		bad("outcome", "bad_value")
	}
	gate := func(part string) bool {
		if _, ok := o[part]; !ok {
			return false
		}
		allowed := false
		if notification {
			allowed = part == "presence"
		} else {
			for _, x := range partMatrix[r.Outcome] {
				if x == part {
					allowed = true
				}
			}
		}
		if !allowed {
			bad(part, "part_not_allowed")
		}
		return true
	}

	if gate("presence") {
		r.Presence = checkPresence(o["presence"])
	}
	if gate("fix") {
		r.Fix = checkFix(o["fix"])
	}
	if gate("condition") {
		s, ok := o["condition"].(string)
		if !ok {
			bad("condition", "wrong_type")
		}
		s = oneOf(s, Conditions, "condition")
		r.Condition = &s
	}
	if gate("needs") {
		arr, ok := o["needs"].([]any)
		if !ok {
			bad("needs", "wrong_type")
		}
		if len(arr) < 1 {
			bad("needs", "bad_length")
		}
		seen := map[string]bool{}
		for i, x := range arr {
			path := "needs." + strconv.Itoa(i)
			s, ok := x.(string)
			if !ok {
				bad(path, "wrong_type")
			}
			s = oneOf(s, NeedValues, path)
			if seen[s] {
				bad(path, "duplicate")
			}
			seen[s] = true
			r.Needs = append(r.Needs, s)
		}
		sort.Strings(r.Needs)
	}
	if gate("gone") {
		b, ok := o["gone"].(bool)
		if !ok {
			bad("gone", "wrong_type")
		}
		if !b {
			bad("gone", "bad_value")
		}
		r.Gone = true
	}
	if gate("access") {
		s, ok := o["access"].(string)
		if !ok {
			bad("access", "wrong_type")
		}
		s = oneOf(s, Accesses, "access")
		r.Access = &s
	}
	if gate("position") {
		r.Position = checkPosition(o["position"], r.Place.Pos)
	}
	if gate("details") {
		r.Details = checkDetails(o["details"])
	}
	if gate("note") {
		s, ok := o["note"].(string)
		if !ok {
			bad("note", "wrong_type")
		}
		s = CleanText(s)
		if n := utf8.RuneCountInString(s); n < 1 || n > 500 {
			bad("note", "bad_length")
		}
		if hasControl(s, true) {
			bad("note", "control_char")
		}
		if strings.Count(s, "\n") > 8 {
			bad("note", "too_many_lines")
		}
		r.Note = &s
	}

	c := reqObj(o, "client", "client")
	r.ClientApp = reqString(c, "app", "client.app")
	if len(r.ClientApp) > 20 || !semverRE.MatchString(r.ClientApp) {
		bad("client.app", "bad_format")
	}
	r.ClientPlat = oneOf(reqString(c, "platform", "client.platform"), Platforms, "client.platform")
	return r
}

func checkPresence(v any) *Presence {
	o, ok := isObj(v)
	if !ok {
		bad("presence", "wrong_type")
	}
	band := oneOf(reqString(o, "band", "presence.band"), Bands, "presence.band")
	d := optInt(o, "distanceM", "presence.distanceM")
	a := optInt(o, "accuracyM", "presence.accuracyM")
	if band == "at" || band == "near" {
		maxD, maxA := int64(250), int64(50)
		if band == "near" {
			maxD, maxA = 500, 100
		}
		if d == nil || a == nil || *d < 0 || *d > maxD || *a < 5 || *a > maxA {
			bad("presence", "presence_inconsistent")
		}
		return &Presence{Band: band, DistanceM: d, AccuracyM: a}
	}
	if d != nil || a != nil {
		bad("presence", "presence_inconsistent")
	}
	return &Presence{Band: band}
}

// checkFix is api.md 8.0.4: the types of lat, lon and accuracyM in that order, then their ranges; lat and lon are rounded
// before the range check.
func checkFix(v any) *Fix {
	o, ok := isObj(v)
	if !ok {
		bad("fix", "wrong_type")
	}
	lat := Round5(reqNumber(o, "lat", "fix.lat"))
	lon := Round5(reqNumber(o, "lon", "fix.lon"))
	acc, ok := integer(req(o, "accuracyM", "fix.accuracyM"))
	if !ok {
		bad("fix.accuracyM", "wrong_type")
	}
	if lat < -90 || lat > 90 {
		bad("fix.lat", "out_of_range")
	}
	if lon < -180 || lon > 180 {
		bad("fix.lon", "out_of_range")
	}
	if acc < 0 || acc > FixAccuracyMaxM {
		bad("fix.accuracyM", "out_of_range")
	}
	return &Fix{Lat: lat, Lon: lon, AccuracyM: acc}
}

func checkPosition(v any, placePos [2]float64) *Position {
	o, ok := isObj(v)
	if !ok {
		bad("position", "wrong_type")
	}
	lat := Round5(reqNumber(o, "lat", "position.lat"))
	lon := Round5(reqNumber(o, "lon", "position.lon"))
	if lat < LatMin || lat > LatMax {
		bad("position.lat", "out_of_range")
	}
	if lon < LonMin || lon > LonMax {
		bad("position.lon", "out_of_range")
	}
	method := oneOf(reqString(o, "method", "position.method"), Methods, "position.method")
	acc := optInt(o, "accuracyM", "position.accuracyM")
	if method == "gps" {
		if acc == nil {
			bad("position.accuracyM", "accuracy_required")
		}
		if *acc < 1 || *acc > 50 {
			bad("position.accuracyM", "out_of_range")
		}
	} else if acc != nil {
		bad("position.accuracyM", "accuracy_not_allowed")
	}
	moved := DistanceM(placePos, [2]float64{lat, lon})
	if moved < MinMoveM {
		bad("position", "move_too_small")
	}
	if moved > MaxMoveM {
		bad("position", "move_too_far")
	}
	return &Position{Lat: lat, Lon: lon, Method: method, AccuracyM: acc}
}

func checkDetails(v any) []Detail {
	arr, ok := v.([]any)
	if !ok {
		bad("details", "wrong_type")
	}
	if len(arr) > 5 {
		bad("details", "too_many")
	}
	seen := map[string]bool{}
	others := 0
	out := []Detail{}
	for i, x := range arr {
		base := "details." + strconv.Itoa(i)
		d, ok := isObj(x)
		if !ok {
			bad(base, "wrong_type")
		}
		field := oneOf(reqString(d, "field", base+".field"), DetailFields, base+".field")
		if field == "other" {
			others++
			if others > 2 {
				bad(base+".field", "duplicate")
			}
		} else {
			if seen[field] {
				bad(base+".field", "duplicate")
			}
			seen[field] = true
		}
		text := CleanText(reqString(d, "text", base+".text"))
		n := utf8.RuneCountInString(text)
		if n > 200 || (n < 1 && field != "position") {
			bad(base+".text", "bad_length")
		}
		if hasControl(text, false) {
			bad(base+".text", "control_char")
		}
		out = append(out, Detail{Field: field, Text: text})
	}
	return out
}

// Parts lists the reviewable parts present, in the order position, gone, access, detail:n, note.
func (r *Report) Parts() []string {
	var out []string
	if r.Position != nil {
		out = append(out, "position")
	}
	if r.Gone {
		out = append(out, "gone")
	}
	if r.Access != nil {
		out = append(out, "access")
	}
	for i := range r.Details {
		out = append(out, "detail:"+strconv.Itoa(i))
	}
	if r.Note != nil {
		out = append(out, "note")
	}
	return out
}

// Text flags (a hint for the reviewer; design server.md section 9).
const (
	FlagURL   = 1
	FlagEmail = 2
	FlagPhone = 4
)

var (
	urlFlagRE   = regexp.MustCompile(`https?://|www\.`)
	emailFlagRE = regexp.MustCompile(`[^\s@]+@[^\s@]+\.[^\s@]+`)
	phoneRunRE  = regexp.MustCompile(`\+?[0-9][0-9 \-()]*`)
)

// TextFlags looks for a web address, an email address and a phone number (seven or more digits ignoring spaces,
// dashes, brackets and a leading plus).
func TextFlags(text string) int {
	f := 0
	if urlFlagRE.MatchString(text) {
		f |= FlagURL
	}
	if emailFlagRE.MatchString(text) {
		f |= FlagEmail
	}
	for _, run := range phoneRunRE.FindAllString(text, -1) {
		n := 0
		for _, c := range run {
			if c >= '0' && c <= '9' {
				n++
			}
		}
		if n >= 7 {
			f |= FlagPhone
			break
		}
	}
	return f
}

// Flags is TextFlags over the note and every detail text.
func (r *Report) Flags() int {
	f := 0
	if r.Note != nil {
		f |= TextFlags(*r.Note)
	}
	for _, d := range r.Details {
		f |= TextFlags(d.Text)
	}
	return f
}

// FlagNames turns flag bits into the names of api.md (url, email, phone).
func FlagNames(f int) []string {
	out := []string{}
	if f&FlagURL != 0 {
		out = append(out, "url")
	}
	if f&FlagEmail != 0 {
		out = append(out, "email")
	}
	if f&FlagPhone != 0 {
		out = append(out, "phone")
	}
	return out
}

// Hash is the SHA-256 of the canonical form: the content hash the idempotency check compares.
func (r *Report) Hash() []byte {
	s := sha256.Sum256(Canonical(r))
	return s[:]
}
