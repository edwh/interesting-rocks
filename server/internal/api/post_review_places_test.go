package api_test

import (
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/places"
	"interestingrocks/internal/testutil"
)

// New places are reviewed after they go on the map (decision I-92): from agreement version 3 a new place is in
// places-current at once unless refused; one sent under older words waits, as they promised. Nothing is marked as
// published until places-published says the data holds it.

var placeV3 = map[string]any{"version": 3, "atMs": 1796727000000}

func currentIDs(t *testing.T, h *testutil.Harness) (ids []string, abouts map[string]string) {
	t.Helper()
	abouts = map[string]string{}
	for _, p := range currentOf(t, h) {
		ids = append(ids, p.ID)
		abouts[p.ID] = p.About
	}
	return ids, abouts
}

func ownStates(t *testing.T, h *testutil.Harness, d testutil.Device) map[string]string {
	t.Helper()
	states := map[string]string{}
	for _, x := range myPlaces(t, h, d.Token) {
		p := x.(map[string]any)
		states[p["id"].(string)] = p["state"].(string)
	}
	return states
}

func TestPostReviewPlaces(t *testing.T) {
	t.Run("SV-POSTREV-11 a new place under agreement 3 is in places-current before review, with its note and arrival day, and its sender is told so; under agreement 2, or with no layer, or from a muted account, it waits [REQ-23]", func(t *testing.T) {
		h, _ := placeReviewHarness(t)
		a, m := rkAccount(h, alice), rkAccount(h, "mallory@example.org")
		proposed(t, h, a, 1, "name", "Harbour wall plaque", "agreement", placeV3)
		proposed(t, h, a, 2, "name", "Old words milestone", "agreement", map[string]any{"version": 2, "atMs": 1796727000000})
		proposed(t, h, a, 3, "name", "Not sure what it is", "layer", nil, "agreement", placeV3)
		proposed(t, h, m, 4, "name", "Muted person's stone", "agreement", placeV3)
		h.MustExec("UPDATE users SET muted_at = 1 WHERE email = ?", "mallory@example.org")
		ids, abouts := currentIDs(t, h)
		if len(ids) != 1 || ids[0] != "ir-"+placeID(1) || !strings.HasPrefix(abouts[ids[0]], "Brass plaque") {
			t.Fatalf("current %v %v", ids, abouts)
		}
		if s := ownStates(t, h, a); s[placeID(1)] != "shown" || s[placeID(2)] != "pending" || s[placeID(3)] != "pending" {
			t.Fatalf("own states %v", s)
		}
		c := reviewSession(t, h, owner)
		p := string(h.Do("GET", "/review/places", "", nil, cookie(c)).Raw)
		for _, want := range []string{"Goes on the map for everyone with the next update, unless you refuse it.", "Waits for you: sent under the old rules, or without a layer."} {
			if !strings.Contains(p, want) {
				t.Errorf("/review/places lacks %q", want)
			}
		}
	})

	t.Run("SV-POSTREV-12 once published, refusing it takes it out of places-current and the next published list removes it; accepting it with changes lists the new values; it never expires [REQ-23]", func(t *testing.T) {
		h, rv := placeReviewHarness(t)
		a := rkAccount(h, alice)
		proposed(t, h, a, 1, "name", "Harbour wall plaque", "agreement", placeV3)
		proposed(t, h, a, 2, "name", "Lifeboat bell", "agreement", placeV3)
		proposed(t, h, a, 3, "name", "Old words milestone", "agreement", map[string]any{"version": 2, "atMs": 1796727000000})
		publish(t, h, "ir-"+placeID(1), "ir-"+placeID(2))
		i1, i2 := itemOf(t, h, rv, 1, "pending"), itemOf(t, h, rv, 2, "pending")
		if i1 == "" || i2 == "" {
			t.Fatal("published places are no longer waiting for review")
		}
		decidePlace(t, h, rv, map[string]any{"item": i1, "decision": "reject", "reason": "rules"})
		decidePlace(t, h, rv, map[string]any{"item": i2, "decision": "accept", "name": "Lifeboat station bell"})
		cur := currentOf(t, h)
		if len(cur) != 1 || cur[0].ID != "ir-"+placeID(2) || cur[0].Name != "Lifeboat station bell" {
			t.Fatalf("current %v", cur)
		}
		if res := publish(t, h, "ir-"+placeID(2)); res.Removed != 1 || res.Published != 0 {
			t.Fatalf("published %+v", res)
		}
		h.Clock.Advance(91 * 24 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if h.SQLInt("SELECT count(*) FROM proposals WHERE state = 'expired'") != 1 {
			t.Fatal("only the place under the old words should expire")
		}
	})

	t.Run("SV-POSTREV-13 with SHOW_OLD_UNCHECKED a new place under the older words is listed too [REQ-23]", func(t *testing.T) {
		h, _ := placeReviewHarness(t, testutil.WithEnv(map[string]string{"SHOW_OLD_UNCHECKED": "1"}))
		a := rkAccount(h, alice)
		proposed(t, h, a, 1, "name", "Old words milestone", "agreement", map[string]any{"version": 2, "atMs": 1796727000000})
		if ids, _ := currentIDs(t, h); len(ids) != 1 {
			t.Fatalf("current %v", ids)
		}
	})

	t.Run("SV-POSTREV-14 past 20 unreviewed places not yet published, an account's unpublished ones wait: left out of places-current, told waiting, and said on /review and /review/places; accepted and published ones still go [REQ-23][REQ-10]", func(t *testing.T) {
		h, rv := placeReviewHarness(t)
		a, b := rkAccount(h, alice), rkAccount(h, bob)
		send := func(n int) {
			t.Helper()
			if n%10 == 1 {
				h.Clock.Advance(25 * time.Hour) // ten a day
			}
			proposed(t, h, a, n, "name", "Stone number "+itoa(int64(n)), "agreement", placeV3, "day", h.Clock.Now().UTC().Format("2006-01-02"))
		}
		for n := 1; n <= places.UnreviewedMax; n++ {
			send(n)
		}
		proposed(t, h, b, 100, "name", "Bob's own stone", "agreement", placeV3)
		if ids, _ := currentIDs(t, h); len(ids) != places.UnreviewedMax+1 {
			t.Fatalf("at the limit: %d listed", len(ids))
		}
		publish(t, h, "ir-"+placeID(1)) // one already on the map
		decidePlace(t, h, rv, map[string]any{"item": itemOf(t, h, rv, 2, "pending"), "decision": "accept"})
		// The account's own limit (20 waiting) keeps it at the rule today; rows beyond it are put in directly, as a
		// raised limit, or places sent before the limit existed, would leave them.
		extra := func(n int) {
			t.Helper()
			h.MustExec(`INSERT INTO proposals(id, user_id, layer, name, note, lat5, lon5, method, seen_day, agreement, agreed_at, body_hash, state, created_at)
				SELECT ?, user_id, layer, ?, note, lat5 + ?, lon5, method, seen_day, agreement, agreed_at, x'01', 'pending', created_at FROM proposals WHERE id = ?`,
				placeID(n), "Stone number "+itoa(int64(n)), n, placeID(3))
		}
		extra(21)
		extra(22)
		// alice: 1 published, 2 accepted, 20 unreviewed unpublished (3 to 22): at the limit, all listed
		if ids, _ := currentIDs(t, h); len(ids) != 23 {
			t.Fatalf("at 20: %d listed", len(ids))
		}
		extra(23)
		ids, _ := currentIDs(t, h)
		want := map[string]bool{"ir-" + placeID(1): true, "ir-" + placeID(2): true, "ir-" + placeID(100): true}
		if len(ids) != 3 {
			t.Fatalf("past 20: %v", ids)
		}
		for _, id := range ids {
			if !want[id] {
				t.Errorf("listed %s", id)
			}
		}
		s := ownStates(t, h, a)
		if s[placeID(3)] != "pending" || s[placeID(1)] != "shown" || s[placeID(2)] != "accepted" {
			t.Fatalf("own states %v", s)
		}
		if ownStates(t, h, b)[placeID(100)] != "shown" {
			t.Fatal("another account's place is held too")
		}
		c := reviewSession(t, h, owner)
		if p := string(h.Do("GET", "/review", "", nil, cookie(c)).Raw); !strings.Contains(p, "21 new places wait for you, because their senders sent more than 20 each.") {
			t.Error("/review does not say places wait")
		}
		p := string(h.Do("GET", "/review/places", "", nil, cookie(c)).Raw)
		if strings.Count(p, "Waits for you: this person has sent more than 20 places") < 1 || strings.Count(p, "of them wait for you before they go on it.") != 1 {
			t.Errorf("/review/places does not say it on each place and once for the account")
		}
	})
}
