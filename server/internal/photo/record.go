package photo

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"io"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"interestingrocks/internal/reports"
)

// Place is the snapshot of the place the photo was sent for.
type Place struct {
	ID, Layer, Name string
	Pos             [2]float64
}

// Pos is where the photo was taken (section 5): 5 decimals; AccuracyM is required from the phone and optional from
// the file. It is never public.
type Pos struct {
	Lat, Lon  float64
	AccuracyM *int64
	From      string
}

// Record is a validated upload record (E29): known fields only, strings in NFC and trimmed, positions at 5 decimals.
type Record struct {
	ID         string
	Place      Place
	Report     *string
	TakenDay   string
	Source     string
	Pos        *Pos
	Credit     string
	Licence    string
	Agreement  int64
	AgreedAtMs int64
	SHA256     [32]byte
	Bytes      int64
}

// The values of the record.
var (
	Sources  = []string{"camera", "library"}
	PosFroms = []string{"phone", "file"}
)

// Licence is the one licence a photo is sent under (I-42).
const Licence = "CC-BY-SA-4.0"

// The credit's length in code points.
const (
	CreditMin = 2
	CreditMax = 40
)

const (
	dayMs     = 86400000
	maxDayAgo = 400 // the report model's oldest day
)

var (
	uuid7RE  = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	sha256RE = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

type failure struct{ f reports.Fault }

func bad(field, reason string) {
	if reason == "missing" || reason == "wrong_type" {
		panic(failure{reports.Fault{Status: 400, Code: "bad_request", Field: field, Reason: reason}})
	}
	panic(failure{reports.Fault{Status: 422, Code: "invalid", Field: field, Reason: reason}})
}

type obj = map[string]any

// ValidateRecord decodes and checks an upload record at now, with agreement the version of the photo agreement in
// force (PHOTO_AGREEMENT). The checks run in this order and the first failure is the answer (the shared fixtures
// core/fixtures/photos/records.json, which the app's tests read too, hold every case): v, id, place (id, layer, name,
// pos: the report model's rules), report, takenDay (the report model's day rules), source, pos (then pos.from against
// the source), credit, licence, agreement, sha256, bytes. A missing field or a wrong JSON type is 400 bad_request; a
// bad value 422 invalid; an agreement outside oldest (the _MIN setting) to the one in force 422 agreement_outdated, reason bad_value.
func ValidateRecord(raw []byte, now time.Time, oldest, agreement int64) (r *Record, fault *reports.Fault) {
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
	return check(v, now.UnixMilli(), oldest, agreement), nil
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

func reqInt(o obj, key, path string) int64 {
	n, ok := integer(req(o, key, path))
	if !ok {
		bad(path, "wrong_type")
	}
	return n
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

func floorDiv(a, b int64) int64 {
	q := a / b
	if (a%b != 0) && ((a < 0) != (b < 0)) {
		q--
	}
	return q
}

func check(input any, nowMs int64, oldest, agreement int64) *Record {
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
	if n := utf8.RuneCountInString(r.Place.Name); n < 1 || n > 200 {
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

	if v, ok := o["report"]; ok {
		s, ok := v.(string)
		if !ok {
			bad("report", "wrong_type")
		}
		if !uuid7RE.MatchString(s) {
			bad("report", "bad_format")
		}
		r.Report = &s
	}

	r.TakenDay = reqString(o, "takenDay", "takenDay")
	dn, ok := reports.DayNumber(r.TakenDay)
	if !ok {
		bad("takenDay", "bad_format")
	}
	today := floorDiv(nowMs, dayMs)
	if dn < today-maxDayAgo {
		bad("takenDay", "too_old")
	}
	if dn > today+1 {
		bad("takenDay", "in_future")
	}

	r.Source = oneOf(reqString(o, "source", "source"), Sources, "source")

	if v, ok := o["pos"]; ok {
		r.Pos = checkPos(v)
		// A taken photo carries the phone's fix, a chosen one only its file's (photos.md 2, step 5).
		if want := map[string]string{"camera": "phone", "library": "file"}[r.Source]; r.Pos.From != want {
			bad("pos.from", "bad_value")
		}
	}

	r.Credit = reports.CleanText(reqString(o, "credit", "credit"))
	if n := utf8.RuneCountInString(r.Credit); n < CreditMin || n > CreditMax {
		bad("credit", "bad_length")
	}
	if !CreditOK(r.Credit) {
		bad("credit", "bad_format")
	}

	r.Licence = reqString(o, "licence", "licence")
	if r.Licence != Licence {
		bad("licence", "bad_value")
	}

	a := reqObj(o, "agreement", "agreement")
	r.Agreement = reqInt(a, "version", "agreement.version")
	if r.Agreement < oldest || r.Agreement > agreement {
		panic(failure{reports.Fault{Status: 422, Code: "agreement_outdated", Field: "agreement.version", Reason: "bad_value"}})
	}
	// Any positive time: a phone with a wrong clock must not be locked out, and the row has its own time of arrival.
	r.AgreedAtMs = reqInt(a, "atMs", "agreement.atMs")
	if r.AgreedAtMs < 1 {
		bad("agreement.atMs", "out_of_range")
	}

	sum := reqString(o, "sha256", "sha256")
	if !sha256RE.MatchString(sum) {
		bad("sha256", "bad_format")
	}
	_, _ = hex.Decode(r.SHA256[:], []byte(sum))

	r.Bytes = reqInt(o, "bytes", "bytes")
	if r.Bytes < 1 || r.Bytes > MaxFileBytes { // a body that really is too large is still 413 (Spool)
		bad("bytes", "out_of_range")
	}
	return r
}

// checkPos is section 5: the types of lat, lon, accuracyM (optional, an integer) and from, then lat and lon rounded to
// 5 decimals within -90 to 90 and -180 to 180, from one of phone and file, accuracyM 0 to 100 and required from the
// phone (absent there: 400 missing, as any required field). The caller then checks from against the source.
func checkPos(v any) *Pos {
	o, ok := v.(map[string]any)
	if !ok {
		bad("pos", "wrong_type")
	}
	p := &Pos{
		Lat: reports.Round5(reqNumber(o, "lat", "pos.lat")),
		Lon: reports.Round5(reqNumber(o, "lon", "pos.lon")),
	}
	if a, ok := o["accuracyM"]; ok {
		n, ok := integer(a)
		if !ok {
			bad("pos.accuracyM", "wrong_type")
		}
		p.AccuracyM = &n
	}
	from := reqString(o, "from", "pos.from")
	if p.Lat < -90 || p.Lat > 90 {
		bad("pos.lat", "out_of_range")
	}
	if p.Lon < -180 || p.Lon > 180 {
		bad("pos.lon", "out_of_range")
	}
	p.From = oneOf(from, PosFroms, "pos.from")
	if p.AccuracyM == nil && p.From == "phone" {
		bad("pos.accuracyM", "missing")
	}
	if p.AccuracyM != nil && (*p.AccuracyM < 0 || *p.AccuracyM > reports.FixAccuracyMaxM) {
		bad("pos.accuracyM", "out_of_range")
	}
	return p
}

// CreditOK is the credit's character rule: letters (with their accents), digits, spaces and . - ' (and the typographic
// apostrophe ’, which phones type for '), and never an email or web address.
func CreditOK(s string) bool {
	for _, c := range s {
		switch {
		case unicode.IsLetter(c), unicode.IsDigit(c), unicode.Is(unicode.M, c):
		case c == ' ', c == '.', c == '-', c == '\'', c == '’':
		default:
			return false
		}
	}
	return !strings.Contains(s, "@") && !strings.Contains(s, "://")
}
