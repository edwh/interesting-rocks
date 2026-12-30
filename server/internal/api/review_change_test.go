package api_test

import (
	"path/filepath"
	"strings"
	"testing"

	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

// What a card says of a change: who asks for it, what the map says now and would say, and the place in a pop-up
// (decision I-96).

func changeHarness(t *testing.T) *testutil.Harness {
	t.Helper()
	path := filepath.Join(t.TempDir(), "places.db")
	fixtures.PlacesDB(t, path, []fixtures.PlaceRow{
		{ID: "barn", Layer: "listed", Name: "Tithe Barn", Access: 2, Grade: "I", Lat5: 5150730, Lon5: -12760, Detail: map[string]any{"year": "Listed 1950"}},
		{ID: "paid", Layer: "listed", Name: "Paid House", Access: 1, Lat5: 5150730, Lon5: -12760},
	}, map[string]string{"old-barn": "barn"})
	h, _ := reviewHarness(t, testutil.Unlimited(), testutil.WithEnv(map[string]string{"PLACE_PAGES_DB": path, "PHOTOS_ENABLED": "1", "COMMENTS_ENABLED": "1"}))
	return h
}

// cardOf is the card of a place on the page, up to its folded forms.
func cardOf(t *testing.T, page, name string) string {
	t.Helper()
	for _, c := range strings.Split(page, `<div class="visit">`)[1:] {
		if strings.HasPrefix(c, "\n<h2>"+name+" (") {
			return c[:strings.Index(c, "<details>")]
		}
	}
	t.Fatalf("no card of %s:\n%s", name, page)
	return ""
}

func changeRep(place, name string) rep {
	return rkRep(place, "listed").with("place", map[string]any{"id": place, "layer": "listed", "name": name, "pos": []float64{51.5073, -0.1276}})
}

func TestReviewChange(t *testing.T) {
	t.Run("SV-RCHG-01 an answer about access says what the map has now, what it would say and what the sender chose, that the pin stays, and who sent it; the button says it changes the map [REQ-10]", func(t *testing.T) {
		h := changeHarness(t)
		a := rkAccount(h, "a@example.org")
		rkPost(t, h, a, changeRep("barn", "Tithe Barn").with("access", "limited", "fix", map[string]any{"lat": 51.50741, "lon": -0.12771, "accuracyM": 5}), 201)
		card := cardOf(t, reviewPageOf(t, h, "/review"), "Tithe Barn")
		mustHave(t, card, "<dt>On the map now</dt><dd>Access not recorded</dd><dt>If you accept</dt><dd class=\"new\">Paid entry or booking</dd>",
			"Open with conditions: a fee, booking, permission or set times", "They are not asking to move the pin.",
			"Sent by app user "+rkHandle(h, "a@example.org"), "and have sent 1 visit report.", ">Accept and change the map</button>")
	})
	t.Run("SV-RCHG-02 what the map already says is called that, and changes nothing; not open to the public is shown as the export writes it [REQ-10]", func(t *testing.T) {
		h := changeHarness(t)
		rkPost(t, h, rkAccount(h, "a@example.org"), changeRep("paid", "Paid House").with("access", "limited"), 201)
		rkPost(t, h, rkAccount(h, "b@example.org"), changeRep("barn", "Tithe Barn").with("access", "restricted"), 201)
		page := reviewPageOf(t, h, "/review")
		card := cardOf(t, page, "Paid House")
		mustHave(t, card, "The map already says this", ">Accept</button>")
		if strings.Contains(card, "move the pin") {
			t.Error("the card speaks of the pin with no position on it")
		}
		mustHave(t, cardOf(t, page, "Tithe Barn"), "Paid entry or booking, with the note &#34;No public access when reported.&#34;", ">Accept and change the map</button>")
	})
	t.Run("SV-RCHG-03 a moved pin says where to and never that the pin stays; a detail shows the old and the new; one the export cannot carry says so [REQ-10]", func(t *testing.T) {
		h := changeHarness(t)
		rkPost(t, h, rkAccount(h, "a@example.org"), changeRep("barn", "Tithe Barn").with("position", map[string]any{"lat": 51.5083, "lon": -0.1276, "method": "map"},
			"fix", map[string]any{"lat": 51.5083, "lon": -0.1276, "accuracyM": 5},
			"details", []any{map[string]any{"field": "year", "text": "1340"}, map[string]any{"field": "layer", "text": "Follies"}}), 201)
		card := cardOf(t, reviewPageOf(t, h, "/review"), "Tithe Barn")
		mustHave(t, card, ">Move the pin</p>", "<dd>51.5073, -0.1276</dd>", "51.5083, -0.1276, 111 m north of where it is now",
			"<dd>Year: Listed 1950</dd>", "Year: 1340", "Layer: Follies", "You would have to make the correction by hand.")
		if strings.Contains(card, "not asking to move the pin") {
			t.Error("the card says that the pin stays")
		}
		if n := strings.Count(card, "The phone was"); n != 1 {
			t.Errorf("the phone's position is said %d times", n)
		}
	})
	t.Run("SV-RCHG-04 the place opens in a pop-up of its own page, which our pages alone may frame and only when asked for so; a place we do not have gets none; no script and no position in any address [REQ-10][REQ-14]", func(t *testing.T) {
		h := changeHarness(t)
		a := rkAccount(h, "a@example.org")
		rkPost(t, h, a, changeRep("old-barn", "Tithe Barn").with("access", "limited", "fix", map[string]any{"lat": 51.50741, "lon": -0.12771, "accuracyM": 5}), 201)
		rkPost(t, h, a, changeRep("nowhere", "Nowhere").with("access", "open"), 201)
		res := h.Do("GET", "/review", "", nil, cookie(reviewSession(t, h, owner)))
		page := string(res.Raw)
		mustHave(t, page, `popovertarget="see-visit-`, `<iframe src="/place/barn?in=review"`, `href="/place/barn" target="_blank"`)
		if strings.Count(page, "<iframe") != 1 || strings.Contains(page, "<script") || strings.Contains(page, "geo:") || strings.Contains(page, "51.50741") {
			t.Errorf("a pop-up for a place we do not have, a script or a position in an address:\n%s", page)
		}
		if csp := res.Header.Get("Content-Security-Policy"); !strings.Contains(csp, "frame-src 'self'") || !strings.Contains(csp, "frame-ancestors 'none'") {
			t.Errorf("the review page's policy %q", csp)
		}
		framed, plain := h.Do("GET", "/place/barn?in=review", "", nil), h.Do("GET", "/place/barn", "", nil)
		if framed.Status != 200 || framed.Header.Get("X-Frame-Options") != "SAMEORIGIN" || !strings.Contains(framed.Header.Get("Content-Security-Policy"), "frame-ancestors 'self'") ||
			!strings.Contains(string(framed.Raw), `<base target="_blank">`) {
			t.Errorf("framed: %d %v", framed.Status, framed.Header)
		}
		if plain.Header.Get("X-Frame-Options") != "DENY" || !strings.Contains(plain.Header.Get("Content-Security-Policy"), "frame-ancestors 'none'") || strings.Contains(string(plain.Raw), "<base") {
			t.Errorf("the page itself may be framed: %v", plain.Header)
		}
	})
	t.Run("SV-RCHG-05 the reviewer's own visit is called theirs [REQ-10]", func(t *testing.T) {
		h := changeHarness(t)
		rkPost(t, h, rkAccount(h, owner), changeRep("barn", "Tithe Barn").with("access", "open"), 201)
		mustHave(t, cardOf(t, reviewPageOf(t, h, "/review"), "Tithe Barn"), "This is your own account.")
	})
}
