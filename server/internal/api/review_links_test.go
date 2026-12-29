package api_test

import (
	"context"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/testutil"
	"interestingrocks/internal/webtext"
)

// Review links in the mails (decision I-93).

var noticeLinkRE = regexp.MustCompile(`/review/session\?t=([A-Za-z0-9_-]+)`)

// noticeLinks runs a notice with something new waiting and returns each reviewer's link by address.
func noticeLinks(t *testing.T, h *testutil.Harness) map[string]string {
	t.Helper()
	a := rkAccount(h, "alice@example.org")
	rkPost(t, h, a, noteRep("plaques-1201"), 201)
	check(t, h)
	out := map[string]string{}
	for _, m := range notices(h) {
		ms := noticeLinkRE.FindAllStringSubmatch(m.Text+m.HTML, -1)
		if len(ms) == 0 {
			t.Fatalf("notice to %s has no sign-in link:\n%s", m.To, m.Text)
		}
		for _, x := range ms {
			if x[1] != ms[0][1] {
				t.Fatalf("notice to %s has two different links", m.To)
			}
		}
		out[m.To] = ms[0][1]
	}
	return out
}

func sessionCookie(t *testing.T, res *testutil.Response) string {
	t.Helper()
	for _, c := range res.Header.Values("Set-Cookie") {
		if strings.HasPrefix(c, "ir_review=") {
			return strings.TrimPrefix(strings.SplitN(c, ";", 2)[0], "ir_review=")
		}
	}
	return ""
}

func TestReviewLinks(t *testing.T) {
	t.Run("SV-RLINK-01 each reviewer's notice carries a sign-in link of their own on its button; it signs in for 7 days, again and again, and not after [REQ-10]", func(t *testing.T) {
		h, _ := noticeHarness(t)
		links := noticeLinks(t, h)
		if len(links) != 2 || links[owner] == "" || links[owner] == links[second] {
			t.Fatalf("links %v", links)
		}
		for _, m := range notices(h) {
			if !strings.Contains(m.HTML, `href="`+testutil.PublicURL+"/review/session?t="+links[m.To]+`"`) {
				t.Errorf("the button of %s's notice is not its link", m.To)
			}
		}
		if n := h.SQLInt(`SELECT count(*) FROM logins WHERE kind = 'web' AND expires_at - created_at = ?`, int64(7*24*3600)); n != 2 {
			t.Fatalf("%d links of 7 days", n)
		}
		h.Clock.Advance(6*24*time.Hour + 23*time.Hour)
		for i := range 2 {
			res := h.Do("GET", "/review/session?t="+links[second], "", nil)
			if res.Status != 200 || sessionCookie(t, res) == "" {
				t.Fatalf("opening %d, 6 days 23 hours on: %d", i+1, res.Status)
			}
		}
		h.Clock.Advance(2 * time.Hour)
		res := h.Do("GET", "/review/session?t="+links[owner], "", nil)
		if res.Status != 400 || sessionCookie(t, res) != "" || !strings.Contains(string(res.Raw), escaped(webtext.Get("page.review.session_failed"))) ||
			!strings.Contains(string(res.Raw), `action="/review/signin"`) {
			t.Fatalf("after 7 days: %d %s", res.Status, res.Raw)
		}
	})

	t.Run("SV-RLINK-02 the links neither take room from the mail ceiling nor count as sign-in mails: one mail_log row per notice, and the sign-in form still sends [REQ-10]", func(t *testing.T) {
		h, _ := noticeHarness(t)
		noticeLinks(t, h)
		if n := h.SQLInt(`SELECT count(*) FROM mail_log WHERE kind = 'review_notice'`); n != 2 {
			t.Fatalf("%d notice rows", n)
		}
		if n := h.SQLInt(`SELECT count(*) FROM mail_log WHERE kind = 'review'`); n != 0 {
			t.Fatalf("%d sign-in rows of kind review", n)
		}
		if reviewLink(t, h, owner) == "" {
			t.Fatal("the sign-in form sent nothing after the notice")
		}
	})

	t.Run("SV-RLINK-03 a link of a reviewer taken off the allow-list, or of an address that never was one, signs nobody in [REQ-10]", func(t *testing.T) {
		h, _ := noticeHarness(t)
		links := noticeLinks(t, h)
		h.Server.SetReviewers([]string{owner})
		if res := h.Do("GET", "/review/session?t="+links[second], "", nil); res.Status != 400 || sessionCookie(t, res) != "" {
			t.Fatalf("removed reviewer: %d", res.Status)
		}
		if res := h.Do("GET", "/review/session?t="+links[owner], "", nil); res.Status != 200 || sessionCookie(t, res) == "" {
			t.Fatalf("the owner: %d", res.Status)
		}
		for _, bad := range []string{"", "x", strings.Repeat("A", 43), links[owner] + "A"} {
			if res := h.Do("GET", "/review/session?t="+url.QueryEscape(bad), "", nil); res.Status != 400 || sessionCookie(t, res) != "" {
				t.Errorf("%q: %d", bad, res.Status)
			}
		}
	})

	t.Run("SV-RLINK-04 to goes on only to an exact path of the fixed list; anything else goes to /review [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		link := reviewLink(t, h, owner)
		for to, want := range map[string]string{
			"/review/data":   "/review", // the page of held data changes, gone since decision I-94: mails sent before still name it
			"/review/photos": "/review/photos", "/review/suggestions": "/review/suggestions",
			"": "/review", "https://evil.example/": "/review", "//evil.example": "/review", "/review/photos/../../x": "/review",
			"/review/photos?x=1": "/review", "/review/Photos": "/review", "javascript:alert(1)": "/review", "/review/photos ": "/review",
		} {
			res := h.Do("GET", "/review/session?t="+link+"&to="+url.QueryEscape(to), "", nil)
			page := string(res.Raw)
			if res.Status != 200 || !strings.Contains(page, `content="0;url=`+want+`"`) || !strings.Contains(page, `<a href="`+want+`">`) || strings.Contains(page, "evil") {
				t.Errorf("to %q: %d %s", to, res.Status, page)
			}
		}
	})

	t.Run("SV-RLINK-05 a browser that already has a live session goes straight on without a new session, even with a link that has expired [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		c := reviewSession(t, h, owner)
		before := h.SQLInt("SELECT count(*) FROM web_sessions")
		res := h.Do("GET", "/review/session?t=nonsense&to=/review/photos", "", nil, cookie(c))
		if res.Status != 200 || sessionCookie(t, res) != "" || !strings.Contains(string(res.Raw), `content="0;url=/review/photos"`) {
			t.Fatalf("%d %v %s", res.Status, res.Header, res.Raw)
		}
		if n := h.SQLInt("SELECT count(*) FROM web_sessions"); n != before {
			t.Fatalf("%d sessions, was %d", n, before)
		}
	})

	t.Run("SV-RLINK-06 the daily prune keeps a mailed link while it works and deletes it after [REQ-10][REQ-14]", func(t *testing.T) {
		h, _ := noticeHarness(t)
		links := noticeLinks(t, h)
		h.Clock.Advance(6 * 24 * time.Hour)
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if res := h.Do("GET", "/review/session?t="+links[owner], "", nil); res.Status != 200 {
			t.Fatalf("pruned while it works: %d", res.Status)
		}
		h.Clock.Advance(3 * 24 * time.Hour)
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if n := h.SQLInt(`SELECT count(*) FROM logins WHERE kind = 'web'`); n != 0 {
			t.Fatalf("%d links left after they expired", n)
		}
	})
}

// escaped is how html/template writes a text: the apostrophe as &#39;.
func escaped(s string) string {
	return strings.NewReplacer("&", "&amp;", "'", "&#39;", "<", "&lt;", ">", "&gt;", `"`, "&#34;").Replace(s)
}
