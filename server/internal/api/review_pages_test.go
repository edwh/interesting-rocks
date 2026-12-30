package api_test

import (
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/testutil"
	"interestingrocks/internal/web"
	"interestingrocks/internal/webtext"
)

// reviewLink asks for a review link for an address through the page and returns it from the mail ("" if none).
func reviewLink(t *testing.T, h *testutil.Harness, email string) string {
	t.Helper()
	before := h.Mail.Count()
	res := h.Do("POST", "/review/signin", "", nil, testutil.Form("email="+url.QueryEscape(email)))
	if res.Status != 200 {
		t.Fatalf("review sign-in: %d %s", res.Status, res.Raw)
	}
	h.Server.MailQueue().Close() // drain the queue: the mail is sent after the answer
	h.Restart()                  // a fresh queue for the next request
	if h.Mail.Count() == before {
		return ""
	}
	m := h.Mail.Last()
	const marker = "/review/session?t="
	i := strings.Index(m.Text, marker)
	if i < 0 {
		t.Fatalf("no link in %q", m.Text)
	}
	rest := m.Text[i+len(marker):]
	if j := strings.IndexAny(rest, " \r\n"); j >= 0 {
		rest = rest[:j]
	}
	return rest
}

// reviewSession signs a browser in and returns its cookie value.
func reviewSession(t *testing.T, h *testutil.Harness, email string) string {
	t.Helper()
	link := reviewLink(t, h, email)
	res := h.Do("GET", "/review/session?t="+link, "", nil)
	if res.Status != 200 || !strings.Contains(string(res.Raw), `<meta http-equiv="refresh" content="0;url=/review">`) {
		t.Fatalf("session: %d %v %s", res.Status, res.Header, res.Raw)
	}
	for _, c := range res.Header.Values("Set-Cookie") {
		if strings.HasPrefix(c, "ir_review=") {
			return strings.TrimPrefix(strings.SplitN(c, ";", 2)[0], "ir_review=")
		}
	}
	t.Fatal("no cookie")
	return ""
}

func cookie(v string) testutil.Mod { return testutil.Header("Cookie", "ir_review="+v) }

var csrfRE = regexp.MustCompile(`name="csrf" value="([0-9a-f]+)"`)

// wrongCSRF is a token that is never the right one: its first digit is another. (Writing "00" over the start gave the right
// one back when it began so, once in 256 runs.)
func wrongCSRF(csrf string) string {
	if csrf[0] == '0' {
		return "1" + csrf[1:]
	}
	return "0" + csrf[1:]
}

func pageCSRF(t *testing.T, h *testutil.Harness, c string) (string, string) {
	t.Helper()
	res := h.Do("GET", "/review", "", nil, cookie(c))
	if res.Status != 200 {
		t.Fatalf("review page: %d %v", res.Status, res.Header)
	}
	m := csrfRE.FindStringSubmatch(string(res.Raw))
	if m == nil {
		t.Fatalf("no csrf field in %s", res.Raw)
	}
	return string(res.Raw), m[1]
}

func TestReviewPages(t *testing.T) {
	t.Run("SV-RWEB-01 TestReviewWeb_SigninNeutralAnswer: the same page for every address; the mail goes only to an allow-listed one [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		form := h.Do("GET", "/review/signin", "", nil)
		if form.Status != 200 || !strings.Contains(string(form.Raw), `action="/review/signin"`) {
			t.Fatalf("form %d", form.Status)
		}
		a := h.Do("POST", "/review/signin", "", nil, testutil.Form("email=owner%40example.org"))
		b := h.Do("POST", "/review/signin", "", nil, testutil.Form("email=stranger%40example.org"))
		c := h.Do("POST", "/review/signin", "", nil, testutil.Form("email=not-an-address"))
		if a.Status != 200 || string(a.Raw) != string(b.Raw) || string(b.Raw) != string(c.Raw) {
			t.Fatalf("answers differ: %d %d %d", a.Status, b.Status, c.Status)
		}
		h.Server.MailQueue().Close()
		sent := 0
		for _, m := range h.Mail.All() {
			if m.Kind == "review" {
				sent++
				if m.To != owner || !strings.Contains(m.Text, testutil.PublicURL+"/review/session?t=") {
					t.Fatalf("mail %+v", m)
				}
			}
		}
		if sent != 1 {
			t.Fatalf("%d review mails", sent)
		}
	})

	t.Run("SV-RWEB-02 opening the link signs in with the cookie attributes of the design (TestCookies_Attributes) and goes on to the reviews with nothing to press; a mail program that opened it first has not used it up; after 15 minutes, or for anything else, the page asks for the address again [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		link := reviewLink(t, h, owner)
		sum := h.Checksum(nil)
		if res := h.Do("HEAD", "/review/session?t="+link, "", nil); res.Status != 200 || res.Header.Get("Set-Cookie") != "" || h.Checksum(nil) != sum {
			t.Fatalf("HEAD: %d %v", res.Status, res.Header)
		}
		cookies := map[string]bool{}
		for i := range 2 { // the mail program's check, then the person
			res := h.Do("GET", "/review/session?t="+link, "", nil)
			c := res.Header.Get("Set-Cookie")
			for _, want := range []string{"ir_review=", "Path=/review", "HttpOnly", "Secure", "SameSite=Strict", "Max-Age=43200"} {
				if !strings.Contains(c, want) {
					t.Errorf("cookie %q lacks %s", c, want)
				}
			}
			// A page that moves on, not a redirect: a browser would leave the Strict cookie out of one that began in web mail.
			page := string(res.Raw)
			if res.Status != 200 || !strings.Contains(page, `<meta http-equiv="refresh" content="0;url=/review">`) || !strings.Contains(page, `<a href="/review">`) || strings.Contains(page, link) ||
				res.Header.Get("Cache-Control") != "no-store" || res.Header.Get("Referrer-Policy") != "no-referrer" {
				t.Fatalf("time %d: %d %v %s", i+1, res.Status, res.Header, page)
			}
			cookies[c] = true
			if r := h.Do("GET", "/review", "", nil, testutil.Header("Cookie", strings.SplitN(c, ";", 2)[0])); r.Status != 200 {
				t.Errorf("time %d: the reviews: %d", i+1, r.Status)
			}
		}
		if n := h.SQLInt("SELECT count(*) FROM web_sessions"); n != 2 || len(cookies) != 2 {
			t.Errorf("%d sessions, %d cookies: each opening has its own", n, len(cookies))
		}
		bad := h.Do("GET", "/review/session?t=nonsense", "", nil)
		h.Clock.Advance(15*time.Minute + time.Second)
		late := h.Do("GET", "/review/session?t="+link, "", nil)
		for what, res := range map[string]*testutil.Response{"nonsense": bad, "late": late, "none": h.Do("GET", "/review/session", "", nil)} {
			if res.Status != 400 || string(res.Raw) != string(bad.Raw) || res.Header.Get("Set-Cookie") != "" || !strings.Contains(string(res.Raw), `<form method="post" action="/review/signin">`) {
				t.Errorf("%s: %d %s", what, res.Status, res.Raw)
			}
		}
	})

	t.Run("SV-RWEB-03 TestPages_ReviewNeedsSession: without a live session every review page and form goes to the sign-in page [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		for _, c := range [][2]string{{"GET", "/review"}, {"POST", "/review/decide"}, {"POST", "/review/mute"}, {"POST", "/review/unmute"}, {"POST", "/review/signout"}} {
			for _, mods := range [][]testutil.Mod{nil, {cookie("made-up-value")}} {
				res := h.Do(c[0], c[1], "", nil, mods...)
				if res.Status != 303 || res.Header.Get("Location") != "/review/signin" {
					t.Errorf("%s %s: %d %v", c[0], c[1], res.Status, res.Header.Get("Location"))
				}
			}
		}
	})

	t.Run("SV-RWEB-04 the queue page decides, mutes and signs out by form posts; TestPages_ReviewCsrfRequired and TestCSRF_WrongOriginRefused [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		a := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques").with("note", "Moss <script>alert(1)</script> here.",
			"details", []any{map[string]any{"field": "name", "text": "Ada plaque"}})
		rkPost(t, h, a, r, 201)
		c := reviewSession(t, h, owner)
		page, csrf := pageCSRF(t, h, c)
		for _, want := range []string{"Place plaques-1201 (plaques)", "Correct a detail", "Name: Ada plaque", `value="publish"`, `value="accept"`, "&lt;script&gt;"} {
			if !strings.Contains(page, want) {
				t.Errorf("page lacks %q", want)
			}
		}
		if strings.Contains(page, "<script") || regexp.MustCompile(`(src|href)="https?://`).MatchString(page) {
			t.Fatal("page holds a script or an external resource")
		}
		decideForm := "reportId=" + r.id() + "&part=note&decision=publish&text=" + url.QueryEscape("Moss on the lower half.")
		if res := h.Do("POST", "/review/decide", "", nil, cookie(c), testutil.Form(decideForm)); res.Status != 403 {
			t.Fatalf("no csrf: %d", res.Status)
		}
		if res := h.Do("POST", "/review/decide", "", nil, cookie(c), testutil.Form(decideForm+"&csrf="+wrongCSRF(csrf))); res.Status != 403 {
			t.Fatalf("wrong csrf: %d", res.Status)
		}
		if res := h.Do("POST", "/review/decide", "", nil, cookie(c), testutil.Form(decideForm+"&csrf="+csrf), testutil.Header("Origin", "https://evil.example")); res.Status != 403 {
			t.Fatalf("other origin: %d", res.Status)
		}
		if n := h.SQLInt("SELECT count(*) FROM report_parts WHERE review <> 'pending'"); n != 0 {
			t.Fatal("a refused form decided something")
		}
		res := h.Do("POST", "/review/decide", "", nil, cookie(c), testutil.Form(decideForm+"&csrf="+csrf), testutil.Header("Origin", testutil.PublicURL))
		if res.Status != 303 || res.Header.Get("Location") != "/review?done=saved" {
			t.Fatalf("decide: %d %v", res.Status, res.Header)
		}
		if got := h.SQLInt("SELECT count(*) FROM corrections WHERE kind = 'note' AND payload = '{\"text\":\"Moss on the lower half.\"}'"); got != 1 {
			t.Fatal("the published note with the edited text was not recorded")
		}
		page, _ = pageCSRF(t, h, c)
		author := regexp.MustCompile(`name="author" value="([0-9a-f]{6})"`).FindStringSubmatch(page)
		if author == nil {
			t.Fatal("no mute form")
		}
		h.Do("POST", "/review/mute", "", nil, cookie(c), testutil.Form("author="+author[1]+"&csrf="+csrf))
		if n := h.SQLInt("SELECT count(*) FROM users WHERE muted_at IS NOT NULL"); n != 1 {
			t.Fatal("mute form did nothing")
		}
		h.Do("POST", "/review/unmute", "", nil, cookie(c), testutil.Form("author="+author[1]+"&csrf="+csrf))
		if n := h.SQLInt("SELECT count(*) FROM users WHERE muted_at IS NOT NULL"); n != 0 {
			t.Fatal("unmute form did nothing")
		}
		out := h.Do("POST", "/review/signout", "", nil, cookie(c), testutil.Form("csrf="+csrf))
		if out.Status != 303 || !strings.Contains(out.Header.Get("Set-Cookie"), "Max-Age=0") {
			t.Fatalf("sign out: %d %v", out.Status, out.Header)
		}
		if n := h.SQLInt("SELECT count(*) FROM web_sessions"); n != 0 {
			t.Fatal("session kept after sign-out")
		}
		if res := h.Do("GET", "/review", "", nil, cookie(c)); res.Status != 303 {
			t.Fatalf("after sign-out: %d", res.Status)
		}
	})

	t.Run("SV-RWEB-05 TestReviewWeb_SessionExpiry: a session idles out after 2 hours without a form post and ends after 12 hours whatever happens [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		c := reviewSession(t, h, owner)
		_, csrf := pageCSRF(t, h, c)
		for i := 0; i < 6; i++ { // a post every 110 minutes keeps it alive...
			h.Clock.Advance(110 * time.Minute)
			if res := h.Do("POST", "/review/unmute", "", nil, cookie(c), testutil.Form("author=zzzzzz&csrf="+csrf)); res.Status != 303 || res.Header.Get("Location") != "/review" {
				t.Fatalf("post %d: %d %v", i, res.Status, res.Header.Get("Location"))
			}
		}
		h.Clock.Advance(61 * time.Minute) // ...until 12 hours have passed
		if res := h.Do("GET", "/review", "", nil, cookie(c)); res.Status != 303 {
			t.Fatalf("after 12 hours: %d", res.Status)
		}
		c2 := reviewSession(t, h, owner)
		h.Clock.Advance(2*time.Hour + time.Second)
		if res := h.Do("GET", "/review", "", nil, cookie(c2)); res.Status != 303 {
			t.Fatalf("idle 2 hours: %d", res.Status)
		}
	})

	t.Run("SV-RWEB-06 TestReviewWeb_NotAllowListedLinkIsInvalid, and a demoted reviewer's session stops at once [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		link := reviewLink(t, h, owner)
		c := reviewSession(t, h, owner)
		h.Server.SetReviewers(nil)
		if res := h.Do("GET", "/review/session?t="+link, "", nil); res.Status != 400 || res.Header.Get("Set-Cookie") != "" {
			t.Fatalf("link of a removed reviewer: %d", res.Status)
		}
		if res := h.Do("GET", "/review", "", nil, cookie(c)); res.Status != 303 {
			t.Fatalf("demoted session: %d", res.Status)
		}
		if reviewLink(t, h, owner) != "" {
			t.Fatal("a mail went to an address no longer on the list")
		}
	})

	t.Run("SV-RWEB-08 the log of a whole review session holds no link, cookie, CSRF value, address or note [REQ-10] [REQ-14]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		a := rkAccount(h, "alice.secret@example.org")
		r := rkRep("plaques-1201", "plaques").with("note", "NOTESECRET")
		rkPost(t, h, a, r, 201)
		link := reviewLink(t, h, owner)
		res := h.Do("GET", "/review/session?t="+link, "", nil)
		c := strings.TrimPrefix(strings.SplitN(res.Header.Get("Set-Cookie"), ";", 2)[0], "ir_review=")
		_, csrf := pageCSRF(t, h, c)
		h.Do("POST", "/review/decide", "", nil, cookie(c), testutil.Form("reportId="+r.id()+"&part=note&decision=publish&csrf="+csrf))
		h.Do("POST", "/review/signout", "", nil, cookie(c), testutil.Form("csrf="+csrf))
		logs := h.Logs.String()
		for _, secret := range []string{link, c, csrf, owner, "alice.secret", "NOTESECRET", a.Token} {
			if strings.Contains(logs, secret) {
				t.Errorf("the log holds %q", secret)
			}
		}
		if !strings.Contains(logs, `"path":"/review/decide"`) {
			t.Fatal("the session was not logged at all")
		}
	})

	t.Run("SV-RWEB-07 an empty queue says so, the kind filter and the next page link work [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t, testutil.Unlimited())
		c := reviewSession(t, h, owner)
		page, _ := pageCSRF(t, h, c)
		if !strings.Contains(page, "Nothing is waiting for review.") || strings.Contains(page, "Waiting here") {
			t.Fatalf("empty page:\n%s", page)
		}
		a := rkAccount(h, "alice@example.org")
		for i := 0; i < 55; i++ {
			rkPost(t, h, a, rkRep("p-"+strings.Repeat("b", i+1), "rocks").with("note", "n"), 201)
		}
		page, _ = pageCSRF(t, h, c)
		if !strings.Contains(page, `href="/review?cursor=`) || strings.Count(page, `action="/review/decide"`) != 50 {
			t.Fatalf("first page: %d forms", strings.Count(page, `action="/review/decide"`))
		}
		res := h.Do("GET", nextHref(t, page)+"&kind=note", "", nil, cookie(c))
		if strings.Count(string(res.Raw), `action="/review/decide"`) != 5 || !strings.Contains(string(res.Raw), `<option value="note" selected>`) {
			t.Fatalf("second page %d forms", strings.Count(string(res.Raw), `action="/review/decide"`))
		}
	})
}

func TestReviewWeb_Photos(t *testing.T) {
	t.Run("SV-RWEB-31 the photos that wait stand on the review page with what their place's reports say, or under their place's name; each is accepted, refused and put back from there, with the result said there; the tabs say how many wait elsewhere [REQ-10][REQ-22]", func(t *testing.T) {
		h, _ := photoReviewHarness(t)
		a := rkAccount(h, alice)
		k1 := uploadKey(t, h, a, 1)
		r := rkRep("plaques-1201", "plaques").with("note", "Left of the door.")
		rkPost(t, h, a, r, 201)
		k2 := uploadKey(t, h, a, 2, func(rec map[string]any) {
			rec["place"] = map[string]any{"id": "other-1", "layer": "follies", "name": "Another place", "pos": []float64{51.5073, -0.1276}}
		})
		c := reviewSession(t, h, owner)
		get := func(q string) string {
			t.Helper()
			res := h.Do("GET", "/review"+q, "", nil, cookie(c))
			if res.Status != 200 || res.Header.Get("Content-Security-Policy") != web.PhotoPageCSP {
				t.Fatalf("%d %q", res.Status, res.Header.Get("Content-Security-Policy"))
			}
			return string(res.Raw)
		}
		page := get("")
		at := -1
		for _, want := range []string{"Waiting here: 1 item from a report and 2 photos.", "Internet Watch Foundation", `<img src="/review/photos/` + k1 + `/d"`, "Left of the door.", `<option value="blurry">`, "<h2>Another place (follies)</h2>", `<img src="/review/photos/` + k2 + `/d"`} {
			i := strings.Index(page, want)
			if i <= at {
				t.Fatalf("%q at %d, after %d", want, i, at)
			}
			at = i
		}
		if strings.Count(page, "<h2>Blue plaque")+strings.Count(page, "<h2>Place plaques-1201") != 1 || strings.Contains(page, webtext.Get("page.review.empty")) || strings.Contains(page, "<script") {
			t.Error("the photo has a heading of its own beside its place's, or the page says nothing waits")
		}
		if p := get("?kind=note"); strings.Contains(p, "<img") || !strings.Contains(p, "Photos (2)") {
			t.Error("one kind asked for: the photos are there, or their number is not")
		}
		csrf := csrfRE.FindStringSubmatch(page)[1]
		decide := func(form, want string) {
			t.Helper()
			res := h.Do("POST", "/review/photos/decide", "", nil, cookie(c), testutil.Form(form+"&back=queue&csrf="+csrf))
			if res.Status != 303 || res.Header.Get("Location") != "/review?done="+want {
				t.Fatalf("%s: %d %v", form, res.Status, res.Header.Get("Location"))
			}
		}
		decide("key="+k2+"&decision=reject&reason=", "photo_bad_reason")
		if !strings.Contains(get("?done=photo_bad_reason"), webtext.Get("page.review.photo.error.bad_reason")) {
			t.Error("the page does not say what was wrong")
		}
		decide("key="+k2+"&decision=reject&reason=people", "photo_saved")
		decide("key="+k1+"&decision=accept", "photo_saved")
		if p := get("?done=photo_saved"); strings.Contains(p, "<img") || !strings.Contains(p, "Photo at Blue plaque, Ada Lovelace: accepted") || !strings.Contains(p, "Left of the door.") {
			t.Error("after both: a photo still stands there, or the accepted one cannot be put back")
		}
		decide("key="+k1+"&decision=undo", "photo_undone")
		if p := get("?done=photo_undone"); !strings.Contains(p, `<img src="/review/photos/`+k1+`/d"`) || !strings.Contains(p, webtext.Get("page.review.photo.undone")) {
			t.Error("put back, it does not wait again")
		}
		// with nothing here and something elsewhere, the page says where to look
		decide("key="+k1+"&decision=accept", "photo_saved")
		h.Do("POST", "/review/decide", "", nil, cookie(c), testutil.Form("reportId="+r.id()+"&part=note&decision=keep&csrf="+csrf))
		if p := get(""); !strings.Contains(p, webtext.Get("page.review.empty")) {
			t.Error("nothing waits anywhere, and the page does not say so")
		}
		flagPhoto(h, k1, "devdevdevdevdev1", h.Clock.Now())
		if p := get(""); !strings.Contains(p, "Reported photos (1)") || !strings.Contains(p, webtext.Get("page.review.empty_here")) {
			t.Error("a reported photo waits on another page, and this one does not say so")
		}
	})
}
