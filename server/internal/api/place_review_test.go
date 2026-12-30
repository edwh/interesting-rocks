package api_test

import (
	"context"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/mail"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/webtext"
)

// The review of new places, build step 3 of docs/app/design/new-places.md: E42 and E43, the page /review/places with
// its tab on every review page, mute, the review notice and the prune.

// placeReviewHarness is a server with places on, the owner allow-listed and signed in, the clock at the fixtures'
// instant, and no rate limits.
func placeReviewHarness(t *testing.T, opts ...testutil.Option) (*testutil.Harness, testutil.Device) {
	t.Helper()
	h, rv := reviewHarness(t, append([]testutil.Option{testutil.WithEnv(map[string]string{"PLACES_ENABLED": "1"}), testutil.Unlimited()}, opts...)...)
	h.Clock.Set(time.UnixMilli(readPlaceFx(t).NowMs))
	return h, rv
}

// proposed sends a proposal of n with the given changes and returns its server number from E42's queue.
func proposed(t *testing.T, h *testutil.Harness, d testutil.Device, n int, kv ...any) {
	t.Helper()
	if r := propose(h, d.Token, placeRec(t, n, kv...)); r.Status != 201 {
		t.Fatalf("propose %d: %d %s", n, r.Status, r.Raw)
	}
}

// itemOf is the server number E42 gives the proposal of n ("" when it is not in the list of state).
func itemOf(t *testing.T, h *testutil.Harness, rv testutil.Device, n int, state string) string {
	t.Helper()
	for _, x := range reviewPlaces(t, h, rv, "?state="+state+"&limit=100")["places"].([]any) {
		if m := x.(map[string]any); m["id"] == placeID(n) {
			return m["item"].(string)
		}
	}
	return ""
}

func reviewPlaces(t *testing.T, h *testutil.Harness, rv testutil.Device, query string) map[string]any {
	t.Helper()
	r := h.Do("GET", "/v1/review/places"+query, rv.Token, nil)
	if r.Status != 200 {
		t.Fatalf("E42 %s: %d %s", query, r.Status, r.Raw)
	}
	return r.JSON()
}

func decidePlace(t *testing.T, h *testutil.Harness, rv testutil.Device, body map[string]any) map[string]any {
	t.Helper()
	r := h.Do("POST", "/v1/review/places/decisions", rv.Token, body)
	if r.Status != 200 {
		t.Fatalf("E43 %v: %d %s", body, r.Status, r.Raw)
	}
	return r.JSON()
}

func TestPlaceReview(t *testing.T) {
	t.Run("SV-PLACE-07 E42: pending oldest first without muted or sandbox senders, the handle and history, the fix with distance and bearing, the nearby list, others within 150 m; accepted newest first; non-reviewer 403 [REQ-23]", func(t *testing.T) {
		h, rv := placeReviewHarness(t)
		a := rkAccount(h, alice)
		b := rkAccount(h, bob)
		proposed(t, h, a, 1)
		h.Clock.Advance(time.Minute)
		// Bob's, 22 m north of alice's, placed by gps; one far away.
		proposed(t, h, b, 2, "name", "Lifeboat bell", "fix", nil, "pos", map[string]any{"lat": 54.12365, "lon": -3.23456, "method": "gps", "accuracyM": 6})
		h.Clock.Advance(time.Minute)
		proposed(t, h, b, 3, "name", "Far milestone", "pos", map[string]any{"lat": 55.0, "lon": -3.0, "method": "map"})
		rkPost(t, h, a, rkRep("plaques-1201", "plaques"), 201)

		q := reviewPlaces(t, h, rv, "")
		list := q["places"].([]any)
		if len(list) != 3 || q["pending"] != 3.0 || q["next"] != nil {
			t.Fatalf("queue %v", q)
		}
		first := list[0].(map[string]any)
		if first["id"] != placeID(1) || list[1].(map[string]any)["id"] != placeID(2) || list[2].(map[string]any)["id"] != placeID(3) {
			t.Fatalf("order %v", list)
		}
		if _, ok := first["user_id"]; ok || first["author"] == nil || len(first["author"].(string)) != 6 || strings.Contains(fmt.Sprint(first), alice) {
			t.Fatalf("author %v", first)
		}
		if fmt.Sprint(first["history"]) != "map[accepted:0 accountDays:0 pending:1 rejected:0 reports:1]" {
			t.Errorf("history %v", first["history"])
		}
		fix := first["fix"].(map[string]any)
		// The fix 54.12361,-3.23411 is 18 m north and 29 m east of 54.12345,-3.23456.
		if fix["accuracyM"] != 9.0 || fix["distanceM"] != 34.0 || fix["bearing"] != 59.0 {
			t.Errorf("fix %v", fix)
		}
		near := first["nearby"].([]any)
		if len(near) != 1 || fmt.Sprint(near[0]) != "map[bearing:<nil> distM:64 id:artwork-88 layer:artwork name:Seal on the slipway]" {
			t.Errorf("nearby %v", near)
		}
		others := first["others"].([]any)
		if len(others) != 1 {
			t.Fatalf("others %v", others)
		}
		o := others[0].(map[string]any)
		if o["name"] != "Lifeboat bell" || o["distanceM"] != 22.0 || o["bearing"] != 0.0 || o["state"] != "pending" || o["author"] == first["author"] || o["layer"] != "plaques" {
			t.Errorf("other %v", o)
		}
		if first["note"] == nil || first["dataVersion"] != "2026-11-30.286e0343" || first["placeId"] != "ir-"+placeID(1) || first["state"] != "pending" {
			t.Errorf("item %v", first)
		}
		second := list[1].(map[string]any)
		if second["fix"] != nil || fmt.Sprint(second["pos"]) != "map[accuracyM:6 lat:54.12365 lon:-3.23456 method:gps]" {
			t.Errorf("gps item %v", second)
		}

		page := reviewPlaces(t, h, rv, "?limit=2")
		if len(page["places"].([]any)) != 2 || page["next"] == nil {
			t.Fatalf("page 1 %v", page)
		}
		page = reviewPlaces(t, h, rv, "?limit=2&cursor="+page["next"].(string))
		if l := page["places"].([]any); len(l) != 1 || l[0].(map[string]any)["id"] != placeID(3) {
			t.Fatalf("page 2 %v", page)
		}
		for _, q := range []string{"?state=rejected", "?limit=0", "?cursor=x", "?state=accepted&cursor=1"} {
			if r := h.Do("GET", "/v1/review/places"+q, rv.Token, nil); r.Status != 400 {
				t.Errorf("%s: %d", q, r.Status)
			}
		}

		// A sandbox sender is left out of the queue.
		h.MustExec("UPDATE users SET sandbox = 1 WHERE email = ?", bob)
		if l := reviewPlaces(t, h, rv, "")["places"].([]any); len(l) != 1 {
			t.Fatalf("sandbox: %d in the queue", len(l))
		}
		h.MustExec("UPDATE users SET sandbox = 0 WHERE email = ?", bob)

		// Accepted, newest decided first.
		decidePlace(t, h, rv, map[string]any{"item": itemOf(t, h, rv, 1, "pending"), "decision": "accept"})
		h.Clock.Advance(time.Minute)
		decidePlace(t, h, rv, map[string]any{"item": itemOf(t, h, rv, 3, "pending"), "decision": "accept"})
		acc := reviewPlaces(t, h, rv, "?state=accepted")["places"].([]any)
		if len(acc) != 2 || acc[0].(map[string]any)["id"] != placeID(3) || acc[1].(map[string]any)["id"] != placeID(1) {
			t.Fatalf("accepted %v", acc)
		}
		if l := reviewPlaces(t, h, rv, "?state=accepted&limit=1"); l["next"] == nil {
			t.Fatal("no cursor on the accepted list")
		} else if p2 := reviewPlaces(t, h, rv, "?state=accepted&limit=1&cursor="+url.QueryEscape(l["next"].(string)))["places"].([]any); len(p2) != 1 || p2[0].(map[string]any)["id"] != placeID(1) {
			t.Fatalf("accepted page 2 %v", p2)
		}

		for _, c := range [][2]string{{"GET", "/v1/review/places"}, {"POST", "/v1/review/places/decisions"}} {
			if r := h.Do(c[0], c[1], a.Token, map[string]any{}); r.Status != 403 || r.Str("error") != "forbidden" {
				t.Errorf("%s by a non-reviewer: %d %s", c[1], r.Status, r.Raw)
			}
		}
	})

	t.Run("SV-PLACE-08 E43: accept with corrections writes the final columns; a layer is needed and may be closed; name, box and 5 km refused; reasons; take down; the undo rules [REQ-23]", func(t *testing.T) {
		h, rv := placeReviewHarness(t)
		a := rkAccount(h, alice)
		proposed(t, h, a, 1, "layer", nil)
		proposed(t, h, a, 2, "name", "Second plaque")
		proposed(t, h, a, 3, "name", "Third plaque")
		i1, i2, i3 := itemOf(t, h, rv, 1, "pending"), itemOf(t, h, rv, 2, "pending"), itemOf(t, h, rv, 3, "pending")

		for _, c := range []struct {
			body map[string]any
			code string
		}{
			{map[string]any{"item": i1, "decision": "accept"}, "bad_layer"},
			{map[string]any{"item": i1, "decision": "accept", "layer": "castles"}, "bad_layer"},
			{map[string]any{"item": i1, "decision": "accept", "layer": "listed", "name": "X"}, "bad_name"},
			{map[string]any{"item": i1, "decision": "accept", "layer": "listed", "name": "see www.example.org"}, "bad_name"},
			{map[string]any{"item": i1, "decision": "accept", "layer": "listed", "lat": 48.8, "lon": 2.3}, "outside"},
			{map[string]any{"item": i1, "decision": "accept", "layer": "listed", "lat": 54.2}, "outside"},
			{map[string]any{"item": i1, "decision": "accept", "layer": "listed", "lat": 54.17, "lon": -3.23456}, "too_far"},
			{map[string]any{"item": i1, "decision": "accept", "layer": "listed", "about": strings.Repeat("a", 1001)}, "bad_about"},
			{map[string]any{"item": i1, "decision": "accept", "layer": "listed", "about": "two\nlines"}, "bad_about"},
			{map[string]any{"item": i1, "decision": "reject"}, "bad_reason"},
			{map[string]any{"item": i1, "decision": "reject", "reason": "blurry"}, "bad_reason"},
			{map[string]any{"item": i1, "decision": "take_down", "reason": "rules"}, "not_pending"},
			{map[string]any{"item": i1, "decision": "undo"}, "cannot_undo"},
			{map[string]any{"item": i1, "decision": "publish"}, "bad_decision"},
			{map[string]any{"item": "999", "decision": "accept"}, "not_found"},
		} {
			if got := decidePlace(t, h, rv, c.body); got["error"] != c.code || got["item"] != c.body["item"] {
				t.Errorf("%v: %v, want %s", c.body, got, c.code)
			}
		}
		if n := h.SQLInt("SELECT count(*) FROM proposals WHERE state <> 'pending' OR final_name IS NOT NULL"); n != 0 {
			t.Fatal("a refused decision changed something")
		}
		for _, body := range []map[string]any{{"decision": "accept"}, {"item": i1}, {"item": "x", "decision": "accept"}} {
			if r := h.Do("POST", "/v1/review/places/decisions", rv.Token, body); r.Status != 400 {
				t.Errorf("%v: %d %s", body, r.Status, r.Raw)
			}
		}

		// Accept into a closed layer with a corrected name, a position 1 km away and a description.
		got := decidePlace(t, h, rv, map[string]any{"item": i1, "decision": "accept", "layer": "listed", "name": "  Harbour master's house ",
			"lat": 54.13245, "lon": -3.234561, "about": " Grade II, 1820. "})
		if got["state"] != "accepted" || fmt.Sprint(got["final"]) != "map[layer:listed name:Harbour master's house pos:map[lat:54.13245 lon:-3.23456]]" || got["about"] != "Grade II, 1820." {
			t.Fatalf("accept %v", got)
		}
		mine := myPlaces(t, h, a.Token)
		var own map[string]any
		for _, x := range mine {
			if x.(map[string]any)["id"] == placeID(1) {
				own = x.(map[string]any)
			}
		}
		if own["state"] != "accepted" || own["name"] != "Harbour wall plaque" || own["final"].(map[string]any)["name"] != "Harbour master's house" || own["decidedDay"] != "2026-12-08" {
			t.Fatalf("the sender sees %v", own)
		}
		// Accept with nothing given keeps the sent values.
		if got := decidePlace(t, h, rv, map[string]any{"item": i2, "decision": "accept", "about": ""}); fmt.Sprint(got["final"]) != "map[layer:plaques name:Second plaque pos:map[lat:54.12345 lon:-3.23456]]" || got["about"] != nil {
			t.Fatalf("plain accept %v", got)
		}
		if got := decidePlace(t, h, rv, map[string]any{"item": i2, "decision": "accept"}); got["error"] != "not_pending" {
			t.Fatalf("accept twice %v", got)
		}
		// Undo an accepted place not yet exported: pending again, its final values gone.
		if got := decidePlace(t, h, rv, map[string]any{"item": i2, "decision": "undo"}); got["state"] != "pending" || got["final"] != nil {
			t.Fatalf("undo accept %v", got)
		}
		// Reject, undo within 24 hours, reject again, too late to undo after 24 hours.
		if got := decidePlace(t, h, rv, map[string]any{"item": i3, "decision": "reject", "reason": "exists"}); got["state"] != "rejected" || got["reason"] != "exists" {
			t.Fatalf("reject %v", got)
		}
		h.Clock.Advance(23 * time.Hour)
		if got := decidePlace(t, h, rv, map[string]any{"item": i3, "decision": "undo"}); got["state"] != "pending" {
			t.Fatalf("undo reject %v", got)
		}
		decidePlace(t, h, rv, map[string]any{"item": i3, "decision": "reject", "reason": "copied"})
		h.Clock.Advance(24*time.Hour + time.Second)
		if got := decidePlace(t, h, rv, map[string]any{"item": i3, "decision": "undo"}); got["error"] != "cannot_undo" {
			t.Fatalf("late undo %v", got)
		}
		// Take down an accepted place, with a reason; it cannot be undone.
		if got := decidePlace(t, h, rv, map[string]any{"item": i1, "decision": "take_down"}); got["error"] != "bad_reason" {
			t.Fatalf("take down without a reason %v", got)
		}
		if got := decidePlace(t, h, rv, map[string]any{"item": i1, "decision": "take_down", "reason": "private"}); got["state"] != "taken_down" || got["reason"] != "private" || got["final"] == nil {
			t.Fatalf("take down %v", got)
		}
		if got := decidePlace(t, h, rv, map[string]any{"item": i1, "decision": "undo"}); got["error"] != "cannot_undo" {
			t.Fatalf("undo take down %v", got)
		}
		// An exported or released accepted place cannot be undone.
		decidePlace(t, h, rv, map[string]any{"item": i2, "decision": "accept"})
		h.Do("DELETE", "/v1/places/"+placeID(2), a.Token, nil)
		if got := decidePlace(t, h, rv, map[string]any{"item": i2, "decision": "undo"}); got["error"] != "cannot_undo" {
			t.Fatalf("undo of a released place %v", got)
		}
	})

	t.Run("SV-PLACE-16 the description field holds the sender's note, on one line, for a place sent under the rules that say the note is published (agreement 2); for one sent under the first rules it is empty and the page says why; an accepted place then carries the note, as edited, as its description [REQ-23]", func(t *testing.T) {
		h, rv := placeReviewHarness(t)
		a := rkAccount(h, alice)
		proposed(t, h, a, 1, "note", "Brass plaque on the harbour wall,\nleft of the steps.  Easy to miss.", "agreement", map[string]any{"version": 2, "atMs": 1796727000000})
		proposed(t, h, a, 2, "name", "Lifeboat bell", "note", "A bell by the old boathouse door.", "pos", map[string]any{"lat": 54.2, "lon": -3.2, "method": "map"}, "fix", nil, "nearby", []any{})
		c := reviewSession(t, h, owner)
		page := string(h.Do("GET", "/review/places", "", nil, cookie(c)).Raw)
		filled := `name="about" value="Brass plaque on the harbour wall, left of the steps. Easy to miss."`
		if !strings.Contains(page, filled) {
			t.Errorf("the description is not the note on one line:\n%s", page)
		}
		if n := strings.Count(page, `name="about" value=""`); n != 1 {
			t.Errorf("%d empty description fields, want 1 (the place sent under the first rules)", n)
		}
		if n := strings.Count(page, htmlEscape(webtext.Get("page.review.place.note_first_rules"))); n != 1 {
			t.Errorf("the line about the first rules shows %d times, want 1", n)
		}
		if strings.Contains(page, `value="A bell by the old boathouse door."`) {
			t.Error("a note sent under the first rules was put into the description")
		}
		// Accepted as the page would send it: the note, edited, is the description that the export carries.
		got := decidePlace(t, h, rv, map[string]any{"item": itemOf(t, h, rv, 1, "pending"), "decision": "accept", "layer": "plaques",
			"about": "Brass plaque on the harbour wall, left of the steps."})
		if got["state"] != "accepted" || got["about"] != "Brass plaque on the harbour wall, left of the steps." {
			t.Fatalf("accept %v", got)
		}
	})

	t.Run("SV-PLACE-07 /review/places: the tab on every review page, both tabs, the fields filled, the reasons, the geo: links; CSRF and origin on the form; no script, no address [REQ-23]", func(t *testing.T) {
		h, _ := placeReviewHarness(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1"}))
		a := rkAccount(h, alice)
		proposed(t, h, a, 1, "note", "Brass plaque, see https://plaques.example for more.")
		proposed(t, h, a, 2, "name", "Lifeboat bell", "layer", nil, "fix", nil, "nearby", []any{},
			"pos", map[string]any{"lat": 54.12365, "lon": -3.23456, "method": "gps", "accuracyM": 6})
		if res := h.Do("GET", "/review/places", "", nil); res.Status != 303 || res.Header.Get("Location") != "/review/signin" {
			t.Fatalf("without a session: %d", res.Status)
		}
		c := reviewSession(t, h, owner)
		main, csrf := pageCSRF(t, h, c)
		tab := regexp.MustCompile(`<a href="/review/places"( class="on" aria-current="page")?>` + webtext.Get("page.review.place.tab") + ` \(2\)</a>`)
		for _, p := range []string{"/review/suggestions", "/review/photos", "/review/flags", "/review/places"} {
			if page := string(h.Do("GET", p, "", nil, cookie(c)).Raw); !tab.MatchString(page) {
				t.Errorf("%s has no New places tab", p)
			}
		}
		if !regexp.MustCompile(`<a href="/review/places">` + webtext.Get("page.review.place.tab") + ` \(\d+\)</a>`).MatchString(main) {
			t.Error("/review has no New places tab with how many wait")
		}
		res := h.Do("GET", "/review/places", "", nil, cookie(c))
		page := string(res.Raw)
		if res.Status != 200 || res.Header.Get("Referrer-Policy") != "same-origin" || !strings.HasPrefix(res.Header.Get("Content-Security-Policy"), "default-src 'none'") {
			t.Fatalf("page %d %v\n%s", res.Status, res.Header, h.Logs.String())
		}
		for _, want := range []string{
			webtext.Get("page.review.place.title"), "2 waiting to be checked.", "Harbour wall plaque", "Lifeboat bell",
			`name="name" value="Harbour wall plaque"`, `name="lat" value="54.12345"`, `name="lon" value="-3.23456"`, `name="about"`,
			`<option value="plaques" selected>`, `<option value="listed">`, `value="exists"`, "It&#39;s already on the map",
			"geo:54.12345,-3.23456", "geo:54.12361,-3.23411", "By hand, on the map</span>", "<dt>Position</dt><dd>54.12345, -3.23456 ·",
			"Where the phone stood</span>", "<dd>54.12365, -3.23456, ±6 m ·", "<dt>Phone</dt><dd>34 m north-east of the pin, ±9 m ·",
			`">Seal on the slipway</b><span class="small">artwork</span>`, "64 m</span>", ">plaques</p>",
			webtext.Get("page.review.place.layer_unsure"), `">Lifeboat bell</b><span class="small">Layer not known</span><span class="pill wait">`, "Waiting</span><code>", "22 m north</span>",
			"The text contains: a web address", "<dt>Joined</dt>", "<dt>Places sent</dt><dd>0 accepted, 0 not accepted, 2 waiting</dd>", `href="/review/places?tab=accepted"`,
		} {
			if !strings.Contains(page, want) {
				t.Errorf("page lacks %q", want)
			}
		}
		if strings.Contains(page, "<script") || regexp.MustCompile(`(src|href)="https?://`).MatchString(page) || strings.Contains(page, alice) {
			t.Fatal("the page holds a script, an external resource or an address")
		}
		item := regexp.MustCompile(`name="item" value="(\d+)"`).FindStringSubmatch(page)[1]
		form := "item=" + item + "&decision=accept&layer=plaques&name=Harbour+wall+plaque&lat=54.12345&lon=-3.23456&about=&back=waiting"
		if res := h.Do("POST", "/review/places/decide", "", nil, cookie(c), testutil.Form(form)); res.Status != 403 {
			t.Fatalf("no csrf: %d", res.Status)
		}
		if res := h.Do("POST", "/review/places/decide", "", nil, cookie(c), testutil.Form(form+"&csrf="+csrf), testutil.Header("Origin", "https://evil.example")); res.Status != 403 {
			t.Fatalf("other origin: %d", res.Status)
		}
		if n := h.SQLInt("SELECT count(*) FROM proposals WHERE state <> 'pending'"); n != 0 {
			t.Fatal("a refused form decided")
		}
		res = h.Do("POST", "/review/places/decide", "", nil, cookie(c), testutil.Form(strings.Replace(form, "lat=54.12345", "lat=54.3", 1)+"&csrf="+csrf),
			testutil.Header("Origin", testutil.PublicURL))
		if res.Status != 303 || res.Header.Get("Location") != "/review/places?done=too_far" {
			t.Fatalf("too far by form: %d %v", res.Status, res.Header.Get("Location"))
		}
		if page := string(h.Do("GET", "/review/places?done=too_far", "", nil, cookie(c)).Raw); !strings.Contains(page, webtext.Get("page.review.place.err_far")) {
			t.Fatal("the page does not say why")
		}
		res = h.Do("POST", "/review/places/decide", "", nil, cookie(c), testutil.Form(form+"&csrf="+csrf), testutil.Header("Origin", testutil.PublicURL))
		if res.Status != 303 || res.Header.Get("Location") != "/review/places?done=saved" {
			t.Fatalf("accept by form: %d %v", res.Status, res.Header.Get("Location"))
		}
		if n := h.SQLInt("SELECT count(*) FROM proposals WHERE state = 'accepted' AND about IS NULL AND final_name = 'Harbour wall plaque'"); n != 1 {
			t.Fatal("the form did not accept")
		}
		acc := string(h.Do("GET", "/review/places?tab=accepted", "", nil, cookie(c)).Raw)
		for _, want := range []string{"Harbour wall plaque", "<dt>Accepted</dt><dd>8 Dec 2026</dd>", "Goes on with the next update</span>", `value="take_down"`, `value="undo"`, `name="back" value="accepted"`} {
			if !strings.Contains(acc, want) {
				t.Errorf("accepted tab lacks %q", want)
			}
		}
		item2 := itemOfPage(t, string(h.Do("GET", "/review/places", "", nil, cookie(c)).Raw))
		res = h.Do("POST", "/review/places/decide", "", nil, cookie(c), testutil.Form("item="+item2+"&decision=reject&reason=&back=waiting&csrf="+csrf))
		if res.Header.Get("Location") != "/review/places?done=bad_reason" {
			t.Fatalf("reject without a reason: %v", res.Header.Get("Location"))
		}
		h.Do("POST", "/review/places/decide", "", nil, cookie(c), testutil.Form("item="+item2+"&decision=reject&reason=exists&back=waiting&csrf="+csrf))
		page = string(h.Do("GET", "/review/places", "", nil, cookie(c)).Raw)
		if !strings.Contains(page, webtext.Get("page.review.place.empty")) || !strings.Contains(page, "New place at Lifeboat bell: rejected") || !strings.Contains(page, `value="undo"`) {
			t.Fatalf("after the reject:\n%s", page)
		}
		res = h.Do("POST", "/review/mute", "", nil, cookie(c), testutil.Form("author=000000&back=places&csrf="+csrf))
		if res.Header.Get("Location") != "/review/places" {
			t.Fatalf("mute from the places page goes to %v", res.Header.Get("Location"))
		}
		// With places off the tab is gone.
		off, _ := reviewHarness(t)
		oc := reviewSession(t, off, owner)
		if main, _ := pageCSRF(t, off, oc); strings.Contains(main, "/review/places") {
			t.Fatal("places off: /review has the tab")
		}
	})

	t.Run("SV-PLACE-09 mute takes a sender's proposals out of the queue and the notice; their E40 answer is unchanged; unmute brings them back [REQ-23]", func(t *testing.T) {
		h, rv := placeReviewHarness(t)
		m := rkAccount(h, "mallory@example.org")
		proposed(t, h, m, 1)
		before := h.Do("GET", "/v1/me/places", m.Token, nil).Raw
		q := reviewPlaces(t, h, rv, "")["places"].([]any)
		handle := q[0].(map[string]any)["author"].(string)
		if r := h.Do("POST", "/v1/review/mute", rv.Token, map[string]any{"author": handle}); r.Status != 200 {
			t.Fatalf("mute %d %s", r.Status, r.Raw)
		}
		if got := reviewPlaces(t, h, rv, ""); len(got["places"].([]any)) != 0 || got["pending"] != 0.0 {
			t.Fatalf("a muted sender in the queue: %v", got)
		}
		if after := h.Do("GET", "/v1/me/places", m.Token, nil).Raw; string(after) != string(before) {
			t.Fatalf("the sender's answer changed:\n%s\n%s", before, after)
		}
		proposed(t, h, m, 2, "name", "Another plaque")
		h.Do("POST", "/v1/review/unmute", rv.Token, map[string]any{"author": handle})
		if got := reviewPlaces(t, h, rv, ""); len(got["places"].([]any)) != 2 {
			t.Fatalf("after unmute: %v", got)
		}
	})

	t.Run("SV-PLACE-12 the prune: a proposal pending 90 days becomes expired, the sender sees it so; younger or decided ones stay; with places off nothing changes [REQ-23][REQ-14]", func(t *testing.T) {
		h, rv := placeReviewHarness(t)
		a := rkAccount(h, alice)
		proposed(t, h, a, 1, "name", "Old plaque")
		proposed(t, h, a, 2, "name", "Accepted plaque")
		decidePlace(t, h, rv, map[string]any{"item": itemOf(t, h, rv, 2, "pending"), "decision": "accept"})
		h.Clock.Advance(89 * 24 * time.Hour)
		proposed(t, h, a, 3, "name", "Young plaque")
		h.Clock.Advance(24*time.Hour + time.Minute)
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		states := map[string]string{}
		for _, x := range myPlaces(t, h, a.Token) {
			states[x.(map[string]any)["id"].(string)] = x.(map[string]any)["state"].(string)
		}
		if states[placeID(1)] != "expired" || states[placeID(2)] != "accepted" || states[placeID(3)] != "pending" {
			t.Fatalf("states %v", states)
		}
		if n := h.SQLInt("SELECT count(*) FROM proposals WHERE state = 'expired' AND decided_at IS NOT NULL"); n != 1 {
			t.Fatal("no decided_at on the expired row")
		}

		off := testutil.New(t)
		off.MustExec(`INSERT INTO users(id, email, created_at, sync_id) VALUES (50, 'x@example.org', 1, 'syncx')`)
		off.MustExec(`INSERT INTO proposals(id, user_id, name, note, lat5, lon5, method, seen_day, agreement, agreed_at, body_hash, created_at)
			VALUES ('p', 50, 'Old', 'An old proposal.', 5400000, -300000, 'map', '2026-01-01', 1, 1, x'00', 1)`)
		if err := off.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if n := off.SQLInt("SELECT count(*) FROM proposals WHERE state = 'pending'"); n != 1 {
			t.Fatal("places off: the prune expired a proposal")
		}
	})
}

func TestPlaceRules(t *testing.T) {
	t.Run("SV-PLACE-07 /rules holds the part for places while places are on, alone or after the photo rules; with both off it is 404 [REQ-23]", func(t *testing.T) {
		places := testutil.New(t, testutil.WithEnv(map[string]string{"PLACES_ENABLED": "1"}))
		page := string(places.Do("GET", "/rules", "", nil).Raw)
		for _, k := range []string{"title", "places_head", "places_seen", "places_private", "places_copy", "places_enforce", "places_report"} {
			if !strings.Contains(page, htmlEscape(webtext.Get("page.rules."+k))) {
				t.Errorf("places alone: /rules lacks page.rules.%s", k)
			}
		}
		if strings.Contains(page, htmlEscape(webtext.Get("page.rules.own"))) {
			t.Error("places alone: /rules holds the photo rules")
		}
		both := testutil.New(t, testutil.WithEnv(map[string]string{"PLACES_ENABLED": "1", "PHOTOS_ENABLED": "1"}))
		page = string(both.Do("GET", "/rules", "", nil).Raw)
		own, head := strings.Index(page, htmlEscape(webtext.Get("page.rules.own"))), strings.Index(page, webtext.Get("page.rules.places_head"))
		if own < 0 || head < own {
			t.Error("both on: the photo rules then the part for places")
		}
		if r := testutil.New(t).Do("GET", "/rules", "", nil); r.Status != 404 {
			t.Errorf("both off: %d", r.Status)
		}
	})
}

func htmlEscape(s string) string {
	return strings.NewReplacer("&", "&amp;", "'", "&#39;", "<", "&lt;", ">", "&gt;", `"`, "&#34;").Replace(s)
}

func itemOfPage(t *testing.T, page string) string {
	t.Helper()
	m := regexp.MustCompile(`name="item" value="(\d+)"`).FindStringSubmatch(page)
	if m == nil {
		t.Fatalf("no item on the page:\n%s", page)
	}
	return m[1]
}

func TestPlaceReviewNotice(t *testing.T) {
	t.Run("SV-PLACE-10 the review notice counts new places once, as a kind of its own, never as a reminder; a muted sender's brings none; with places off no place state is written [REQ-23][REQ-10]", func(t *testing.T) {
		h, rv := noticeHarness(t, testutil.WithEnv(map[string]string{"PLACES_ENABLED": "1"}), testutil.Unlimited())
		h.Clock.Set(time.UnixMilli(readPlaceFx(t).NowMs))
		a := rkAccount(h, alice)
		check(t, h)
		wantNotices(t, h, 0, "nothing waits")
		proposed(t, h, a, 1)
		check(t, h)
		got := notices(h)
		wantNotices(t, h, 2, "a new place")
		if got[0].Subject != webtext.Plural("mail.notice.subject", 1) || !strings.Contains(got[0].Text, noticeIntro(mail.NoticeCounts{NewPlaces: 1, Places: 1})) ||
			!strings.Contains(got[0].Text, webtext.Plural("mail.notice.places", 1)) {
			t.Fatalf("a place:\n%s\n%s", got[0].Subject, got[0].Text)
		}
		if strings.Contains(got[0].Text, "Harbour") {
			t.Fatal("the notice holds what the sender typed")
		}
		for i := 0; i < 3; i++ {
			h.Clock.Advance(2 * time.Hour)
			check(t, h)
		}
		wantNotices(t, h, 2, "still waiting is no reminder")
		i1 := itemOf(t, h, rv, 1, "pending")
		decidePlace(t, h, rv, map[string]any{"item": i1, "decision": "reject", "reason": "exists"})
		decidePlace(t, h, rv, map[string]any{"item": i1, "decision": "undo"})
		h.Clock.Advance(2 * time.Hour)
		check(t, h)
		wantNotices(t, h, 2, "an undo is not new")

		// A report item and a place at once: two kinds joined.
		proposed(t, h, a, 2, "name", "Second plaque")
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		h.Clock.Advance(2 * time.Hour)
		check(t, h)
		wantNotices(t, h, 4, "a report and a place")
		if want := noticeIntro(mail.NoticeCounts{NewItems: 1, Items: 1, NewPlaces: 1, Places: 2}); !strings.Contains(notices(h)[3].Text, want) {
			t.Fatalf("two kinds:\n%s\nwant %s", notices(h)[3].Text, want)
		}
		if n := h.SQLInt("SELECT count(*) FROM meta WHERE key = 'review_notice_place_seq'"); n != 1 {
			t.Fatal("no place watermark")
		}

		// A muted sender's place is not counted.
		m := rkAccount(h, "mallory@example.org")
		proposed(t, h, m, 3, "name", "Mallory's plaque")
		handle := ""
		for _, x := range reviewPlaces(t, h, rv, "")["places"].([]any) {
			if x.(map[string]any)["id"] == placeID(3) {
				handle = x.(map[string]any)["author"].(string)
			}
		}
		h.Do("POST", "/v1/review/mute", rv.Token, map[string]any{"author": handle})
		h.Clock.Advance(2 * time.Hour)
		check(t, h)
		wantNotices(t, h, 4, "a muted sender's place")

		off, _ := noticeHarness(t)
		b := rkAccount(off, bob)
		rkPost(t, off, b, noteRep("plaques-1201"), 201)
		check(t, off)
		if n := off.SQLInt("SELECT count(*) FROM meta WHERE key = 'review_notice_place_seq'"); n != 0 {
			t.Fatal("places off: a place watermark was written")
		}
	})
}
