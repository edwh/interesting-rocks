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

// PlaceFixes is the found-it fixes of one place: the newest FixesShown, the count of all, how many agree with the
// pin, and their middle (the median latitude and the median longitude) seen from the pin. Middle is nil with none.
type PlaceFixes struct {
	Fixes  []DatedFix
	N      int
	Agree  int
	Middle *FixView
}

// placeFixesSQL reads the found-it reports of one place that may carry a fix, newest first, from active reports of
// accounts that are neither muted nor sandbox (as the queue).
const placeFixesSQL = `SELECT r.day, r.body FROM reports r JOIN users u ON u.id = r.user_id
	WHERE r.place_id = ? AND r.layer = ? AND r.status = 'active' AND r.outcome = 'found' AND u.muted_at IS NULL AND u.sandbox = 0
	AND r.body LIKE '%"fix":{%' ORDER BY r.seq DESC`

func init() {
	store.RegisterQuery("review.place_fixes", placeFixesSQL)
}

// LoadPlaceFixes gathers a place's found-it fixes, measured from pin (the place's position on the report the
// reviewer is shown).
func LoadPlaceFixes(ctx context.Context, db *store.DB, placeID, layer string, pin [2]float64) (PlaceFixes, error) {
	rows, err := db.R.QueryContext(ctx, placeFixesSQL, placeID, layer)
	if err != nil {
		return PlaceFixes{}, fmt.Errorf("place fixes: %w", err)
	}
	defer rows.Close()
	var out PlaceFixes
	var lats, lons []float64
	for rows.Next() {
		var day, body string
		if err := rows.Scan(&day, &body); err != nil {
			return PlaceFixes{}, fmt.Errorf("place fixes: %w", err)
		}
		st, err := reports.ParseStored(body)
		if err != nil || st.Fix == nil {
			continue
		}
		v := ViewFix(pin, *st.Fix)
		out.N++
		if v.Agrees() {
			out.Agree++
		}
		if len(out.Fixes) < FixesShown {
			out.Fixes = append(out.Fixes, DatedFix{FixView: v, Day: day})
		}
		lats = append(lats, st.Fix.Lat)
		lons = append(lons, st.Fix.Lon)
	}
	if err := rows.Err(); err != nil {
		return PlaceFixes{}, fmt.Errorf("place fixes: %w", err)
	}
	if out.N > 0 {
		m := ViewFix(pin, reports.StoredFix{Lat: reports.Round5(median(lats)), Lon: reports.Round5(median(lons))})
		out.Middle = &m
	}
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
