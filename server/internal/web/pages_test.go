package web

import (
	"context"
	"errors"
	"html/template"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"interestingrocks/internal/privacy"
	"interestingrocks/internal/webtext"
)

// repoFile reads a file of the repository by walking up from the test's folder.
func repoFile(t *testing.T, rel string) string {
	t.Helper()
	dir, _ := os.Getwd()
	for i := 0; i < 8; i++ {
		b, err := os.ReadFile(filepath.Join(dir, rel))
		if err == nil {
			return string(b)
		}
		dir = filepath.Dir(dir)
	}
	t.Fatalf("%s not found above the test folder", rel)
	return ""
}

func get(h http.HandlerFunc, target string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h(rec, httptest.NewRequest("GET", target, nil))
	return rec
}

func post(h http.HandlerFunc, target, form string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", target, strings.NewReader(form))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	h(rec, req)
	return rec
}

func htmlEscape(s string) string { return template.HTMLEscapeString(s) }

var values = NoticeValues{Owner: "Ada Example", Contact: "owner@example.org", Mailer: "", DeleteURL: "https://rocks.example.org/account/delete", LogDays: "14"}

func TestPrivacyNotice(t *testing.T) {
	t.Run("SV-PAGE-20 the embedded notice is the same as core/text/privacy.en-GB.md (run node scripts/app/gen-server-privacy.mjs when it is not) [REQ-14]", func(t *testing.T) {
		if want := repoFile(t, "core/text/privacy.en-GB.md"); NoticeSource() != want {
			t.Fatal("server/internal/web/privacy.en-GB.md is stale: run node scripts/app/gen-server-privacy.mjs")
		}
	})

	t.Run("SV-PAGE-21 /privacy shows every heading of the notice, the owner's values filled in, and a plain marker for a value not configured [REQ-14][REQ-17]", func(t *testing.T) {
		rec := get(PrivacyPage(values), "/privacy")
		body := rec.Body.String()
		if rec.Code != 200 || !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/html") {
			t.Fatalf("%d %v", rec.Code, rec.Header())
		}
		for _, line := range strings.Split(NoticeSource(), "\n") {
			if strings.HasPrefix(line, "## ") {
				if h := strings.TrimPrefix(line, "## "); !strings.Contains(body, "<h2>"+h+"</h2>") {
					t.Errorf("heading %q missing", h)
				}
			}
		}
		for _, want := range []string{"<h1>Privacy notice</h1>", "Ada Example", "owner@example.org", "https://rocks.example.org/account/delete", "kept for 14 days", "[MAIL_PROVIDER]", "<li>", "postcodes.io", "13 and over"} {
			if !strings.Contains(body, want) {
				t.Errorf("page lacks %q", want)
			}
		}
		if regexp.MustCompile(`\{[a-z_]+\}`).MatchString(body) {
			t.Errorf("an unfilled placeholder: %s", regexp.MustCompile(`\{[a-z_]+\}`).FindString(body))
		}
		empty := get(PrivacyPage(NoticeValues{DeleteURL: "x", LogDays: "14"}), "/privacy").Body.String()
		for _, marker := range []string{"[OWNER_NAME]", "[OWNER_CONTACT_EMAIL]", "[MAIL_PROVIDER]"} {
			if !strings.Contains(empty, marker) {
				t.Errorf("no marker %s when unset", marker)
			}
		}
	})

	t.Run("SV-PAGE-22 values are escaped, never markup [REQ-14]", func(t *testing.T) {
		v := values
		v.Owner = `<script>alert(1)</script>`
		body := get(PrivacyPage(v), "/privacy").Body.String()
		if strings.Contains(body, "<script>") || !strings.Contains(body, "&lt;script&gt;") {
			t.Fatal("owner name not escaped")
		}
	})

	t.Run("SV-PAGE-23 the markdown subset: headings, paragraphs joined across lines, list items with continuation lines [REQ-14]", func(t *testing.T) {
		title, blocks := parseNotice("# T\n\n## H\n\nOne\ntwo.\n\n- a\n  b\n- c\n\nEnd.\n")
		if title != "T" || len(blocks) != 4 {
			t.Fatalf("%q %+v", title, blocks)
		}
		if blocks[0].Heading != "H" || blocks[1].Text != "One two." || strings.Join(blocks[2].Items, "|") != "a b|c" || blocks[3].Text != "End." {
			t.Fatalf("%+v", blocks)
		}
	})
}

func TestDeletePages(t *testing.T) {
	t.Run("SV-PAGE-30 GET /account/delete is a form for the address that says what deletion does, with no script and no remote resource [REQ-14]", func(t *testing.T) {
		rec := get(DeleteFormPage, "/account/delete")
		body := rec.Body.String()
		for _, key := range []string{"page.delete.title", "page.delete.body", "page.delete.email", "page.delete.send"} {
			if !strings.Contains(body, htmlEscape(webtext.Get(key))) {
				t.Errorf("lacks %s", key)
			}
		}
		if !strings.Contains(body, `<form method="post" action="/account/delete">`) || !strings.Contains(body, `type="email" name="email"`) {
			t.Fatal(body)
		}
		if strings.Contains(body, "<script") || regexp.MustCompile(`(src|href)="https?://`).MatchString(body) {
			t.Fatal("script or remote resource")
		}
	})

	t.Run("SV-PAGE-31 TestPages_DeleteFormNeutralAnswer: POST answers the same page for any address and hands it on only after the answer is written [REQ-14]", func(t *testing.T) {
		var asked []string
		var wroteFirst []bool
		var rec *httptest.ResponseRecorder
		h := DeleteFormPost(func(ctx context.Context, email string) {
			asked = append(asked, email)
			wroteFirst = append(wroteFirst, rec.Body.Len() > 0)
		})
		var bodies []string
		for _, form := range []string{"email=alice%40example.org", "email=nobody%40example.org", "email=not-an-address", ""} {
			rec = httptest.NewRecorder()
			req := httptest.NewRequest("POST", "/account/delete", strings.NewReader(form))
			req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
			h(rec, req)
			if rec.Code != 200 {
				t.Fatalf("%s: %d", form, rec.Code)
			}
			bodies = append(bodies, rec.Body.String())
		}
		for _, b := range bodies[1:] {
			if b != bodies[0] {
				t.Fatal("the answer differs between addresses")
			}
		}
		if !strings.Contains(bodies[0], htmlEscape(webtext.Get("page.delete.neutral"))) {
			t.Fatal("not the neutral answer")
		}
		if strings.Join(asked, ",") != "alice@example.org,nobody@example.org,not-an-address," {
			t.Fatalf("%v", asked)
		}
		for i, w := range wroteFirst {
			if !w {
				t.Fatalf("request %d: handed on before the answer was written", i)
			}
		}
	})

	t.Run("SV-PAGE-32 TestPages_DeleteConfirmGetDoesNotDelete: GET /account/delete/confirm shows a button and calls nothing, the same page for any token [REQ-14]", func(t *testing.T) {
		a := get(DeleteConfirmPage, "/account/delete/confirm?t=AAAA").Body.String()
		b := get(DeleteConfirmPage, "/account/delete/confirm?t=BBBB").Body.String()
		if strings.Replace(a, "AAAA", "BBBB", 1) != b {
			t.Fatal("the page depends on the token beyond carrying it")
		}
		if !strings.Contains(a, `action="/account/delete/confirm"`) || !strings.Contains(a, `name="t" value="AAAA"`) || !strings.Contains(a, htmlEscape(webtext.Get("page.delete.confirm_button"))) {
			t.Fatal(a)
		}
		none := get(DeleteConfirmPage, "/account/delete/confirm").Body.String()
		if strings.Contains(none, "<form") || !strings.Contains(none, htmlEscape(webtext.Get("page.delete.failed"))) {
			t.Fatal("a page with no token must not offer the button")
		}
	})

	t.Run("SV-PAGE-33 POST /account/delete/confirm: done is 200, an invalid link is 400 with one page, a failure is 500 that claims nothing [REQ-14]", func(t *testing.T) {
		var got string
		ok := DeleteConfirmPost(func(ctx context.Context, link string) error { got = link; return nil })
		rec := post(ok, "/account/delete/confirm", "t=LINK")
		if rec.Code != 200 || got != "LINK" || !strings.Contains(rec.Body.String(), htmlEscape(webtext.Get("page.delete.done"))) {
			t.Fatalf("%d %s", rec.Code, rec.Body)
		}
		bad := DeleteConfirmPost(func(ctx context.Context, link string) error { return privacy.ErrLinkInvalid })
		rec = post(bad, "/account/delete/confirm", "t=LINK")
		if rec.Code != 400 || !strings.Contains(rec.Body.String(), htmlEscape(webtext.Get("page.delete.failed"))) {
			t.Fatalf("%d", rec.Code)
		}
		broken := DeleteConfirmPost(func(ctx context.Context, link string) error { return errors.New("disk") })
		rec = post(broken, "/account/delete/confirm", "t=LINK")
		if rec.Code != 500 || strings.Contains(rec.Body.String(), htmlEscape(webtext.Get("page.delete.done"))) {
			t.Fatalf("%d", rec.Code)
		}
	})
}
