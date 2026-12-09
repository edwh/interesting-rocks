package review

import (
	"testing"

	"interestingrocks/internal/reports"
)

func TestFixView(t *testing.T) {
	t.Run("SV-FIX-10 the compass point is the nearest of eight, with the boundaries half way between [REQ-10]", func(t *testing.T) {
		cases := map[int]string{0: "n", 22: "n", 23: "ne", 45: "ne", 67: "ne", 68: "e", 90: "e", 135: "se", 180: "s", 225: "sw", 270: "w", 315: "nw", 337: "nw", 338: "n", 359: "n", 360: "n", -45: "nw"}
		for b, want := range cases {
			if got := Compass(b); got != want {
				t.Errorf("Compass(%d) = %s, want %s", b, got, want)
			}
		}
	})

	t.Run("SV-FIX-11 distance and bearing from the pin; the same point is 0 m bearing 0 [REQ-10]", func(t *testing.T) {
		pin := [2]float64{51.5073, -0.1276}
		cases := []struct {
			fix      reports.StoredFix
			distance int64
			bearing  int
		}{
			{reports.StoredFix{Lat: 51.50741, Lon: -0.12771, AccuracyM: 8}, 14, 328},
			{reports.StoredFix{Lat: 51.5083, Lon: -0.1276}, 111, 0},
			{reports.StoredFix{Lat: 51.5073, Lon: -0.12601}, 110, 90},
			{reports.StoredFix{Lat: 51.5063, Lon: -0.1276}, 111, 180},
			{reports.StoredFix{Lat: 51.5073, Lon: -0.1276}, 0, 0},
		}
		for _, c := range cases {
			v := ViewFix(pin, c.fix)
			if v.DistanceM != c.distance || v.Bearing != c.bearing {
				t.Errorf("%+v: %d m %d degrees, want %d m %d", c.fix, v.DistanceM, v.Bearing, c.distance, c.bearing)
			}
		}
	})

	t.Run("SV-FIX-12 a fix agrees with the pin within its accuracy plus 30 m, and not beyond [REQ-10]", func(t *testing.T) {
		if !(FixView{DistanceM: 38, AccuracyM: 8}).Agrees() || (FixView{DistanceM: 39, AccuracyM: 8}).Agrees() {
			t.Fatal("the edge of agreement is wrong")
		}
	})
}
