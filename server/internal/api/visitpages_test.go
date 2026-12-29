package api_test

import (
	"bytes"
	"context"
	"html"
	"image"
	"regexp"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/testutil"
	"interestingrocks/internal/visits"
)

// A shared visit's page, photo and preview through the whole server (docs/app/design/server.md section 18). Every visit
// and place here is made up.

// shareOf shares a visit of alice's to the made-up plaque, with her photo photoID(1), and gives its address.
func shareOf(t *testing.T, h *testutil.Harness, mods ...func(*visits.Share)) string {
	t.Helper()
	s := visits.Share{UserID: h.SQLInt("SELECT id FROM users WHERE email = ?", alice), PlaceID: "plaques-1201", Day: "2026-12-08", PhotoID: photoID(1), Credit: "Ada L.", Words: "Found it at last."}
	for _, m := range mods {
		m(&s)
	}
	key, err := visits.Make(context.Background(), h.DB, h.Clock.Now(), s)
	if err != nil {
		t.Fatal(err)
	}
	return "/visit/" + key
}

func TestVisitPages(t *testing.T) {
	const site = testutil.PublicURL
	noVisit := func(t *testing.T, h *testutil.Harness, path, why string) {
		t.Helper()
		h.Clock.Advance(time.Minute) // the limits refill
		r := h.Do("GET", path, "", nil)
		if r.Status != 404 || !strings.Contains(string(r.Raw), "This visit isn&#39;t shared any more") || strings.Contains(string(r.Raw), "og:") || r.Header.Get("Cache-Control") != "no-store" || r.Header.Get("X-Robots-Tag") != "noindex" {
			t.Errorf("%s: %s is %d %v", why, path, r.Status, r.Header)
		}
	}
	t.Run("SV-VISIT-01 a shared visit's page leads with the person's photo, before it is checked, then whose visit it was, where, when and their words; its tags give the preview; search engines are told to leave it [REQ-22]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		d := rkAccount(h, alice)
		key := uploadKey(t, h, d, 1)
		path := shareOf(t, h)
		r := h.Do("GET", path, "", nil)
		if r.Status != 200 || r.Header.Get("Content-Type") != "text/html; charset=utf-8" || r.Header.Get("Cache-Control") != "no-cache" || r.Header.Get("X-Robots-Tag") != "noindex" {
			t.Fatalf("%d %v", r.Status, r.Header)
		}
		m := metaOf(r.Raw)
		for k, want := range map[string]string{
			"og:title": "Ada L. visited Blue plaque, Ada Lovelace", "og:url": site + path, "og:site_name": "rocks.example.org", "robots": "noindex",
			"og:description": "“Found it at last.” St James's Square, London, 8 December 2026. Shared from interesting-rocks.org, a free app and map of Britain's odd corners.",
			"og:image:type":  "image/jpeg", "og:image:width": "1200", "og:image:height": "630", "twitter:card": "summary_large_image",
		} {
			if m[k] != want {
				t.Errorf("%s: %q, want %q", k, m[k], want)
			}
		}
		if !regexp.MustCompile(`^` + regexp.QuoteMeta(site+path) + `/preview\.jpg\?v=[0-9a-f]{12}$`).MatchString(m["og:image"]) {
			t.Errorf("og:image %q", m["og:image"])
		}
		page := html.UnescapeString(string(r.Raw))
		at := 0
		for _, want := range []string{`<img src="` + path + `/photo.jpg"`, "Photo: Ada L., ", "CC BY-SA 4.0", "Ada L. visited", "<h1>Blue plaque, Ada Lovelace</h1>", "St James's Square, London · 8 December 2026",
			"<blockquote>Found it at last.</blockquote>", `href="/map/#plaques-1201"`, `href="/place/plaques-1201"`, "What's near you?", "https://apps.apple.com/", "https://play.google.com/"} {
			i := strings.Index(page[at:], want)
			if i < 0 {
				t.Fatalf("no %q after %d", want, at)
			}
			at += i
		}
		if strings.Contains(strings.ToLower(page), "<script") || strings.Contains(page, "ZgotmplZ") || strings.Contains(page, alice) || strings.Contains(page, key) {
			t.Error("a script, a value the template refused, the person's address or the photo's own key is in the page")
		}
		p := h.Do("GET", path+"/preview.jpg", "", nil)
		if cfg, kind, err := image.DecodeConfig(bytes.NewReader(p.Raw)); p.Status != 200 || err != nil || kind != "jpeg" || cfg.Width != 1200 || cfg.Height != 630 || p.Header.Get("Content-Type") != "image/jpeg" || p.Header.Get("Cross-Origin-Resource-Policy") != "cross-origin" {
			t.Errorf("preview %d %v %s %v", p.Status, cfg, kind, p.Header)
		}
		f := h.Do("GET", path+"/photo.jpg", "", nil)
		if _, kind, err := image.DecodeConfig(bytes.NewReader(f.Raw)); f.Status != 200 || err != nil || kind != "jpeg" || f.Header.Get("Cache-Control") != "no-cache" {
			t.Errorf("photo %d %v", f.Status, f.Header)
		}
		for what, a := range map[string]*testutil.Response{path: r, path + "/preview.jpg": p, path + "/photo.jpg": f} {
			if again := h.Do("GET", what, "", nil, testutil.Header("If-None-Match", a.Header.Get("ETag"))); again.Status != 304 {
				t.Errorf("%s again: %d", what, again.Status)
			}
		}
		if own := h.Do("GET", "/photos/"+key+"-d.jpg", "", nil); own.Status != 404 {
			t.Errorf("the unchecked photo has a public address too: %d", own.Status)
		}
	})
	t.Run("SV-VISIT-02 a photo refused, taken down, removed, out of date or hidden by reports leaves the page, its address and the preview at once; the visit stays, and so it is with photos off or none chosen [REQ-22]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		key := uploadKey(t, h, rkAccount(h, alice), 1)
		path := shareOf(t, h)
		shown := func(what string, want bool) {
			t.Helper()
			h.Clock.Advance(time.Minute)
			r := h.Do("GET", path, "", nil)
			kind := map[bool]string{true: "image/jpeg", false: "image/png"}[want]
			if has := strings.Contains(string(r.Raw), "/photo.jpg"); r.Status != 200 || has != want || metaOf(r.Raw)["og:image:type"] != kind {
				t.Errorf("%s: page %d, photo %v, preview %s", what, r.Status, has, metaOf(r.Raw)["og:image:type"])
			}
			if p := h.Do("GET", path+"/preview.jpg", "", nil); p.Status != 200 || p.Header.Get("Content-Type") != kind {
				t.Errorf("%s: preview %d %s", what, p.Status, p.Header.Get("Content-Type"))
			}
			if want {
				if f := h.Do("GET", path+"/photo.jpg", "", nil); f.Status != 200 {
					t.Errorf("%s: photo %d", what, f.Status)
				}
			} else {
				noVisit(t, h, path+"/photo.jpg", what)
			}
		}
		shown("waiting", true)
		for _, state := range []string{"rejected", "removed", "taken_down", "expired"} {
			setState(h, key, state, h.Clock.Now())
			shown(state, false)
		}
		setState(h, key, "accepted", h.Clock.Now())
		shown("accepted", true)
		h.MustExec("UPDATE photos SET hidden = 1")
		shown("hidden", false)
		h.MustExec("UPDATE photos SET hidden = 0")
		if again := shareOf(t, h, func(s *visits.Share) { s.PhotoID = "" }); again != path {
			t.Fatalf("the same visit has another address: %s, %s", path, again)
		}
		shown("none chosen", false)
		off, _ := placePagesOn(t, map[string]string{"PHOTOS_ENABLED": ""})
		rkAccount(off, alice)
		if r := off.Do("GET", shareOf(t, off), "", nil); r.Status != 200 || strings.Contains(string(r.Raw), "/photo.jpg") {
			t.Errorf("photos off: %d", r.Status)
		}
	})
	t.Run("SV-VISIT-03 nothing but the 404 page answers for a key nobody shares, a visit taken down, a muted account's, or one of an account that is gone [REQ-14][REQ-22]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		uploadKey(t, h, rkAccount(h, alice), 1)
		path := shareOf(t, h)
		for _, bad := range []string{"/visit/AAAAAAAAAAAAAAAAAAAAAA", "/visit/x", "/visit/%3Cb%3E", "/visit/AAAAAAAAAAAAAAAAAAAAAA/preview.jpg", "/visit/AAAAAAAAAAAAAAAAAAAAAA/photo.jpg"} {
			noVisit(t, h, bad, "not shared")
		}
		for what, sql := range map[string][2]string{
			"muted":         {"UPDATE users SET muted_at = 1", "UPDATE users SET muted_at = NULL"},
			"unknown place": {"UPDATE visit_shares SET place_id = 'nowhere'", "UPDATE visit_shares SET place_id = 'plaques-1201'"},
		} {
			h.MustExec(sql[0])
			for _, part := range []string{"", "/preview.jpg", "/photo.jpg"} {
				noVisit(t, h, path+part, what)
			}
			h.MustExec(sql[1])
		}
		if r := h.Do("GET", path, "", nil); r.Status != 200 {
			t.Fatalf("put back: %d", r.Status)
		}
		if err := visits.Remove(context.Background(), h.DB, strings.TrimPrefix(path, "/visit/")); err != nil {
			t.Fatal(err)
		}
		noVisit(t, h, path, "taken down")
		path = shareOf(t, h)
		h.MustExec("DELETE FROM users WHERE email = ?", alice)
		if n := h.SQLInt("SELECT count(*) FROM visit_shares"); n != 0 {
			t.Errorf("%d shared visits outlive their account", n)
		}
		noVisit(t, h, path, "account gone")
		off := testutil.New(t)
		if r := off.Do("GET", "/visit/AAAAAAAAAAAAAAAAAAAAAA", "", nil); r.Status != 404 || r.JSON()["error"] == nil {
			t.Errorf("with PLACE_PAGES_DB empty: %d", r.Status)
		}
	})
	t.Run("SV-VISIT-04 whatever a person wrote is text; a visit with no name and no words says neither; a place that has a new id since is found; sharing again keeps the address and takes the new words [REQ-22]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		uploadKey(t, h, rkAccount(h, alice), 1)
		path := shareOf(t, h, func(s *visits.Share) {
			s.Credit, s.Words = `"><script>alert(1)</script>`, "one\n<img src=x onerror=alert(2)>"
		})
		page := string(h.Do("GET", path, "", nil).Raw)
		if strings.Contains(page, "<script") || strings.Contains(page, "<img src=x") || !strings.Contains(page, "one\n&lt;img src=x") {
			t.Error("what the person wrote is not text")
		}
		if again := shareOf(t, h, func(s *visits.Share) { s.Credit, s.Words, s.PhotoID = "", "", "" }); again != path { // a photo brings its name
			t.Fatalf("another address: %s", again)
		}
		r := h.Do("GET", path, "", nil)
		if m := metaOf(r.Raw); m["og:title"] != "Visited Blue plaque, Ada Lovelace" || strings.Contains(m["og:description"], "“") || strings.Contains(string(r.Raw), "<blockquote>") {
			t.Errorf("no name, no words: %q %q", m["og:title"], m["og:description"])
		}
		if strings.Contains(string(r.Raw), `class="state"`) {
			t.Error("a condition nobody gave")
		}
		h.MustExec("UPDATE visit_shares SET place_id = 'old-plaque'")
		if r := h.Do("GET", path, "", nil); r.Status != 200 || !strings.Contains(string(r.Raw), `href="/place/plaques-1201"`) {
			t.Errorf("under its old id: %d", r.Status)
		}
	})
	t.Run("SV-VISIT-05 the condition the person found the place in stands small under their words, in the app's words, for as long as their report stands [REQ-22]", func(t *testing.T) {
		anyAge(t)
		h, _ := placePagesOn(t, nil)
		d := rkAccount(h, alice)
		r := rkRep("plaques-1201", "plaques").with("condition", "very_poor", "needs", []string{"other", "vegetation", "path"})
		rkPost(t, h, d, r, 201)
		path := shareOf(t, h, func(s *visits.Share) { s.Report = r.id() })
		state := func() string {
			h.Clock.Advance(time.Minute)
			m := regexp.MustCompile(`</blockquote>\s*<p class="state">([^<]*)</p>`).FindSubmatch(h.Do("GET", path, "", nil).Raw)
			if m == nil {
				return ""
			}
			return html.UnescapeString(string(m[1]))
		}
		if got := state(); got != "Condition: very poor · The way in is poor · Overgrown" {
			t.Errorf("%q", got)
		}
		h.MustExec("UPDATE reports SET condition = 'cant_tell', needs = ''")
		if got := state(); got != "" {
			t.Errorf("cannot tell: %q", got)
		}
		h.MustExec("UPDATE reports SET condition = 'fair'")
		if got := state(); got != "Condition: fair" {
			t.Errorf("%q", got)
		}
		h.MustExec("UPDATE reports SET status = 'withdrawn'")
		if got := state(); got != "" {
			t.Errorf("the report was withdrawn: %q", got)
		}
	})
}

func TestVisitShare(t *testing.T) {
	setup := func(t *testing.T) (*testutil.Harness, testutil.Device) {
		h, _ := placePagesOn(t, map[string]string{"COMMENTS_ENABLED": "1"})
		h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs)) // a comment's id is made at this instant
		return h, rkAccount(h, alice)
	}
	ask := func(h *testutil.Harness, d testutil.Device, kv ...any) *testutil.Response {
		b := map[string]any{"placeId": "plaques-1201", "day": "2026-12-08"}
		for i := 0; i+1 < len(kv); i += 2 {
			b[kv[i].(string)] = kv[i+1]
		}
		return h.Do("POST", "/v1/visits/share", d.Token, b)
	}
	get := func(h *testutil.Harness, path string) (int, string) {
		h.Clock.Advance(time.Minute)
		r := h.Do("GET", path, "", nil)
		return r.Status, html.UnescapeString(string(r.Raw))
	}
	t.Run("SV-VISIT-10 a store's reviewer sees what everyone sees: a visit shared from the review account has its page and its photo, nothing of it is on the place's own page, and the account's next sign-in takes it all away [REQ-07][REQ-22]", func(t *testing.T) {
		const review = "abcdefghijklmnopqrstu@review.invalid"
		h, _ := placePagesOn(t, map[string]string{"COMMENTS_ENABLED": "1", "REVIEW_EMAIL": review})
		h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
		d, e := h.NewDevice(), h.NewDevice()
		start(h, d, review)
		uploadKey(t, h, d, 1)
		postComment(h, d.Token, commentRec(t, 1, "placeId", "plaques-1201", "text", "Worth the walk."))
		r := ask(h, d, "photo", photoID(1), "comment", commentID(1))
		if r.Status != 200 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		path := "/visit/" + r.Str("key")
		page := h.Do("GET", path, "", nil)
		if page.Status != 200 || !strings.Contains(string(page.Raw), "photo.jpg") || !strings.Contains(string(page.Raw), "Worth the walk.") {
			t.Errorf("the page of the review account's visit: %d", page.Status)
		}
		for _, part := range []string{"/photo.jpg", "/preview.jpg"} {
			if p := h.Do("GET", path+part, "", nil); p.Status != 200 {
				t.Errorf("%s: %d", part, p.Status)
			}
		}
		h.MustExec("UPDATE photos SET state = 'accepted'")
		h.MustExec("UPDATE comments SET state = 'accepted'")
		if own := string(h.Do("GET", "/place/plaques-1201", "", nil).Raw); strings.Contains(own, "/photos/") || strings.Contains(own, "Worth the walk.") {
			t.Error("something of the review account is on the place's own page")
		}
		start(h, e, review)
		for _, tbl := range []string{"visit_shares", "photos", "comments"} {
			if n := h.SQLInt("SELECT count(*) FROM " + tbl); n != 0 {
				t.Errorf("%s has %d rows after the review account's next sign-in", tbl, n)
			}
		}
		if p := h.Do("GET", path, "", nil); p.Status != 404 {
			t.Errorf("the page after the next sign-in: %d", p.Status)
		}
	})
	t.Run("SV-VISIT-06 E54: a person shares a visit before its photo and comment have arrived; the page takes each as it comes, with the name on it, and loses one that is refused; asked again, the address is the same [REQ-22]", func(t *testing.T) {
		h, d := setup(t)
		r := ask(h, d, "photo", photoID(1), "comment", commentID(1))
		key := r.Str("key")
		if r.Status != 200 || !visits.KeyRE.MatchString(key) || r.Str("url") != testutil.PublicURL+"/visit/"+key {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		path := "/visit/" + key
		if st, page := get(h, path); st != 200 || !strings.Contains(page, `<p class="lead">Visited</p>`) || strings.Contains(page, "photo.jpg") || strings.Contains(page, "<blockquote>") {
			t.Errorf("before anything has come: %d", st)
		}
		photoKey := uploadKey(t, h, d, 1)
		if _, page := get(h, path); !strings.Contains(page, "photo.jpg") || !strings.Contains(page, `<p class="lead">Ada L. visited</p>`) {
			t.Error("the photo has come, and it or the name on it does not show")
		}
		c := commentOf(t, postComment(h, d.Token, commentRec(t, 1, "placeId", "plaques-1201", "text", "Worth the walk.")))
		if _, page := get(h, path); !strings.Contains(page, "<blockquote>Worth the walk.</blockquote>") {
			t.Error("the comment has come, and does not show")
		}
		h.MustExec("UPDATE comments SET state = 'rejected' WHERE key = ?", c["key"])
		setState(h, photoKey, "rejected", h.Clock.Now())
		if _, page := get(h, path); strings.Contains(page, "photo.jpg") || strings.Contains(page, "<blockquote>") || !strings.Contains(page, `<p class="lead">Visited</p>`) {
			t.Error("both refused: one still shows, or the name that came with them")
		}
		if again := ask(h, d); again.Str("key") != key {
			t.Errorf("again: %s", again.Raw)
		}
		if other := ask(h, d, "day", "2026-12-07"); other.Status != 200 || other.Str("key") == key {
			t.Errorf("another day: %s", other.Raw)
		}
		if n := h.SQLInt("SELECT count(*) FROM visit_shares WHERE words <> '' OR credit <> ''"); n != 0 {
			t.Error("words or a name are kept beside the comment and the photo they come from")
		}
	})
	t.Run("SV-VISIT-07 the page goes when the person takes the place off their visited list, and comes back with it; a mark the phone moved to the place's new id is not a removal [REQ-09][REQ-22]", func(t *testing.T) {
		h, d := setup(t)
		path := "/visit/" + ask(h, d, "placeId", "old-plaque").Str("key") // an old id is taken as the new one
		if n := h.SQLInt("SELECT count(*) FROM visit_shares WHERE place_id = 'plaques-1201'"); n != 1 {
			t.Fatal("the share is not under the place's present id")
		}
		at := h.Clock.Now().UnixMilli()
		mark := func(place string, present bool) {
			t.Helper()
			at++
			if r := h.Do("POST", "/v1/sync", d.Token, map[string]any{"items": []any{syncRow("visited", place, present, at)}}); r.Status != 200 {
				t.Fatalf("%d %s", r.Status, r.Raw)
			}
		}
		want := func(what string, status int) {
			t.Helper()
			for _, part := range []string{"", "/preview.jpg"} {
				if st, _ := get(h, path+part); st != status {
					t.Errorf("%s: %s%s is %d", what, path, part, st)
				}
			}
		}
		want("no mark has come yet", 200)
		mark("plaques-1201", true)
		want("marked", 200)
		mark("plaques-1201", false)
		want("taken off", 404)
		mark("plaques-1201", true)
		want("marked again", 200)
		h.MustExec("UPDATE visit_shares SET place_id = 'old-plaque'")
		mark("old-plaque", false)
		want("the mark moved to the new id", 200)
		mark("plaques-1201", false)
		want("then taken off", 404)
	})
	t.Run("SV-VISIT-11 a visit shared under the place's old id, and taken off the list under that old id, takes the page down; marked again under either id, it comes back [REQ-09][REQ-22]", func(t *testing.T) {
		h, d := setup(t)
		path := "/visit/" + ask(h, d, "placeId", "old-plaque").Str("key") // stored under plaques-1201
		at := h.Clock.Now().UnixMilli()
		mark := func(place string, present bool) {
			t.Helper()
			at++
			if r := h.Do("POST", "/v1/sync", d.Token, map[string]any{"items": []any{syncRow("visited", place, present, at)}}); r.Status != 200 {
				t.Fatalf("%d %s", r.Status, r.Raw)
			}
		}
		want := func(what string, status int) {
			t.Helper()
			for _, part := range []string{"", "/preview.jpg"} {
				if st, _ := get(h, path+part); st != status {
					t.Errorf("%s: %s%s is %d", what, path, part, st)
				}
			}
		}
		mark("old-plaque", true) // the phone's data still has the old id
		want("marked under the old id", 200)
		mark("old-plaque", false)
		want("taken off under the old id", 404)
		mark("plaques-1201", true)
		want("marked again under the new id", 200)
	})
	t.Run("SV-VISIT-08 who may ask and for what: an account only, a place the pages know, a real day not to come, ids as the app makes them, twenty at once; a repeat costs no address [REQ-14][REQ-22]", func(t *testing.T) {
		h, d := setup(t)
		if r := ask(h, h.NewDevice()); r.Status != 401 && r.Status != 403 {
			t.Errorf("not signed in: %d", r.Status)
		}
		if r := h.Do("POST", "/v1/visits/share", "", map[string]any{}); r.Status != 401 {
			t.Errorf("no device: %d", r.Status)
		}
		for what, c := range map[string]struct {
			key    string
			value  any
			status int
		}{
			"unknown place": {"placeId", "nowhere", 404}, "no place": {"placeId", "", 404}, "not a day": {"day", "2026-02-30", 400}, "next week": {"day", "2026-12-15", 400}, "long ago": {"day", "1066-10-14", 400},
			"a photo's name": {"photo", "../../etc", 400}, "a comment's text": {"comment", "hello", 400}, "a report's number": {"report", "24", 400}, "a number": {"photo", 7, 400},
		} {
			if r := ask(h, d, c.key, c.value); r.Status != c.status {
				t.Errorf("%s: %d %s", what, r.Status, r.Raw)
			}
		}
		h.Clock.Advance(time.Hour)
		for range 20 {
			if r := ask(h, d); r.Status != 200 {
				t.Fatalf("%d %s", r.Status, r.Raw)
			}
		}
		if r := ask(h, d); r.Status != 429 {
			t.Errorf("the twenty-first at once: %d", r.Status)
		}
		if n := h.SQLInt("SELECT count(*) FROM visit_shares"); n != 1 {
			t.Errorf("%d addresses for one visit", n)
		}
		off := testutil.New(t)
		if r := off.Do("POST", "/v1/visits/share", rkAccount(off, alice).Token, map[string]any{"placeId": "plaques-1201", "day": "2026-12-08"}); r.Status != 404 {
			t.Errorf("with PLACE_PAGES_DB empty: %d", r.Status)
		}
	})
}

func TestVisitShareEdited(t *testing.T) {
	t.Run("SV-VISIT-09 a visit edited after it was shared shows what it says now: the new comment, the new photo and the new condition take the place of those that are gone; a photo left out on purpose stays out [REQ-22]", func(t *testing.T) {
		anyAge(t)
		h, _ := placePagesOn(t, map[string]string{"COMMENTS_ENABLED": "1"})
		h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
		d := rkAccount(h, alice)
		report := func(condition string) rep {
			r := rkRep("plaques-1201", "plaques").with("condition", condition)
			rkPost(t, h, d, r, 201)
			return r
		}
		first := report("good")
		k1 := uploadKey(t, h, d, 1)
		c1 := commentOf(t, postComment(h, d.Token, commentRec(t, 1, "placeId", "plaques-1201", "text", "As I first wrote it.")))
		share := func(kv ...any) string {
			b := map[string]any{"placeId": "plaques-1201", "day": "2026-12-08"}
			for i := 0; i+1 < len(kv); i += 2 {
				b[kv[i].(string)] = kv[i+1]
			}
			r := h.Do("POST", "/v1/visits/share", d.Token, b)
			if r.Status != 200 {
				t.Fatalf("%d %s", r.Status, r.Raw)
			}
			return "/visit/" + r.Str("key")
		}
		path := share("report", first.id(), "photo", photoID(1), "comment", commentID(1))
		get := func() string {
			h.Clock.Advance(time.Minute)
			return html.UnescapeString(string(h.Do("GET", path, "", nil).Raw))
		}
		before := metaOf([]byte(get()))["og:image"]
		if p := get(); !strings.Contains(p, "As I first wrote it.") || !strings.Contains(p, "Condition: good") || !strings.Contains(p, "photo.jpg") {
			t.Fatal("as shared, something is missing")
		}
		// as the app edits: the new one is sent, then the old one goes
		second := report("fair")
		h.Do("DELETE", "/v1/reports/"+first.id(), d.Token, nil)
		postComment(h, d.Token, commentRec(t, 2, "placeId", "plaques-1201", "text", "Better words."))
		h.Do("DELETE", "/v1/comments/"+commentID(1), d.Token, nil)
		k2 := uploadKey(t, h, d, 2)
		h.Do("DELETE", "/v1/photos/"+photoID(1), d.Token, nil)
		p := get()
		if !strings.Contains(p, "<blockquote>Better words.</blockquote>") || !strings.Contains(p, "Condition: fair") || !strings.Contains(p, "photo.jpg") {
			t.Errorf("edited: %v %v %v", strings.Contains(p, "Better words."), strings.Contains(p, "Condition: fair"), strings.Contains(p, "photo.jpg"))
		}
		if after := metaOf([]byte(p))["og:image"]; after == before {
			t.Error("the preview's address is the same, so Facebook would keep the old picture")
		}
		// a visit logged again with nothing said does not wipe out the condition
		rkPost(t, h, d, rkRep("plaques-1201", "plaques"), 201)
		if !strings.Contains(get(), "Condition: fair") {
			t.Error("a bare report took the condition away")
		}
		_ = second
		if share() != path {
			t.Fatal("another address")
		}
		if strings.Contains(get(), "photo.jpg") {
			t.Error("the photo was left out when the visit was shared again, and it shows")
		}
		for _, k := range []string{k1, k2, c1["key"].(string)} {
			if strings.Contains(p, k) {
				t.Error("a key of the photo or the comment is in the page")
			}
		}
	})
}
