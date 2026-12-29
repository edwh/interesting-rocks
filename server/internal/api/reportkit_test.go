package api_test

import (
	"encoding/json"
	"fmt"
	"testing"

	"interestingrocks/internal/review"
	"interestingrocks/internal/status"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

// anyAge lets a test's brand-new accounts count in the status at once: the test is about the roll-up, not the
// 48-hour MinAccountAge (decisions.md I-08 revised). SV-ROLL-15 pins the production value and SV-STAT-12 reads it
// with no override at 1, 47 and 49 hours; SV-STAT-07 and SV-ROLL-01 set their own. The review pages apply the same age
// to the accounts they count as other people and as finders (decision I-80); SV-REV-30 and SV-FIX-20 read it.
func anyAge(t *testing.T) {
	t.Cleanup(status.SetMinAccountAgeForTest(0))
	t.Cleanup(review.SetMinAccountAgeForTest(0))
}

// rep is a report under construction for the report, status, review and export tests.
type rep map[string]any

var rkSerial = 0

// newRep makes a valid report for a place: found at the place today (the harness's day, 2026-12-08), with a fresh
// UUIDv7 id whose time is the harness's start.
func rkRep(place, layer string) rep {
	rkSerial++
	return rep{
		"v": 1, "id": fmt.Sprintf("01a25518-8500-7c3a-9d4e-%012x", rkSerial),
		"place":    map[string]any{"id": place, "layer": layer, "name": "Place " + place, "pos": []float64{51.5073, -0.1276}},
		"day":      "2026-12-08",
		"outcome":  "found",
		"presence": map[string]any{"band": "at", "distanceM": 25, "accuracyM": 10},
		"client":   map[string]any{"app": "1.0.0", "platform": "android"},
	}
}

func (r rep) with(kv ...any) rep {
	out := rep{}
	for k, v := range r {
		out[k] = v
	}
	for i := 0; i+1 < len(kv); i += 2 {
		k := kv[i].(string)
		if kv[i+1] == nil {
			delete(out, k)
		} else {
			out[k] = kv[i+1]
		}
	}
	return out
}

func (r rep) id() string { return r["id"].(string) }

// signedIn registers a device and signs it in to an account with this address.
func rkAccount(h *testutil.Harness, email string) testutil.Device {
	h.T.Helper()
	d := h.NewDevice()
	h.SignIn(d, email)
	return d
}

func rkPost(t *testing.T, h *testutil.Harness, d testutil.Device, r rep, want int) map[string]any {
	t.Helper()
	res := h.Do("POST", "/v1/reports", d.Token, map[string]any(r))
	if res.Status != want {
		t.Fatalf("POST report: %d %s, want %d", res.Status, res.Raw, want)
	}
	return res.JSON()
}

// statusOf is the E15 record of one place, or nil.
func rkStatus(t *testing.T, h *testutil.Harness, d testutil.Device, place string) map[string]any {
	t.Helper()
	res := h.Do("GET", "/v1/status?ids="+place, d.Token, nil)
	if res.Status != 200 {
		t.Fatalf("status: %d %s", res.Status, res.Raw)
	}
	list := res.JSON()["status"].([]any)
	if len(list) == 0 {
		return nil
	}
	return list[0].(map[string]any)
}

func rkJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func rkFixture(t *testing.T, rel string) map[string]any {
	var m map[string]any
	fixtures.JSON(t, rel, &m)
	return m
}
