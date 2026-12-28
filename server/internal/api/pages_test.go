package api_test

import (
	"regexp"
	"strings"
	"testing"

	"interestingrocks/internal/testutil"
	"interestingrocks/internal/webtext"
)

func TestHomeAndRobots(t *testing.T) {
	t.Run("SV-PAGE-50 / is a short page in the catalogue's words linking to /privacy and /account/delete, with the page security headers [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		r := h.Do("GET", "/", "", nil)
		body := string(r.Raw)
		if r.Status != 200 || !strings.HasPrefix(r.Header.Get("Content-Type"), "text/html") {
			t.Fatalf("%d %v", r.Status, r.Header)
		}
		if !strings.Contains(r.Header.Get("Content-Security-Policy"), "default-src 'none'") || r.Header.Get("X-Frame-Options") != "DENY" {
			t.Fatalf("page headers missing: %v", r.Header)
		}
		for _, want := range []string{
			"<h1>" + webtext.Get("page.home.title") + "</h1>", webtext.Get("page.home.body"),
			`<a href="/privacy">` + webtext.Get("page.home.privacy") + "</a>", `<a href="/account/delete">` + webtext.Get("page.home.delete") + "</a>",
		} {
			if !strings.Contains(body, want) {
				t.Errorf("lacks %q in\n%s", want, body)
			}
		}
		if hd := h.Do("HEAD", "/", "", nil); hd.Status != 200 {
			t.Fatalf("HEAD /: %d", hd.Status)
		}
	})

	t.Run("SV-PAGE-51 /robots.txt is plain text asking every robot to stay out [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		r := h.Do("GET", "/robots.txt", "", nil)
		if r.Status != 200 || !strings.HasPrefix(r.Header.Get("Content-Type"), "text/plain") {
			t.Fatalf("%d %v", r.Status, r.Header)
		}
		if string(r.Raw) != "User-agent: *\nDisallow: /\n" {
			t.Fatalf("body %q", r.Raw)
		}
	})

	t.Run("SV-PAGE-52 the home page answers / only: any other unknown path is still 404 and a POST to / is refused [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		for _, p := range []string{"/nothing-here", "/index.html", "/privacy/x"} {
			if r := h.Do("GET", p, "", nil); r.Status != 404 {
				t.Errorf("GET %s: %d", p, r.Status)
			}
		}
		if r := h.Do("POST", "/", "", nil, testutil.Form("a=b")); r.Status != 405 && r.Status != 404 {
			t.Errorf("POST /: %d", r.Status)
		}
	})
}

// externalRE finds what a page must not hold: a script, an image or other embedded resource, or a link or form
// that leaves this server.
var externalRE = regexp.MustCompile(`(?i)<script|<img|<iframe|<link|<object|<embed|\ssrc=|(href|action)="(https?:)?//|url\(`)

func TestPagesNoExternalResources(t *testing.T) {
	t.Run("SV-PAGE-53 TestPages_NoExternalResources: every page the server renders has no script, no embedded resource and no link or form to another host [REQ-14][REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		c := reviewSession(t, h, "owner@example.org")
		pages := []struct {
			path string
			mods []testutil.Mod
		}{
			{"/", nil}, {"/privacy", nil}, {"/signin?t=abc", nil}, {"/signin", nil}, {"/account/delete", nil},
			{"/account/delete/confirm?t=abc", nil}, {"/review/signin", nil}, {"/review/session?t=abc", nil},
			{"/review", []testutil.Mod{cookie(c)}}, {"/review/suggestions", []testutil.Mod{cookie(c)}},
		}
		for _, p := range pages {
			r := h.Do("GET", p.path, "", nil, p.mods...)
			want := 200
			if strings.HasPrefix(p.path, "/review/session") { // a link that is not one
				want = 400
			}
			if r.Status != want || !strings.HasPrefix(r.Header.Get("Content-Type"), "text/html") {
				t.Errorf("%s: %d %s", p.path, r.Status, r.Header.Get("Content-Type"))
				continue
			}
			if m := externalRE.FindString(string(r.Raw)); m != "" {
				t.Errorf("%s holds %q", p.path, m)
			}
		}
	})
}
