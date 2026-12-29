package review

import (
	"context"
	"fmt"
	"math"
	"sort"

	"interestingrocks/internal/reports"
	"interestingrocks/internal/store"
)

// Where the phone was (api.md 8.0.4, decision I-31). A report's fix is evidence for the reviewer only: it is shown on
// the review pages and in the E22 queue as a distance and compass direction from the place's pin, and a place's
// found-it fixes are gathered so the reviewer can see whether they agree with the pin. Nothing here is public.

// FixesShown is the most found-it positions the page lists for one place (all of them are counted).
const FixesShown = 20

// FixView is a fix as the reviewer sees it: the position, its accuracy, and its distance (whole metres) and initial
// compass bearing (whole degrees, 0 north, 90 east) from the pin.
type FixView struct {
	Lat       float64 `json:"lat"`
	Lon       float64 `json:"lon"`
	AccuracyM int64   `json:"accuracyM"`
	DistanceM int64   `json:"distanceM"`
	Bearing   int     `json:"bearing"`
}

// ViewFix places a fix relative to a pin.
func ViewFix(pin [2]float64, f reports.StoredFix) FixView {
	to := [2]float64{f.Lat, f.Lon}
	return FixView{Lat: f.Lat, Lon: f.Lon, AccuracyM: f.AccuracyM, DistanceM: int64(math.Round(reports.DistanceM(pin, to))), Bearing: Bearing(pin, to)}
}

// Bearing is the initial great-circle bearing from a to b in whole degrees, 0 to 359 (0 when they are the same point).
func Bearing(a, b [2]float64) int {
	const rad = math.Pi / 180
	y := math.Sin((b[1]-a[1])*rad) * math.Cos(b[0]*rad)
	x := math.Cos(a[0]*rad)*math.Sin(b[0]*rad) - math.Sin(a[0]*rad)*math.Cos(b[0]*rad)*math.Cos((b[1]-a[1])*rad)
	if x == 0 && y == 0 {
		return 0
	}
	d := int(math.Round(math.Atan2(y, x)/rad+360)) % 360
	return d
}

// Compass is the nearest of the eight points for a bearing: n, ne, e, se, s, sw, w, nw.
func Compass(bearing int) string {
	points := [8]string{"n", "ne", "e", "se", "s", "sw", "w", "nw"}
	b := ((bearing % 360) + 360) % 360
	return points[int(math.Floor((float64(b)+22.5)/45))%8]
}

// Agrees is true when the fix is within its own accuracy plus AgreeWithinM of the pin: the phone could have been
// standing at the pin.
func (v FixView) Agrees() bool { return v.DistanceM <= v.AccuracyM+AgreeWithinM }

// DatedFix is one found-it fix with the day of the visit.
type DatedFix struct {
	FixView
	Day string
}

// PlaceFixes is the found-it fixes of one place, one for each account (its newest): the newest FixesShown, the
// count of all, how many agree with the pin, and their middle (the median latitude and the median longitude) seen
// from the pin. Middle is nil with none. PinFromPhones is true when the pin is not ours but the middle of the pins
// these reports' phones showed (no places database).
type PlaceFixes struct {
	Fixes         []DatedFix
	N             int
	Agree         int
	Middle        *FixView
	PinFromPhones bool
}

// FixesRead is the most found-it fixes read for one place: the newest report of each account, the newest accounts
// first (security review F250). FixesScan is the most of the place's newest reports looked at to find them.
const (
	FixesRead = 200
	FixesScan = 2000
)

// placeFixesSQL reads the newest found-it fix of each account for one place, newest first, from active reports of
// accounts that are neither muted nor sandbox and count as people (old enough, or reviewers: counts). Arguments: ?1
// place id, ?2 the most to read, ?3 and ?6 as counts, ?4 the most reports to look at.
const placeFixesSQL = `WITH f AS (SELECT r.seq, r.day, r.user_id, json_extract(r.body, '$.fix.lat') AS lat, json_extract(r.body, '$.fix.lon') AS lon,
	  coalesce(json_extract(r.body, '$.fix.accuracyM'), 0) AS acc, json_extract(r.body, '$.place.pos[0]') AS plat, json_extract(r.body, '$.place.pos[1]') AS plon
	  FROM reports r JOIN users u ON u.id = r.user_id
	  WHERE r.place_id = ?1 AND r.status = 'active' AND r.outcome = 'found' AND u.muted_at IS NULL AND u.sandbox = 0 AND ` + counts + `
	  ORDER BY r.seq DESC LIMIT ?4),
	g AS (SELECT *, row_number() OVER (PARTITION BY user_id ORDER BY seq DESC) AS n FROM f WHERE lat IS NOT NULL AND lon IS NOT NULL)
	SELECT day, lat, lon, acc, coalesce(plat, 0), coalesce(plon, 0) FROM g WHERE n = 1 ORDER BY seq DESC LIMIT ?2`

func init() {
	store.RegisterQuery("review.place_fixes", placeFixesSQL)
}

// LoadPlaceFixes gathers a place's found-it fixes, measured from pin: the place's position in our own data. With pin
// nil (no places database) they are measured from the middle of the pins their own reports showed, never from one
// report's pin, which its sender chose (security review F263).
func LoadPlaceFixes(ctx context.Context, db *store.DB, trust Trust, placeID string, pin *[2]float64) (PlaceFixes, error) {
	cutoff, exempt := trust.args()
	rows, err := db.R.QueryContext(ctx, placeFixesSQL, placeID, FixesRead, cutoff, FixesScan, nil, exempt)
	if err != nil {
		return PlaceFixes{}, fmt.Errorf("place fixes: %w", err)
	}
	defer rows.Close()
	type read struct {
		day string
		fix reports.StoredFix
		pin [2]float64
	}
	var all []read
	for rows.Next() {
		var x read
		if err := rows.Scan(&x.day, &x.fix.Lat, &x.fix.Lon, &x.fix.AccuracyM, &x.pin[0], &x.pin[1]); err != nil {
			return PlaceFixes{}, fmt.Errorf("place fixes: %w", err)
		}
		all = append(all, x)
	}
	if err := rows.Err(); err != nil {
		return PlaceFixes{}, fmt.Errorf("place fixes: %w", err)
	}
	var out PlaceFixes
	if len(all) == 0 {
		return out, nil
	}
	var lats, lons []float64
	if pin == nil {
		for _, x := range all {
			lats, lons = append(lats, x.pin[0]), append(lons, x.pin[1])
		}
		pin = &[2]float64{median(lats), median(lons)}
		out.PinFromPhones = true
		lats, lons = lats[:0], lons[:0]
	}
	for _, x := range all {
		v := ViewFix(*pin, x.fix)
		out.N++
		if v.Agrees() {
			out.Agree++
		}
		if len(out.Fixes) < FixesShown {
			out.Fixes = append(out.Fixes, DatedFix{FixView: v, Day: x.day})
		}
		lats = append(lats, x.fix.Lat)
		lons = append(lons, x.fix.Lon)
	}
	m := ViewFix(*pin, reports.StoredFix{Lat: reports.Round5(median(lats)), Lon: reports.Round5(median(lons))})
	out.Middle = &m
	return out, nil
}

func median(xs []float64) float64 {
	s := append([]float64(nil), xs...)
	sort.Float64s(s)
	n := len(s)
	if n%2 == 1 {
		return s[n/2]
	}
	return (s[n/2-1] + s[n/2]) / 2
}
