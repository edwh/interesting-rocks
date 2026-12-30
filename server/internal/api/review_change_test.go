package api_test

import (
	"fmt"
	"net/url"
	"path/filepath"
	"regexp"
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
		if strings.Contains(c, "<h2>"+name+"</h2>") {
			return c[:strings.Index(c, "<details")]
		}
	}
	t.Fatalf("no card of %s:\n%s", name, page)
	return ""
}

func changeRep(place, name string) rep {
	return rkRep(place, "listed").with("place", map[string]any{"id": place, "layer": "listed", "name": name, "pos": []float64{51.5073, -0.1276}})
}

const oldNew = `<span class="hide">Now:</span><span class="old%s">%s</span><span class="to">`

func TestReviewChange(t *testing.T) {
	t.Run("SV-RCHG-01 an answer about access is drawn as what the map has, an arrow and what it would have; who sent it, when and from where stand above; their words, their phone and their history are folded away; one thing alone is accepted or rejected beside each other [REQ-10]", func(t *testing.T) {
		h := changeHarness(t)
		a := rkAccount(h, "a@example.org")
		rkPost(t, h, a, changeRep("barn", "Tithe Barn").with("access", "limited", "fix", map[string]any{"lat": 51.50741, "lon": -0.12771, "accuracyM": 5}), 201)
		page := reviewPageOf(t, h, "/review")
		card := cardOf(t, page, "Tithe Barn")
		mustHave(t, card, "Who can visit</p>", fmt.Sprintf(oldNew, " none", "Not recorded"), `<span class="new">Paid entry or booking</span>`, ">Listed buildings</p>",
			"<code>"+rkHandle(h, "a@example.org")+"</code>", "at the place</span>", "Accept</button>", `value="reject" formaction="/review/decide"`)
		for _, folded := range []string{"Open with conditions", "of the pin", "Joined", "barn</dd>", "Mute"} {
			if strings.Contains(card, folded) {
				t.Errorf("%q is not folded away", folded)
			}
		}
		mustHave(t, page, "<dt>Answer</dt><dd>Open with conditions: a fee, booking, permission or set times</dd>", "<dt>Phone</dt><dd>14 m north-west of the pin, ±5 m</dd>",
			"<dt>Place id</dt><dd>barn</dd>", "<dt>Joined</dt>", "<dt>Reports sent</dt><dd>1</dd>")
		if strings.Contains(page, `<select id="kind"`) || strings.Contains(page, "decide one at a time") {
			t.Error("a single thing has a filter, or forms of its own")
		}
	})
	t.Run("SV-RCHG-02 what the map already says is called that; not open to the public is shown as the export writes it [REQ-10]", func(t *testing.T) {
		h := changeHarness(t)
		rkPost(t, h, rkAccount(h, "a@example.org"), changeRep("paid", "Paid House").with("access", "limited"), 201)
		rkPost(t, h, rkAccount(h, "b@example.org"), changeRep("barn", "Tithe Barn").with("access", "restricted"), 201)
		page := reviewPageOf(t, h, "/review")
		mustHave(t, cardOf(t, page, "Paid House"), "Already on the map")
		mustHave(t, cardOf(t, page, "Tithe Barn"), `<span class="new">Paid entry or booking</span>`, "&#43; note: No public access when reported.")
	})
	t.Run("SV-RCHG-03 a moved pin shows how far and which way; a detail the old and the new; one the export cannot carry says so; several things are accepted together or one at a time, never rejected together [REQ-10]", func(t *testing.T) {
		h := changeHarness(t)
		rkPost(t, h, rkAccount(h, "a@example.org"), changeRep("barn", "Tithe Barn").with("position", map[string]any{"lat": 51.5083, "lon": -0.1276, "method": "map"},
			"fix", map[string]any{"lat": 51.5083, "lon": -0.1276, "accuracyM": 5},
			"details", []any{map[string]any{"field": "year", "text": "1340"}, map[string]any{"field": "layer", "text": "Follies"}}), 201)
		page := reviewPageOf(t, h, "/review")
		card := cardOf(t, page, "Tithe Barn")
		mustHave(t, card, "Pin</p>", "transform:rotate(0deg)", "111 m north</span>", "Year</p>", fmt.Sprintf(oldNew, "", "Listed 1950"), `<span class="new">1340</span>`,
			"Layer</p>", `<span class="new">Follies</span>`, "Needs changing by hand", "Accept all</button>")
		if strings.Contains(card, `value="reject"`) {
			t.Error("several things are rejected with one button")
		}
		mustHave(t, page, "<dt>New spot</dt><dd>51.5083, -0.1276</dd>", "<dt>Chosen</dt><dd>By hand, on the map</dd>", "Details, or decide one at a time")
		if n := strings.Count(page, "<dt>Phone</dt>"); n != 1 {
			t.Errorf("the phone's position is said %d times", n)
		}
	})
	t.Run("SV-RCHG-06 Reject beside Accept refuses the card's one thing [REQ-10]", func(t *testing.T) {
		h := changeHarness(t)
		rkPost(t, h, rkAccount(h, "a@example.org"), changeRep("barn", "Tithe Barn").with("access", "open"), 201)
		c := reviewSession(t, h, owner)
		page, _ := pageCSRF(t, h, c)
		form := page[strings.Index(page, `action="/review/visit"`):]
		var kv []string
		for _, m := range regexp.MustCompile(`name="(\w+)" value="([^"]*)"`).FindAllStringSubmatch(form[:strings.Index(form, "<button")], -1) {
			kv = append(kv, m[1]+"="+url.QueryEscape(htmlUnescape(m[2])))
		}
		res := h.Do("POST", "/review/decide", "", nil, cookie(c), testutil.Form(strings.Join(kv, "&")+"&decision=reject"))
		if res.Header.Get("Location") != "/review?done=saved" || h.SQLInt("SELECT count(*) FROM report_parts WHERE review = 'rejected'") != 1 || h.SQLInt("SELECT count(*) FROM corrections") != 0 {
			t.Fatalf("reject: %d %v", res.Status, res.Header.Get("Location"))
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
	t.Run("SV-RCHG-07 the pages of photos and comments have the same card: the layer, the place in a pop-up, who sent it, when and from where, and who can see it in sight; the credit, the sender's history and Mute folded; every page has the same tabs, with its own marked [REQ-10][REQ-22]", func(t *testing.T) {
		h := changeHarness(t)
		at := map[string]any{"id": "barn", "layer": "listed", "name": "Tithe Barn", "pos": []float64{51.5073, -0.1276}}
		a := rkAccount(h, alice)
		k := uploadKey(t, h, a, 1, func(rec map[string]any) {
			rec["place"] = at
			rec["pos"] = map[string]any{"lat": 51.50741, "lon": -0.12771, "accuracyM": 5, "from": "phone"}
		})
		written(t, h, a, 2, "placeId", "barn", "text", "Ask at the farm.")
		c := reviewSession(t, h, owner)
		for path, want := range map[string][]string{
			"/review/photos":   {`src="/review/photos/` + k + `/d"`, `<span class="at">`, "14 m north-west of the pin, ±5 m</span>"},
			"/review/comments": {`<p class="text" dir="auto">Ask at the farm.</p>`},
		} {
			res := h.Do("GET", path, "", nil, cookie(c))
			page := string(res.Raw)
			card := cardOf(t, page, "Tithe Barn")
			mustHave(t, card, append(want, ">Listed buildings</p>", `<iframe src="/place/barn?in=review"`, "<code>"+rkHandle(h, alice)+"</code>", `<span class="pill `,
				"Accept</button>", `value="reject" class="no"`, `<option value="" selected>Why?</option>`)...)
			for _, folded := range []string{"Credit", "Joined", "barn</dd>", "Mute"} {
				if strings.Contains(card, folded) || !strings.Contains(page, folded) {
					t.Errorf("%s: %q is not folded away", path, folded)
				}
			}
			mustHave(t, page, `<a href="/review">Reports</a>`, `<a href="`+path+`" class="on" aria-current="page">`, ` (1)</a>`)
			if csp := res.Header.Get("Content-Security-Policy"); !strings.Contains(csp, "frame-src 'self'") || strings.Contains(page, "<script") {
				t.Errorf("%s: policy %q, or a script", path, csp)
			}
		}
	})
	t.Run("SV-RCHG-08 a new place has the same card: its layer named and coloured as our data has it, what is near it with each in a pop-up, its own page once it is on the map; what will go on the map is folded until it is to be changed, and open when something has to be filled in [REQ-10][REQ-23]", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "places.db")
		fixtures.PlacesDB(t, path, []fixtures.PlaceRow{
			{ID: "ir-" + placeID(1), Layer: "artwork", Name: "Harbour plaque", Lat5: 5412345, Lon5: -323456},
			{ID: "seal", Layer: "artwork", Name: "Seal on the slipway", Lat5: 5412345, Lon5: -323356},
		}, nil)
		h, _ := placeReviewHarness(t, testutil.WithEnv(map[string]string{"PLACE_PAGES_DB": path}))
		a := rkAccount(h, alice)
		near := []any{map[string]any{"id": "seal", "name": "Seal", "layer": "artwork", "distM": 64}}
		proposed(t, h, a, 1, "name", "Harbour plaque", "layer", "artwork", "agreement", placeV3, "nearby", near)
		page := reviewPageOf(t, h, "/review/places")
		card := cardOf(t, page, "Harbour plaque")
		mustHave(t, card, `<p class="layer" style="--c:#e34948">Public art</p>`, `<iframe src="/place/ir-`+placeID(1)+`?in=review"`, `">Seal on the slipway</b><span class="small">Public art</span>`,
			"64 m</span>", `<iframe src="/place/seal?in=review"`, "Goes on with the next update</span>")
		mustHave(t, page, `<details class="edit"><summary>`, `<option value="artwork" selected>Public art</option>`)
		if strings.Contains(card, "geo:") || strings.Contains(card, `name="lat"`) {
			t.Error("the position or the fields are not folded away")
		}
		h.MustExec("DELETE FROM proposals")
		proposed(t, h, a, 2, "name", "Odd stone", "layer", nil, "agreement", placeV3, "nearby", []any{}, "fix", nil)
		page = reviewPageOf(t, h, "/review/places")
		mustHave(t, page, `<details class="edit" open>`, "Nothing else within 150 m", "Waits for you</span>", "Choose one to accept it.", `<option value="" selected>Choose a layer</option>`)
	})
	t.Run("SV-RCHG-05 the reviewer's own visit is called theirs [REQ-10]", func(t *testing.T) {
		h := changeHarness(t)
		rkPost(t, h, rkAccount(h, owner), changeRep("barn", "Tithe Barn").with("access", "open"), 201)
		mustHave(t, cardOf(t, reviewPageOf(t, h, "/review"), "Tithe Barn"), `<span class="you">You</span>`)
	})
}
