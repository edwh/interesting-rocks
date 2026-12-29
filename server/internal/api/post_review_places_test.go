package api_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/testutil"
)

// New places are reviewed after they go out (decision I-92): from agreement version 3 a new place goes on the map
// with the next export unless it is refused; one sent under older words waits, as they promised.

var placeV3 = map[string]any{"version": 3, "atMs": 1796727000000}

// exportedPlaces is the ids of the places and of the removed places of the next export (a dry run).
func exportedPlaces(t *testing.T, h *testutil.Harness) (added, removed []string, abouts map[string]string) {
	t.Helper()
	var f struct {
		Places []struct {
			ID    string `json:"id"`
			About string `json:"about"`
		} `json:"places"`
		Removed []struct {
			ID string `json:"id"`
		} `json:"removed"`
	}
	if err := json.Unmarshal(exportDry(t, h), &f); err != nil {
		t.Fatal(err)
	}
	abouts = map[string]string{}
	for _, p := range f.Places {
		added = append(added, p.ID)
		abouts[p.ID] = p.About
	}
	for _, p := range f.Removed {
		removed = append(removed, p.ID)
	}
	return added, removed, abouts
}

func TestPostReviewPlaces(t *testing.T) {
	t.Run("SV-POSTREV-11 a new place under agreement 3 goes out with the next export before review, with its note and arrival day, and its sender is told so; under agreement 2, or with no layer, or from a muted account, it waits [REQ-23]", func(t *testing.T) {
		h, rv := placeReviewHarness(t)
		a, m := rkAccount(h, alice), rkAccount(h, "mallory@example.org")
		proposed(t, h, a, 1, "name", "Harbour wall plaque", "agreement", placeV3)
		proposed(t, h, a, 2, "name", "Old words milestone", "agreement", map[string]any{"version": 2, "atMs": 1796727000000})
		proposed(t, h, a, 3, "name", "Not sure what it is", "layer", nil, "agreement", placeV3)
		proposed(t, h, m, 4, "name", "Muted person's stone", "agreement", placeV3)
		h.MustExec("UPDATE users SET muted_at = 1 WHERE email = ?", "mallory@example.org")
		added, _, abouts := exportedPlaces(t, h)
		if len(added) != 1 || added[0] != "ir-"+placeID(1) || !strings.HasPrefix(abouts[added[0]], "Brass plaque") {
			t.Fatalf("export %v %v", added, abouts)
		}
		states := map[string]string{}
		for _, x := range myPlaces(t, h, a.Token) {
			p := x.(map[string]any)
			states[p["id"].(string)] = p["state"].(string)
		}
		if states[placeID(1)] != "shown" || states[placeID(2)] != "pending" || states[placeID(3)] != "pending" {
			t.Fatalf("own states %v", states)
		}
		// the review page says which goes out and which waits
		c := reviewSession(t, h, owner)
		p := string(h.Do("GET", "/review/places", "", nil, cookie(c)).Raw)
		for _, want := range []string{"Goes on the map for everyone with the next update, unless you refuse it.", "Waits for you: sent under the old rules, or without a layer."} {
			if !strings.Contains(p, want) {
				t.Errorf("/review/places lacks %q", want)
			}
		}
		_ = rv
	})

	t.Run("SV-POSTREV-12 once out, refusing it takes it off the map with the next export; accepting it writes it again with the accepted values; it never expires [REQ-23]", func(t *testing.T) {
		h, rv := placeReviewHarness(t)
		a := rkAccount(h, alice)
		proposed(t, h, a, 1, "name", "Harbour wall plaque", "agreement", placeV3)
		proposed(t, h, a, 2, "name", "Lifeboat bell", "agreement", placeV3)
		proposed(t, h, a, 3, "name", "Old words milestone", "agreement", map[string]any{"version": 2, "atMs": 1796727000000})
		exportTo(t, h, t.TempDir()+"/one.json")
		i1, i2 := itemOf(t, h, rv, 1, "pending"), itemOf(t, h, rv, 2, "pending")
		if i1 == "" || i2 == "" {
			t.Fatal("exported places are no longer waiting for review")
		}
		decidePlace(t, h, rv, map[string]any{"item": i1, "decision": "reject", "reason": "rules"})
		decidePlace(t, h, rv, map[string]any{"item": i2, "decision": "accept", "name": "Lifeboat station bell"})
		added, removed, _ := exportedPlaces(t, h)
		if len(added) != 1 || added[0] != "ir-"+placeID(2) || !strings.Contains(string(exportDry(t, h)), "Lifeboat station bell") || len(removed) != 1 || removed[0] != "ir-"+placeID(1) {
			t.Fatalf("after the decisions: added %v removed %v", added, removed)
		}
		h.Clock.Advance(91 * 24 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if h.SQLInt("SELECT count(*) FROM proposals WHERE state = 'expired'") != 1 {
			t.Fatal("only the place under the old words should expire")
		}
	})

	t.Run("SV-POSTREV-13 with SHOW_OLD_UNCHECKED a new place under the older words goes out too [REQ-23]", func(t *testing.T) {
		h, _ := placeReviewHarness(t, testutil.WithEnv(map[string]string{"SHOW_OLD_UNCHECKED": "1"}))
		a := rkAccount(h, alice)
		proposed(t, h, a, 1, "name", "Old words milestone", "agreement", map[string]any{"version": 2, "atMs": 1796727000000})
		if added, _, _ := exportedPlaces(t, h); len(added) != 1 {
			t.Fatalf("export %v", added)
		}
	})
}
