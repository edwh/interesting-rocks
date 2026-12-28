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
	t.Run("SV-VISIT-03 nothing but the 404 page answers for a key nobody shares, a visit taken down, a muted or review account's, or one of an account that is gone [REQ-14][REQ-22]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		uploadKey(t, h, rkAccount(h, alice), 1)
		path := shareOf(t, h)
		for _, bad := range []string{"/visit/AAAAAAAAAAAAAAAAAAAAAA", "/visit/x", "/visit/%3Cb%3E", "/visit/AAAAAAAAAAAAAAAAAAAAAA/preview.jpg", "/visit/AAAAAAAAAAAAAAAAAAAAAA/photo.jpg"} {
			noVisit(t, h, bad, "not shared")
		}
		for what, sql := range map[string][2]string{
			"muted":          {"UPDATE users SET muted_at = 1", "UPDATE users SET muted_at = NULL"},
			"review account": {"UPDATE users SET sandbox = 1", "UPDATE users SET sandbox = 0"},
			"unknown place":  {"UPDATE visit_shares SET place_id = 'nowhere'", "UPDATE visit_shares SET place_id = 'plaques-1201'"},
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
		if again := shareOf(t, h, func(s *visits.Share) { s.Credit, s.Words = "", "" }); again != path {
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
