package api_test

import (
	"context"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/datareview"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/webtext"
)

// Review links in the mails and the owner's yes or no to the data changes held back (decision I-93).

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
			"/review/data": "/review/data", "/review/photos": "/review/photos", "/review/suggestions": "/review/suggestions",
			"": "/review", "https://evil.example/": "/review", "//evil.example": "/review", "/review/data/../../x": "/review",
			"/review/data?x=1": "/review", "/review/Data": "/review", "javascript:alert(1)": "/review", "/review/data ": "/review",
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
		res := h.Do("GET", "/review/session?t=nonsense&to=/review/data", "", nil, cookie(c))
		if res.Status != 200 || sessionCookie(t, res) != "" || !strings.Contains(string(res.Raw), `content="0;url=/review/data"`) {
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

// held puts a list as the check would.
func held(t *testing.T, h *testutil.Harness, js string) {
	t.Helper()
	l, err := datareview.Parse(strings.NewReader(js))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if err := datareview.Put(context.Background(), h.Server.DB, l); err != nil {
		t.Fatal(err)
	}
}

const heldList = `{"run":"2026-12-29-2146","items":[
 {"key":"plaques/osm-n1","version":"v1","layer":"plaques","layerName":"Blue plaques","kind":"changed","id":"osm-n1","name":"<b>Old</b> Mill","now":"New Mill","ll":[51.5,-1.2],"llNow":[51.501,-1.2],"distanceM":111,"why":"The name shares no word with the old one.","suggestion":"Say yes: the plaque was renamed.","suggested":"yes","url":"https://www.openstreetmap.org/node/1"},
 {"key":"plaques/osm-n2","version":"v1","layer":"plaques","kind":"removed","name":"Gone plaque","why":"Somebody has a visit there.","suggested":"no"},
 {"key":"ghost/g-1","version":"a","layer":"ghost","kind":"changed","name":"Sign one","why":"Photo credit changed.","group":"The photo credit changed"},
 {"key":"ghost/g-2","version":"a","layer":"ghost","kind":"changed","name":"Sign two","why":"Photo credit changed.","group":"The photo credit changed"}
]}`

// postData answers through the page's form.
func postData(h *testutil.Harness, c, csrf, form string, mods ...testutil.Mod) *testutil.Response {
	return h.Do("POST", "/review/data", "", nil, append([]testutil.Mod{testutil.Form("csrf=" + csrf + "&" + form), cookie(c)}, mods...)...)
}

func dataPage(t *testing.T, h *testutil.Harness, c string) (string, string) {
	t.Helper()
	res := h.Do("GET", "/review/data", "", nil, cookie(c))
	if res.Status != 200 {
		t.Fatalf("data page: %d", res.Status)
	}
	m := csrfRE.FindStringSubmatch(string(res.Raw))
	if m == nil {
		return string(res.Raw), ""
	}
	return string(res.Raw), m[1]
}

var digestFieldRE = regexp.MustCompile(`name="digest" value="([0-9a-f]+)"`)

func TestReviewData(t *testing.T) {
	t.Run("SV-RDATA-01 the page needs a session; the tab shows beside the others with the count while there is anything to show [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		if res := h.Do("GET", "/review/data", "", nil); res.Status != 303 || res.Header.Get("Location") != "/review/signin" {
			t.Fatalf("no session: %d", res.Status)
		}
		c := reviewSession(t, h, owner)
		if page, _ := pageCSRF(t, h, c); strings.Contains(page, `href="/review/data"`) {
			t.Fatal("a tab with nothing to show")
		}
		held(t, h, heldList)
		if page, _ := pageCSRF(t, h, c); !strings.Contains(page, `<a href="/review/data">`+webtext.Format("page.review.tab_count", "tab", webtext.Get("page.review.data.tab"), "n", "4")+`</a>`) {
			t.Fatalf("no tab with 4:\n%s", page)
		}
	})

	t.Run("SV-RDATA-02 every text from outside is escaped; only an https url becomes a link, with rel=noreferrer; the suggested answer comes first and prominent; each card says what Yes and No do [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		c := reviewSession(t, h, owner)
		held(t, h, heldList)
		page, _ := dataPage(t, h, c)
		if strings.Contains(page, "<b>Old</b>") || !strings.Contains(page, "&lt;b&gt;Old&lt;/b&gt; Mill") {
			t.Error("the name is not escaped")
		}
		if !strings.Contains(page, `<a href="https://www.openstreetmap.org/node/1" rel="noreferrer">`) || strings.Contains(page, "javascript:") {
			t.Error("source links")
		}
		if !strings.Contains(page, webtext.Format("page.review.data.now_called", "name", "New Mill")) || !strings.Contains(page, webtext.Format("page.review.data.moved", "m", "111")) {
			t.Error("now called / moved")
		}
		for _, k := range []string{"yes_changed", "yes_removed", "no_does"} {
			if !strings.Contains(page, escaped(webtext.Get("page.review.data."+k))) {
				t.Errorf("no %s", k)
			}
		}
		first := strings.Index(page, `name="key" value="plaques/osm-n1"`)
		second := strings.Index(page, `name="key" value="plaques/osm-n2"`)
		yesMain := `<button type="submit" name="answer" value="yes" class="main">`
		noMain := `<button type="submit" name="answer" value="no" class="main">`
		if first < 0 || second < 0 || !strings.Contains(page[first:second], yesMain) || !strings.Contains(page[second:], noMain) ||
			strings.Index(page[second:], noMain) > strings.Index(page[second:], `value="yes"`) {
			t.Errorf("suggested buttons:\n%s", page)
		}
		if strings.Count(page, `name="group"`) != 1 || !strings.Contains(page, webtext.Format("page.review.data.group_head", "n", "2")) {
			t.Error("one card for the group")
		}
	})

	t.Run("SV-RDATA-03 a form without the session, from another origin or with a wrong token changes nothing [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		c := reviewSession(t, h, owner)
		held(t, h, heldList)
		_, csrf := dataPage(t, h, c)
		form := "key=plaques%2Fosm-n1&version=v1&answer=yes"
		if res := h.Do("POST", "/review/data", "", nil, testutil.Form("csrf="+csrf+"&"+form)); res.Status != 303 || res.Header.Get("Location") != "/review/signin" {
			t.Errorf("no cookie: %d", res.Status)
		}
		if res := postData(h, c, wrongCSRF(csrf), form); res.Status != 403 {
			t.Errorf("wrong token: %d", res.Status)
		}
		if res := postData(h, c, csrf, form, testutil.Header("Origin", "https://evil.example")); res.Status != 403 {
			t.Errorf("other origin: %d", res.Status)
		}
		if n := h.SQLInt("SELECT count(*) FROM data_answers"); n != 0 {
			t.Fatalf("%d answers", n)
		}
		if res := postData(h, c, csrf, form); res.Status != 303 || res.Header.Get("Location") != "/review/data?done=yes" {
			t.Fatalf("good form: %d %v", res.Status, res.Header)
		}
	})

	t.Run("SV-RDATA-04 an answer counts only for the version it was given to: a new version shows the item unanswered, and a form for an old version is refused [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		c := reviewSession(t, h, owner)
		held(t, h, heldList)
		_, csrf := dataPage(t, h, c)
		if res := postData(h, c, csrf, "key=plaques%2Fosm-n1&version=v1&answer=no"); res.Header.Get("Location") != "/review/data?done=no" {
			t.Fatalf("answer: %v", res.Header)
		}
		page, _ := dataPage(t, h, c)
		if !strings.Contains(page, webtext.Format("page.review.data.answered", "n", "1")) {
			t.Fatal("not folded under Answered")
		}
		held(t, h, strings.Replace(heldList, `"key":"plaques/osm-n1","version":"v1"`, `"key":"plaques/osm-n1","version":"v2"`, 1))
		page, _ = dataPage(t, h, c)
		if strings.Contains(page, "<details>") {
			t.Fatal("an answer to v1 still counts for v2")
		}
		if res := postData(h, c, csrf, "key=plaques%2Fosm-n1&version=v1&answer=yes"); res.Header.Get("Location") != "/review/data?done=stale" {
			t.Fatalf("old version: %v", res.Header)
		}
		if res := postData(h, c, csrf, "key=nothing%2Fhere&version=v1&answer=yes"); res.Header.Get("Location") != "/review/data?done=stale" {
			t.Fatalf("unknown key: %v", res.Header)
		}
		if res := postData(h, c, csrf, "key=plaques%2Fosm-n1&version=v2&answer=maybe"); res.Header.Get("Location") != "/review/data?done=error" {
			t.Fatalf("bad answer: %v", res.Header)
		}
		rows, _ := datareview.Answers(context.Background(), h.Server.DB.R)
		if len(rows) != 1 || rows[0].Version != "v1" || rows[0].Answer != "no" {
			t.Fatalf("answers %+v", rows)
		}
	})

	t.Run("SV-RDATA-05 one answer for a group is stored for each key that was on the card, and only while the same set is listed; it can be changed under Answered [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		c := reviewSession(t, h, owner)
		held(t, h, heldList)
		page, csrf := dataPage(t, h, c)
		d := digestFieldRE.FindStringSubmatch(page)
		if d == nil {
			t.Fatal("no digest")
		}
		g := "group=" + url.QueryEscape("The photo credit changed")
		if res := postData(h, c, csrf, g+"&set=open&digest="+d[1]+"&answer=yes"); res.Header.Get("Location") != "/review/data?done=yes" {
			t.Fatalf("group: %v", res.Header)
		}
		if n := h.SQLInt("SELECT count(*) FROM data_answers WHERE answer = 'yes' AND key IN ('ghost/g-1', 'ghost/g-2') AND version = 'a'"); n != 2 {
			t.Fatalf("%d group answers", n)
		}
		page, _ = dataPage(t, h, c)
		d2 := digestFieldRE.FindStringSubmatch(page)
		if d2 == nil || !strings.Contains(page, `name="set" value="answered"`) || !strings.Contains(page, webtext.Get("page.review.data.change_no")) {
			t.Fatalf("no way to change it:\n%s", page)
		}
		if res := postData(h, c, csrf, g+"&set=answered&digest="+d2[1]+"&answer=no"); res.Header.Get("Location") != "/review/data?done=no" {
			t.Fatalf("change: %v", res.Header)
		}
		if n := h.SQLInt("SELECT count(*) FROM data_answers WHERE answer = 'no'"); n != 2 {
			t.Fatalf("%d changed", n)
		}
		// A third member arrives: the first card's digest (the open set) no longer matches, so nothing is answered for
		// it; the answered card still names exactly the two it showed, so it may still change those two.
		held(t, h, strings.Replace(heldList, `]}`, `,{"key":"ghost/g-3","version":"a","layer":"ghost","kind":"changed","name":"Sign three","group":"The photo credit changed"}]}`, 1))
		if res := postData(h, c, csrf, g+"&set=open&digest="+d[1]+"&answer=yes"); res.Header.Get("Location") != "/review/data?done=stale" {
			t.Fatalf("stale group: %v", res.Header)
		}
		if res := postData(h, c, csrf, g+"&set=answered&digest="+d2[1]+"&answer=yes"); res.Header.Get("Location") != "/review/data?done=yes" {
			t.Fatalf("the answered two: %v", res.Header)
		}
		if res := postData(h, c, csrf, g+"&set=open&digest=zz&answer=yes"); res.Header.Get("Location") != "/review/data?done=error" {
			t.Fatalf("bad digest: %v", res.Header)
		}
		if n := h.SQLInt("SELECT count(*) FROM data_answers WHERE key = 'ghost/g-3'"); n != 0 {
			t.Fatal("answered a member the card never showed")
		}
	})

	t.Run("SV-RDATA-06 a new list keeps the answers until they are old; things no longer listed leave the page; the prune deletes answers after 180 days [REQ-10][REQ-14]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		c := reviewSession(t, h, owner)
		held(t, h, heldList)
		_, csrf := dataPage(t, h, c)
		postData(h, c, csrf, "key=plaques%2Fosm-n2&version=v1&answer=no")
		held(t, h, `{"run":"r2","items":[]}`)
		if page, _ := dataPage(t, h, c); strings.Contains(page, "Gone plaque") || !strings.Contains(page, webtext.Get("page.review.data.empty")) {
			t.Fatal("an unlisted item is still shown")
		}
		if page, _ := pageCSRF(t, h, c); strings.Contains(page, `href="/review/data"`) {
			t.Fatal("a tab with nothing to show")
		}
		if n := h.SQLInt("SELECT count(*) FROM data_answers"); n != 1 {
			t.Fatal("the answer went with the list")
		}
		h.Clock.Advance(179 * 24 * time.Hour)
		_ = h.Server.Prune(context.Background())
		if n := h.SQLInt("SELECT count(*) FROM data_answers"); n != 1 {
			t.Fatal("pruned too soon")
		}
		h.Clock.Advance(2 * 24 * time.Hour)
		_ = h.Server.Prune(context.Background())
		if n := h.SQLInt("SELECT count(*) FROM data_answers"); n != 0 {
			t.Fatal("kept past 180 days")
		}
	})
}

// escaped is how html/template writes a text: the apostrophe as &#39;.
func escaped(s string) string {
	return strings.NewReplacer("&", "&amp;", "'", "&#39;", "<", "&lt;", ">", "&gt;", `"`, "&#34;").Replace(s)
}
