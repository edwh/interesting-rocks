// Package places is proposing a new place (docs/app/design/new-places.md, decisions I-32 and I-44 to I-46): the
// proposal record's checks (E39), the proposals store, the limits, removal and release, review and the export of
// accepted places. Its handlers are api/places.go and api/place_review.go; with PLACES_ENABLED empty they are not
// registered.
package places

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

	"interestingrocks/internal/reports"
)

// OpenLayers are the layers a person may propose a place into, in the data's order; ClosedLayers the others. Both
// are core/fixtures/places/open-layers.json (a test holds them to it). The reviewer may accept into any of them.
var (
	OpenLayers   = []string{"artwork", "prehistoric", "wells", "greenman", "follies", "milestones", "trees", "caves", "rocks", "plaques", "warmemorials", "ghostsigns", "museums"}
	ClosedLayers = []string{"goldsworthy", "gormley", "landart", "writers", "listed", "boundarystones", "waysidecrosses", "tollhouses"}
)

// IsOpen is true for a layer open to proposals.
func IsOpen(layer string) bool {
	for _, l := range OpenLayers {
		if l == layer {
			return true
		}
	}
	return false
}

// IsLayer is true for any layer of the map, open or closed: what the reviewer may accept into.
func IsLayer(layer string) bool {
	if IsOpen(layer) {
		return true
	}
	for _, l := range ClosedLayers {
		if l == layer {
			return true
		}
	}
	return false
}

// Fold is a name as the duplicate rule compares it (section 4.4): lower case, letters and digits only.
func Fold(name string) string {
	var b strings.Builder
	for _, c := range reports.NFC(name) {
		if unicode.IsLetter(c) || unicode.IsDigit(c) {
			b.WriteRune(unicode.ToLower(c))
		}
	}
	return b.String()
}

// The record's limits (section 2 and 4.2).
const (
	NameMin, NameMax   = 2, 120
	NoteMin, NoteMax   = 10, 500
	NoteMaxLines       = 8
	NearbyMax          = 5
	NearbyMaxM         = 150
	GPSAccuracyMaxM    = 50
	MaxRecordBytes     = 16 << 10
	dayMs              = 86400000
	maxDayAgo          = 400
	nearbyNameMax      = 200
	clientAppMaxLength = 20
)

// Pos is where the place is: 5 decimals, method gps (with its accuracy) or map.
type Pos struct {
	Lat, Lon  float64
	Method    string
	AccuracyM *int64
}

// Near is one place the phone showed as already on the map nearby.
type Near struct {
	ID, Name, Layer string
	DistM           int64
}

// Record is a validated proposal (E39): known fields only, texts in NFC and trimmed, positions at 5 decimals, with
// its canonical text and that text's SHA-256 (the idempotency check).
type Record struct {
	ID          string
	Layer       *string // nil: "I am not sure"
	Name, Note  string
	Pos         Pos
	Fix         *reports.Fix
	Day         string
	Nearby      []Near
	DataVersion *string
	Agreement   int64
	AgreedAtMs  int64
	ClientApp   string
	ClientPlat  string
	Canonical   []byte
	Hash        [32]byte
}

// PlaceID is the permanent id of the place: "ir-" and the client id (decision I-46).
func (r *Record) PlaceID() string { return PlaceIDOf(r.ID) }

// PlaceIDOf is the place id of a proposal's client id.
func PlaceIDOf(id string) string { return "ir-" + id }

var (
	uuid7RE       = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	dataVersionRE = regexp.MustCompile(`^[A-Za-z0-9._-]{1,40}$`)
	semverRE      = regexp.MustCompile(`^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$`)
)

// IsID is true for a proposal's client id: a lower-case UUIDv7.
func IsID(s string) bool { return uuid7RE.MatchString(s) }

type failure struct{ f reports.Fault }

func bad(field, reason string) {
	if reason == "missing" || reason == "wrong_type" {
		panic(failure{reports.Fault{Status: 400, Code: "bad_request", Field: field, Reason: reason}})
	}
	panic(failure{reports.Fault{Status: 422, Code: "invalid", Field: field, Reason: reason}})
}

type obj = map[string]any

// ValidateRecord decodes and checks a proposal at now, with agreement the version of the place agreement in force
// (PLACE_AGREEMENT). The order of the checks and every rule are those of core/fixtures/places/proposals.json's about
// (which the app's tests read too): v, id, layer, name, note, pos, fix, day, nearby, dataVersion, agreement, client;
// the first failure is the answer. A missing field or a wrong JSON type is 400 bad_request; a bad value 422 invalid;
// an agreement other than the one in force 422 agreement_outdated, reason bad_value.
func ValidateRecord(raw []byte, now time.Time, agreement int64) (r *Record, fault *reports.Fault) {
	return ValidateRecordFrom(raw, now, agreement, agreement)
}

// NotePublicFrom is the first version of the place agreement that says the sender's note is published with the place
// (the owner, 10 December 2026: "Note when adding will be public, may be edited"). Under version 1 the phone said the
// note itself would never be published, so a proposal sent under it keeps that promise (review page, SV-PLACE-16).
const NotePublicFrom = 2

// ValidateRecordFrom is ValidateRecord for a server that still takes older agreements: any version from oldest
// (PLACE_AGREEMENT_MIN) to inForce (PLACE_AGREEMENT) is accepted and kept with the proposal, so that a phone on an
// older app, which can only show the rules it was built with, is not locked out; anything else is 422
// agreement_outdated as before.
func ValidateRecordFrom(raw []byte, now time.Time, oldest, inForce int64) (r *Record, fault *reports.Fault) {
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
	r = check(v, now.UnixMilli(), oldest, inForce)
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

func floorDiv(a, b int64) int64 {
	q := a / b
	if (a%b != 0) && ((a < 0) != (b < 0)) {
		q--
	}
	return q
}

// NameOK is the name's rule after cleaning (section 2): no control character (control_char), 2 to 120 code points
// (bad_length), at least one letter and none of "://", "@" and "www." in any case (bad_format). The reviewer's
// corrected name is held to it too. It returns the reason, or "" when the name is good.
func NameOK(name string) string {
	if reports.HasControl(name, false) {
		return "control_char"
	}
	if n := utf8.RuneCountInString(name); n < NameMin || n > NameMax {
		return "bad_length"
	}
	letter := false
	for _, c := range name {
		if unicode.IsLetter(c) {
			letter = true
			break
		}
	}
	if !letter || strings.Contains(name, "://") || strings.Contains(name, "@") || strings.Contains(strings.ToLower(name), "www.") {
		return "bad_format"
	}
	return ""
}

func check(input any, nowMs, oldest, inForce int64) *Record {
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

	if v, ok := o["layer"]; ok {
		s, ok := v.(string)
		if !ok {
			bad("layer", "wrong_type")
		}
		if !IsOpen(s) {
			bad("layer", "layer_closed")
		}
		r.Layer = &s
	}

	r.Name = reports.CleanText(reqString(o, "name", "name"))
	if reason := NameOK(r.Name); reason != "" {
		bad("name", reason)
	}

	r.Note = reports.CleanText(reqString(o, "note", "note"))
	if reports.HasControl(r.Note, true) {
		bad("note", "control_char")
	}
	if strings.Count(r.Note, "\n") > NoteMaxLines {
		bad("note", "too_many_lines")
	}
	if n := utf8.RuneCountInString(r.Note); n < NoteMin || n > NoteMax {
		bad("note", "bad_length")
	}

	r.Pos = checkPos(req(o, "pos", "pos"))

	if v, ok := o["fix"]; ok {
		if r.Pos.Method != "map" {
			bad("fix", "part_not_allowed")
		}
		r.Fix = checkFix(v)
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

	list, ok := req(o, "nearby", "nearby").([]any)
	if !ok {
		bad("nearby", "wrong_type")
	}
	if len(list) > NearbyMax {
		bad("nearby", "too_many")
	}
	r.Nearby = []Near{}
	for i, x := range list {
		base := "nearby." + strconv.Itoa(i)
		e, ok := x.(map[string]any)
		if !ok {
			bad(base, "wrong_type")
		}
		var n Near
		n.ID = reqString(e, "id", base+".id")
		if !reports.PlaceIDRE.MatchString(n.ID) {
			bad(base+".id", "bad_format")
		}
		n.Name = reports.CleanText(reqString(e, "name", base+".name"))
		if l := utf8.RuneCountInString(n.Name); l < 1 || l > nearbyNameMax {
			bad(base+".name", "bad_length")
		}
		if reports.HasControl(n.Name, false) {
			bad(base+".name", "control_char")
		}
		n.Layer = reqString(e, "layer", base+".layer")
		if !reports.LayerRE.MatchString(n.Layer) {
			bad(base+".layer", "bad_format")
		}
		n.DistM = reqInt(e, "distM", base+".distM")
		if n.DistM < 0 || n.DistM > NearbyMaxM {
			bad(base+".distM", "out_of_range")
		}
		r.Nearby = append(r.Nearby, n)
	}

	if v, ok := o["dataVersion"]; ok {
		s, ok := v.(string)
		if !ok {
			bad("dataVersion", "wrong_type")
		}
		if !dataVersionRE.MatchString(s) {
			bad("dataVersion", "bad_format")
		}
		r.DataVersion = &s
	}

	a := reqObj(o, "agreement", "agreement")
	r.Agreement = reqInt(a, "version", "agreement.version")
	if r.Agreement < oldest || r.Agreement > inForce {
		panic(failure{reports.Fault{Status: 422, Code: "agreement_outdated", Field: "agreement.version", Reason: "bad_value"}})
	}
	// Any positive time: a phone with a wrong clock must not be locked out.
	r.AgreedAtMs = reqInt(a, "atMs", "agreement.atMs")
	if r.AgreedAtMs < 1 {
		bad("agreement.atMs", "out_of_range")
	}

	c := reqObj(o, "client", "client")
	r.ClientApp = reqString(c, "app", "client.app")
	if len(r.ClientApp) > clientAppMaxLength || !semverRE.MatchString(r.ClientApp) {
		bad("client.app", "bad_format")
	}
	r.ClientPlat = reqString(c, "platform", "client.platform")
	if r.ClientPlat != "android" && r.ClientPlat != "ios" && r.ClientPlat != "web" {
		bad("client.platform", "bad_value")
	}
	return r
}

// checkPos is the position by a report's rules: the types of lat, lon, method and accuracyM first, then lat and lon
// rounded to 5 decimals inside the box, method gps or map, the accuracy required (1 to 50) for gps and absent for map.
func checkPos(v any) Pos {
	o, ok := v.(map[string]any)
	if !ok {
		bad("pos", "wrong_type")
	}
	p := Pos{Lat: reports.Round5(reqNumber(o, "lat", "pos.lat")), Lon: reports.Round5(reqNumber(o, "lon", "pos.lon"))}
	p.Method = reqString(o, "method", "pos.method")
	if a, ok := o["accuracyM"]; ok {
		n, ok := integer(a)
		if !ok {
			bad("pos.accuracyM", "wrong_type")
		}
		p.AccuracyM = &n
	}
	if p.Lat < reports.LatMin || p.Lat > reports.LatMax {
		bad("pos.lat", "out_of_range")
	}
	if p.Lon < reports.LonMin || p.Lon > reports.LonMax {
		bad("pos.lon", "out_of_range")
	}
	switch p.Method {
	case "gps":
		if p.AccuracyM == nil {
			bad("pos.accuracyM", "accuracy_required")
		}
		if *p.AccuracyM < 1 || *p.AccuracyM > GPSAccuracyMaxM {
			bad("pos.accuracyM", "out_of_range")
		}
	case "map":
		if p.AccuracyM != nil {
			bad("pos.accuracyM", "accuracy_not_allowed")
		}
	default:
		bad("pos.method", "bad_value")
	}
	return p
}

// checkFix is api.md 8.0.4, a report's fix: the types of lat, lon and accuracyM, then lat -90 to 90 and lon -180 to
// 180 after rounding, accuracy 0 to 100.
func checkFix(v any) *reports.Fix {
	o, ok := v.(map[string]any)
	if !ok {
		bad("fix", "wrong_type")
	}
	lat := reports.Round5(reqNumber(o, "lat", "fix.lat"))
	lon := reports.Round5(reqNumber(o, "lon", "fix.lon"))
	acc := reqInt(o, "accuracyM", "fix.accuracyM")
	if lat < -90 || lat > 90 {
		bad("fix.lat", "out_of_range")
	}
	if lon < -180 || lon > 180 {
		bad("fix.lon", "out_of_range")
	}
	if acc < 0 || acc > reports.FixAccuracyMaxM {
		bad("fix.accuracyM", "out_of_range")
	}
	return &reports.Fix{Lat: lat, Lon: lon, AccuracyM: acc}
}

// tree is the record as nested maps for its canonical text: known fields only; an absent layer, fix or dataVersion
// stays absent; nearby is always there, in the order sent.
func (r *Record) tree() map[string]any {
	pos := map[string]any{"lat": r.Pos.Lat, "lon": r.Pos.Lon, "method": r.Pos.Method}
	if r.Pos.AccuracyM != nil {
		pos["accuracyM"] = *r.Pos.AccuracyM
	}
	near := make([]any, len(r.Nearby))
	for i, n := range r.Nearby {
		near[i] = map[string]any{"id": n.ID, "name": n.Name, "layer": n.Layer, "distM": n.DistM}
	}
	m := map[string]any{
		"v": int64(1), "id": r.ID, "name": r.Name, "note": r.Note, "pos": pos, "day": r.Day, "nearby": near,
		"agreement": map[string]any{"version": r.Agreement, "atMs": r.AgreedAtMs},
		"client":    map[string]any{"app": r.ClientApp, "platform": r.ClientPlat},
	}
	if r.Layer != nil {
		m["layer"] = *r.Layer
	}
	if r.Fix != nil {
		m["fix"] = map[string]any{"lat": r.Fix.Lat, "lon": r.Fix.Lon, "accuracyM": r.Fix.AccuracyM}
	}
	if r.DataVersion != nil {
		m["dataVersion"] = *r.DataVersion
	}
	return m
}
