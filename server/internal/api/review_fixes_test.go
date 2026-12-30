package api_test

import (
	"fmt"
	"strings"
	"testing"

	"interestingrocks/internal/review"
)

// collidingUsers inserts two accounts whose 6-character author handles are the same (found by search: 24 bits
// collide after a few thousand accounts) and returns their ids and the shared handle.
func collidingUsers(t *testing.T, hMust func(string, ...any), secret []byte) (int64, int64, string) {
	t.Helper()
	seen := map[string]int64{}
	for id := int64(1000); id < 200000; id++ {
		hd := review.Handle(secret, id)
		if first, ok := seen[hd]; ok {
			for _, u := range []int64{first, id} {
				hMust("INSERT INTO users(id, email, created_at, sync_id) VALUES (?, ?, 1, ?)", u, fmt.Sprintf("u%d@example.org", u), fmt.Sprintf("sync%04d", u))
			}
			return first, id, hd
		}
		seen[hd] = id
	}
	t.Fatal("no collision found")
	return 0, 0, ""
}

func TestMute_AmbiguousHandleIsRefused(t *testing.T) {
	t.Run("SV-REV-20 a handle shared by two accounts mutes neither and is refused as ambiguous [REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		a, b, handle := collidingUsers(t, h.MustExec, h.Secret)
		for _, path := range []string{"/v1/review/mute", "/v1/review/unmute"} {
			res := h.Do("POST", path, rv.Token, map[string]any{"author": handle})
			if res.Status != 400 {
				t.Fatalf("%s on a shared handle: %d %s", path, res.Status, res.Raw)
			}
		}
		for _, id := range []int64{a, b} {
			if n := h.SQLInt("SELECT COUNT(*) FROM users WHERE id = ? AND muted_at IS NOT NULL", id); n != 0 {
				t.Fatalf("user %d was muted by an ambiguous handle", id)
			}
		}
	})

	t.Run("SV-REV-21 a handle that names one account still mutes that account [REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		a, b, handle := collidingUsers(t, h.MustExec, h.Secret)
		other := int64(900000)
		if other == a || other == b || review.Handle(h.Secret, other) == handle {
			t.Fatal("pick another id")
		}
		h.MustExec("INSERT INTO users(id, email, created_at, sync_id) VALUES (?, 'solo@example.org', 1, 'syncsolo')", other)
		if res := h.Do("POST", "/v1/review/mute", rv.Token, map[string]any{"author": review.Handle(h.Secret, other)}); res.Status != 200 {
			t.Fatalf("mute: %d %s", res.Status, res.Raw)
		}
		if h.SQLInt("SELECT COUNT(*) FROM users WHERE muted_at IS NOT NULL") != 1 || h.SQLInt("SELECT COUNT(*) FROM users WHERE id = ? AND muted_at IS NOT NULL", other) != 1 {
			t.Fatal("the wrong account was muted")
		}
	})
}

func TestInvisibleCharacters_RefusedEverywherePersonTextEnters(t *testing.T) {
	rlo := string(rune(0x202e))
	t.Run("SV-REP-22 a report note, a reviewer's wording and a suggestion all refuse a right-to-left override [REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, rkRep("plaques-1", "plaques").with("note", "mark "+rlo+" evil"), 422)
		r := rkRep("plaques-2", "plaques").with("note", "A fine note")
		rkPost(t, h, a, r, 201)
		res := decide(t, h, rv, dec(r.id(), "note", "publish", "better "+rlo+" text"))
		if res[0].(map[string]any)["error"] != "bad_text" {
			t.Fatalf("reviewer wording %s", rkJSON(res))
		}
		body := suggestion(sugID(h, 3))
		body["why"] = "because " + rlo + " reasons"
		if res := h.Do("POST", "/v1/suggestions", a.Token, body); res.Status != 422 {
			t.Fatalf("suggestion: %d %s", res.Status, res.Raw)
		}
	})
}

func TestReviewPage_ShowsWhichRecordIsMeant(t *testing.T) {
	t.Run("SV-RWEB-30 the review page shows each place's id and the source the phone sent, and keeps two sources of one id apart [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, rkRep("stone-house", "goldsworthy").with("note", "First note.", "place", map[string]any{
			"id": "stone-house", "layer": "goldsworthy", "name": "Nice Pub", "pos": []float64{51.5073, -0.1276}, "src": "wikidata Q42"}), 201)
		b := rkAccount(h, "bob@example.org")
		rkPost(t, h, b, rkRep("stone-house", "goldsworthy").with("note", "Second note."), 201)
		c := reviewSession(t, h, owner)
		res := h.Do("GET", "/review", "", nil, cookie(c))
		page := string(res.Raw)
		if res.Status != 200 || !strings.Contains(page, "<dt>Place id</dt><dd>stone-house</dd><dt>Source</dt><dd>wikidata Q42</dd>") || strings.Count(page, "<dt>Place id</dt><dd>stone-house</dd>") != 2 {
			t.Fatalf("%d the page does not say which record: %s", res.Status, page)
		}
		if strings.Count(page, `<div class="visit">`) != 2 {
			t.Fatalf("two sources of one id should be two groups: %s", page)
		}
	})
}
