package api_test

import (
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/review"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/webtext"
)

// One card and one approval for one visit (decision I-90): what one person left at one place on one day (the parts of
// a report, photos, a comment) is drawn together on /review and accepted or refused by one form that lists exactly
// what the card showed.

// visitHarness is a server with photos and comments on, the owner allow-listed, the clock at the comment fixtures'
// instant and no rate limits.
func visitHarness(t *testing.T) *testutil.Harness {
	t.Helper()
	h, _ := reviewHarness(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1", "COMMENTS_ENABLED": "1"}), testutil.Unlimited())
	h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
	return h
}

var (
	visitFormRE = regexp.MustCompile(`(?s)<form method="post" action="/review/visit" class="row main">(.*?)</form>`)
	doRE        = regexp.MustCompile(`name="do" value="([^"]+)"`)
)

// visitForms are the "do" lists of the page's visit forms, in order, the HTML unescaped.
func visitForms(page string) [][]string {
	var out [][]string
	for _, m := range visitFormRE.FindAllStringSubmatch(page, -1) {
		var do []string
		for _, d := range doRE.FindAllStringSubmatch(m[1], -1) {
			do = append(do, htmlUnescape(d[1]))
		}
		out = append(out, do)
	}
	return out
}

func htmlUnescape(s string) string {
	return strings.NewReplacer("&#43;", "+", "&amp;", "&", "&lt;", "<", "&gt;", ">", "&#34;", `"`, "&#39;", "'", "&quot;", `"`).Replace(s)
}

// visitPost sends a visit form and returns where it went.
func visitPost(t *testing.T, h *testutil.Harness, c, csrf, decision string, do []string, mods ...testutil.Mod) *testutil.Response {
	t.Helper()
	v := url.Values{"csrf": {csrf}, "decision": {decision}, "do": do}
	return h.Do("POST", "/review/visit", "", nil, append([]testutil.Mod{cookie(c), testutil.Form(v.Encode())}, mods...)...)
}

// aVisit is alice's visit to plaques-1201 on 2026-12-08: a report with an access part and a note, a photo, a comment.
func aVisit(t *testing.T, h *testutil.Harness, a testutil.Device) (report rep, photo, comment string) {
	t.Helper()
	report = rkRep("plaques-1201", "plaques").with("note", "Left of the door.", "access", "limited", "place", plaque)
	rkPost(t, h, a, report, 201)
	photo = uploadKey(t, h, a, 1)
	comment = written(t, h, a, 1, "place", plaque, "text", "A fine plaque, easy to find.")
	return report, photo, comment
}

// plaque is the place as the fixtures' photo names it.
var plaque = map[string]any{"id": "plaques-1201", "layer": "plaques", "name": "Blue plaque, Ada Lovelace", "pos": []float64{51.5073, -0.1276}}

func rkHandle(h *testutil.Harness, email string) string {
	return review.Handle(h.Secret, h.SQLInt("SELECT id FROM users WHERE email = ?", email))
}

func TestReviewVisits(t *testing.T) {
	t.Run("SV-RWEB-32 a visit's report parts, photo and comment stand on one card with one form; another day, person or place has a card of its own; a photo that names its report joins that report's card whatever its day; nothing of a visit also stands alone; the count says what waits [REQ-10][REQ-22]", func(t *testing.T) {
		h := visitHarness(t)
		a, b := rkAccount(h, alice), rkAccount(h, bob)
		r, k1, c1 := aVisit(t, h, a)
		// the same person, place and report, a photo taken another day that names the report: the same card
		k2 := uploadKey(t, h, a, 2, func(rec map[string]any) { rec["takenDay"] = "2026-12-07"; rec["report"] = r.id() })
		// another day, another person, another place: cards of their own
		k3 := uploadKey(t, h, a, 3, func(rec map[string]any) { rec["takenDay"] = "2026-12-06" })
		c2 := written(t, h, b, 2, "placeId", "plaques-1201", "text", "Bob was here too.")
		rkPost(t, h, a, rkRep("other-1", "follies").with("access", "open"), 201)

		c := reviewSession(t, h, owner)
		page, _ := pageCSRF(t, h, c)
		forms := visitForms(page)
		if len(forms) != 4 {
			t.Fatalf("%d visit cards, want 4: %v", len(forms), forms)
		}
		has := func(do []string, want string) bool {
			for _, d := range do {
				if strings.HasSuffix(d, want) {
					return true
				}
			}
			return false
		}
		first := forms[0]
		for _, want := range []string{"|access|" + r.id(), "|note|" + r.id(), "p|" + k1, "p|" + k2, "c|" + c1} {
			if !has(first, want) {
				t.Errorf("the visit's card lacks %s: %v", want, first)
			}
		}
		if len(first) != 5 {
			t.Errorf("the visit's card lists %d things: %v", len(first), first)
		}
		var found3, foundC2 bool
		for _, f := range forms[1:] {
			found3 = found3 || (len(f) == 1 && f[0] == "p|"+k3)
			foundC2 = foundC2 || (len(f) == 1 && f[0] == "c|"+c2)
		}
		if !found3 || !foundC2 {
			t.Errorf("another day's photo or another person's comment is not on a card of its own: %v", forms)
		}
		// Each thing once on the page: its image, its words, its separate form.
		if n := strings.Count(page, `<img src="/review/photos/`+k1+`/d"`); n != 1 {
			t.Errorf("the photo is drawn %d times", n)
		}
		if n := strings.Count(page, "A fine plaque, easy to find."); n != 1 {
			t.Errorf("the comment is shown %d times", n)
		}
		if n := strings.Count(page, `action="/review/mute"`); n != 4 {
			t.Errorf("%d mute forms for 4 cards", n)
		}
		for _, want := range []string{
			"Waiting here: 3 items from reports, 3 photos and 2 comments.", webtext.Get("page.review.visit.each"),
			webtext.Get("page.review.visit.accept"), "Left of the door.",
			webtext.Format("page.review.change.chose", "text", webtext.Get("log.access.limited")), webtext.Get("page.review.visit.accept_map"),
		} {
			if !strings.Contains(page, htmlEscape(want)) {
				t.Errorf("the page lacks %q", want)
			}
		}
		if n := strings.Count(page, ">"+htmlEscape(webtext.Get("page.review.visit.accept_map"))+"<"); n != 2 {
			t.Errorf("%d buttons say that they change the map, want those of the two cards with an answer about access", n)
		}
		// The other pages and the kind filter are as they were, and so are the tabs' counts.
		if p := string(h.Do("GET", "/review/comments", "", nil, cookie(c)).Raw); !strings.Contains(p, "A fine plaque, easy to find.") || !strings.Contains(p, "Bob was here too.") {
			t.Error("/review/comments lost its comments")
		}
		if p := string(h.Do("GET", "/review/photos", "", nil, cookie(c)).Raw); strings.Count(p, `<img src="/review/photos/`) != 3 {
			t.Error("/review/photos lost its photos")
		}
		if p := string(h.Do("GET", "/review?kind=note", "", nil, cookie(c)).Raw); strings.Contains(p, "<img") || strings.Contains(p, "A fine plaque") ||
			!strings.Contains(p, "Photos (3)") || !strings.Contains(p, "Comments (2)") || len(visitForms(p)) != 1 {
			t.Error("one kind asked for: photos or comments stand there, or the tabs lost their numbers")
		}
	})

	t.Run("SV-RWEB-33 one Accept decides the photo, the comment and every part of the card, through their own rules; each can still be undone; a part that changes the map is described before the button [REQ-10][REQ-22]", func(t *testing.T) {
		h := visitHarness(t)
		a := rkAccount(h, alice)
		r := rkRep("plaques-1201", "plaques").with("note", "Left of the door.", "gone", true, "outcome", "not_found")
		rkPost(t, h, a, r, 201)
		k := uploadKey(t, h, a, 1)
		cm := written(t, h, a, 1, "placeId", "plaques-1201")
		c := reviewSession(t, h, owner)
		page, csrf := pageCSRF(t, h, c)
		if !strings.Contains(page, htmlEscape(webtext.Get("page.review.visit.accept_map"))) || !strings.Contains(page, htmlEscape(webtext.Get("page.review.gone"))) ||
			strings.Index(page, htmlEscape(webtext.Get("page.review.gone"))) > strings.Index(page, `action="/review/visit"`) {
			t.Fatal("the change to the map is not described before the button")
		}
		forms := visitForms(page)
		if len(forms) != 1 || len(forms[0]) != 4 {
			t.Fatalf("forms %v", forms)
		}
		res := visitPost(t, h, c, csrf, "accept", forms[0], testutil.Header("Origin", testutil.PublicURL))
		if res.Status != 303 || res.Header.Get("Location") != "/review?done=visit_saved" {
			t.Fatalf("accept: %d %v", res.Status, res.Header.Get("Location"))
		}
		if h.SQLInt("SELECT count(*) FROM report_parts WHERE review = 'accepted'") != 2 || h.SQLInt("SELECT count(*) FROM report_parts WHERE part = 'note' AND publish = 1") != 1 ||
			h.SQLInt("SELECT count(*) FROM corrections") != 2 || h.SQLInt("SELECT count(*) FROM photos WHERE state = 'accepted'") != 1 ||
			h.SQLInt("SELECT count(*) FROM comments WHERE state = 'accepted'") != 1 {
			t.Fatal("not everything on the card was accepted through its own rules")
		}
		page = string(h.Do("GET", "/review?done=visit_saved", "", nil, cookie(c)).Raw)
		if len(visitForms(page)) != 0 || !strings.Contains(page, webtext.Get("page.review.saved")) {
			t.Fatal("the card is still there, or the page does not say it was saved")
		}
		// Each can be undone on its own, from this page.
		if n := strings.Count(page, `value="undo"`); n != 4 {
			t.Fatalf("%d undo buttons, want 4", n)
		}
		u := h.Do("POST", "/review/comments/decide", "", nil, cookie(c), testutil.Form("key="+cm+"&decision=undo&back=queue&csrf="+csrf))
		if u.Status != 303 || u.Header.Get("Location") != "/review?done=comment_undone" {
			t.Fatalf("undo the comment: %d %v", u.Status, u.Header.Get("Location"))
		}
		u = h.Do("POST", "/review/photos/decide", "", nil, cookie(c), testutil.Form("key="+k+"&decision=undo&back=queue&csrf="+csrf))
		if u.Status != 303 || u.Header.Get("Location") != "/review?done=photo_undone" {
			t.Fatalf("undo the photo: %d %v", u.Status, u.Header.Get("Location"))
		}
		u = h.Do("POST", "/review/decide", "", nil, cookie(c), testutil.Form("reportId="+r.id()+"&part=gone&decision=undo&csrf="+csrf))
		if u.Status != 303 || u.Header.Get("Location") != "/review?done=undone" {
			t.Fatalf("undo the part: %d %v", u.Status, u.Header.Get("Location"))
		}
		page = string(h.Do("GET", "/review?done=comment_undone", "", nil, cookie(c)).Raw)
		if f := visitForms(page); len(f) != 1 || len(f[0]) != 3 || !strings.Contains(page, htmlEscape(webtext.Get("page.review.comment.undone"))) {
			t.Fatalf("after three undos the visit does not wait again with three things: %v", f)
		}
	})

	t.Run("SV-RWEB-34 something sent after the card was drawn stays waiting; something decided elsewhere meanwhile does not stop the rest, and the notice says so; the card has no button that refuses it all, and a posted refusal decides nothing [REQ-10][REQ-22]", func(t *testing.T) {
		h := visitHarness(t)
		a := rkAccount(h, alice)
		_, k1, c1 := aVisit(t, h, a)
		c := reviewSession(t, h, owner)
		page, csrf := pageCSRF(t, h, c)
		forms := visitForms(page)
		if len(forms) != 1 {
			t.Fatalf("forms %v", forms)
		}
		main := visitFormRE.FindString(page)
		if strings.Count(main, "<button") != 1 || strings.Contains(main, `value="reject"`) {
			t.Fatalf("the card's form is not one Accept button: %s", main)
		}
		sum := h.Checksum(nil)
		if res := visitPost(t, h, c, csrf, "reject", forms[0]); res.Status != 303 || res.Header.Get("Location") != "/review?done=bad_decision" || h.Checksum(nil) != sum {
			t.Fatalf("a posted refusal: %d %v", res.Status, res.Header.Get("Location"))
		}
		if p := string(h.Do("GET", "/review?done=bad_decision", "", nil, cookie(c)).Raw); !strings.Contains(p, htmlEscape(webtext.Get("page.review.error.bad_decision"))) {
			t.Fatal("no sentence for a posted refusal")
		}
		late := uploadKey(t, h, a, 2) // the same visit, sent after the card was drawn
		h.Do("POST", "/review/comments/decide", "", nil, cookie(c), testutil.Form("key="+c1+"&decision=reject&reason=personal&back=queue&csrf="+csrf))
		res := visitPost(t, h, c, csrf, "accept", forms[0])
		if res.Status != 303 || res.Header.Get("Location") != "/review?done=visit_some" {
			t.Fatalf("accept: %d %v", res.Status, res.Header.Get("Location"))
		}
		if h.SQLInt("SELECT count(*) FROM photos WHERE key = ? AND state = 'pending'", late) != 1 {
			t.Fatal("a photo sent after the card was drawn was decided")
		}
		if h.SQLInt("SELECT count(*) FROM photos WHERE key = ? AND state = 'accepted'", k1) != 1 || h.SQLInt("SELECT count(*) FROM report_parts WHERE review = 'accepted'") != 2 {
			t.Fatal("the rest of the card was not accepted")
		}
		if h.SQLInt("SELECT count(*) FROM comments WHERE key = ? AND state = 'rejected' AND reason = 'personal'", c1) != 1 {
			t.Fatal("the comment refused on its own was changed by the card's form")
		}
		if p := string(h.Do("GET", "/review?done=visit_some", "", nil, cookie(c)).Raw); !strings.Contains(p, htmlEscape(webtext.Get("page.review.visit.some"))) {
			t.Fatal("the notice does not say that something was left")
		}
		// The same form again: nothing is left to decide.
		if res := visitPost(t, h, c, csrf, "accept", forms[0]); res.Header.Get("Location") != "/review?done=visit_none" {
			t.Fatalf("again: %v", res.Header.Get("Location"))
		}
		if p := string(h.Do("GET", "/review?done=visit_none", "", nil, cookie(c)).Raw); !strings.Contains(p, htmlEscape(webtext.Get("page.review.visit.none"))) {
			t.Fatal("no sentence for visit_none")
		}
	})

	t.Run("SV-RWEB-35 the visit form wants a live session, the same origin and the CSRF field; a forged list decides nothing that is not waiting, nothing malformed, no report without its stored number, and nothing on a wrong decision or too long a list [REQ-10]", func(t *testing.T) {
		h := visitHarness(t)
		a := rkAccount(h, alice)
		r, k1, c1 := aVisit(t, h, a)
		c := reviewSession(t, h, owner)
		page, csrf := pageCSRF(t, h, c)
		do := visitForms(page)[0]
		sum := h.Checksum(nil)
		if res := h.Do("POST", "/review/visit", "", nil, testutil.Form(url.Values{"csrf": {csrf}, "decision": {"accept"}, "do": do}.Encode())); res.Status != 303 || res.Header.Get("Location") != "/review/signin" {
			t.Fatalf("no session: %d %v", res.Status, res.Header)
		}
		for what, res := range map[string]*testutil.Response{
			"no csrf":        visitPost(t, h, c, "", "accept", do),
			"wrong csrf":     visitPost(t, h, c, "00", "accept", do),
			"another origin": visitPost(t, h, c, csrf, "accept", do, testutil.Header("Origin", "https://evil.example")),
		} {
			if res.Status != 403 {
				t.Errorf("%s: %d", what, res.Status)
			}
		}
		long := make([]string, 65)
		for i := range long {
			long[i] = "p|" + k1
		}
		for what, res := range map[string]*testutil.Response{
			"an empty list":    visitPost(t, h, c, csrf, "accept", nil),
			"too long a list":  visitPost(t, h, c, csrf, "accept", long),
			"malformed":        visitPost(t, h, c, csrf, "accept", []string{"x|" + k1, "p|../" + k1, "c|", "r||access|" + r.id(), "r|1|access", "p", ""}),
			"no stored number": visitPost(t, h, c, csrf, "accept", []string{"r||access|" + r.id(), "r|abc|note|" + r.id()}),
		} {
			if res.Status != 303 || res.Header.Get("Location") != "/review?done=visit_none" {
				t.Errorf("%s: %d %v", what, res.Status, res.Header.Get("Location"))
			}
		}
		if res := visitPost(t, h, c, csrf, "publish", do); res.Header.Get("Location") != "/review?done=bad_decision" {
			t.Errorf("a wrong decision: %v", res.Header.Get("Location"))
		}
		if h.Checksum(nil) != sum {
			t.Fatal("a refused or forged form changed something")
		}
		// Things that are not waiting are left as they are: a refused comment is not accepted by a forged list.
		h.Do("POST", "/review/comments/decide", "", nil, cookie(c), testutil.Form("key="+c1+"&decision=reject&reason=personal&back=queue&csrf="+csrf))
		if res := visitPost(t, h, c, csrf, "accept", []string{"c|" + c1}); res.Header.Get("Location") != "/review?done=visit_none" {
			t.Fatalf("a refused comment: %v", res.Header.Get("Location"))
		}
		if h.SQLInt("SELECT count(*) FROM comments WHERE key = ? AND state = 'rejected'", c1) != 1 {
			t.Fatal("a forged list changed a decided comment")
		}
	})

	t.Run("SV-RWEB-36 each thing of a visit can still be decided on its own in the card's folded part: a good photo kept and a bad comment refused with its own reason [REQ-10][REQ-22]", func(t *testing.T) {
		h := visitHarness(t)
		a := rkAccount(h, alice)
		_, k1, c1 := aVisit(t, h, a)
		c := reviewSession(t, h, owner)
		page, csrf := pageCSRF(t, h, c)
		det := page[strings.Index(page, "<details><summary>"+htmlEscape(webtext.Get("page.review.visit.each"))):]
		det = det[:strings.Index(det, "</details>")]
		for _, want := range []string{`action="/review/photos/decide"`, `name="key" value="` + k1 + `"`, `action="/review/comments/decide"`, `name="key" value="` + c1 + `"`,
			`value="personal"`, `value="blurry"`, `action="/review/decide"`, `name="part" value="note"`, `name="part" value="access"`, "<textarea"} {
			if !strings.Contains(det, want) {
				t.Errorf("the folded part lacks %s", want)
			}
		}
		if res := h.Do("POST", "/review/photos/decide", "", nil, cookie(c), testutil.Form("key="+k1+"&decision=accept&back=queue&csrf="+csrf)); res.Header.Get("Location") != "/review?done=photo_saved" {
			t.Fatalf("photo: %v", res.Header.Get("Location"))
		}
		if res := h.Do("POST", "/review/comments/decide", "", nil, cookie(c), testutil.Form("key="+c1+"&decision=reject&reason=personal&back=queue&csrf="+csrf)); res.Header.Get("Location") != "/review?done=comment_saved" {
			t.Fatalf("comment: %v", res.Header.Get("Location"))
		}
		if h.SQLInt("SELECT count(*) FROM photos WHERE key = ? AND state = 'accepted'", k1) != 1 || h.SQLInt("SELECT count(*) FROM comments WHERE key = ? AND state = 'rejected' AND reason = 'personal'", c1) != 1 {
			t.Fatal("the separate decisions did not hold")
		}
		page = string(h.Do("GET", "/review?done=comment_saved", "", nil, cookie(c)).Raw)
		if f := visitForms(page); len(f) != 1 || len(f[0]) != 2 || strings.Contains(page, "<img") {
			t.Fatalf("the card does not keep just the report's two parts: %v", f)
		}
	})

	t.Run("SV-RWEB-37 the card says once who visited, when and where the phone was; a part, photo or comment that says the same leaves its own line out, one that differs keeps it, and every warning stays; Accept comes before the folded forms [REQ-10][REQ-22]", func(t *testing.T) {
		h := visitHarness(t)
		a := rkAccount(h, alice)
		aVisit(t, h, a)
		// the same visit, but a comment that the phone filed under another place name, and a photo taken another day
		written(t, h, a, 3, "placeId", "plaques-1201", "text", "Filed under its old name.", "place",
			map[string]any{"id": "plaques-1201", "layer": "plaques", "name": "The old name", "pos": []float64{51.5073, -0.1276}})
		uploadKey(t, h, a, 2, func(rec map[string]any) { rec["takenDay"] = "2026-12-07"; rec["report"] = rkRepLastID(t, h) })
		c := reviewSession(t, h, owner)
		page, _ := pageCSRF(t, h, c)
		card := page[strings.Index(page, `<div class="visit">`):]
		card = card[:strings.Index(card, "<details>")]
		handle := htmlEscape(webtext.Format("page.review.visit.who_band", "day", "8 December 2026", "author", rkHandle(h, alice), "band", webtext.Get("page.review.band.at")))
		if strings.Count(card, handle) != 1 {
			t.Fatalf("the card does not say once who visited and where the phone was:\n%s", card)
		}
		for _, gone := range []string{"Visited 2026-12-08 by " + rkHandle(h, alice) + ", at the place. Sent", "Sent 2026-12-08 by " + rkHandle(h, alice) + " for Blue plaque, Ada Lovelace, taken 2026-12-08",
			htmlEscape(webtext.Get("page.review.photo.no_visit")), "Written 2026-12-08, sent 2026-12-08 by " + rkHandle(h, alice) + ", on Blue plaque, Ada Lovelace."} {
			if strings.Contains(card, gone) {
				t.Errorf("the card repeats %q", gone)
			}
		}
		for _, kept := range []string{htmlEscape(webtext.Get("page.review.visit.source.camera")), "Credit: Ada L.", "m north-west of the pin",
			"on The old name.", "taken 2026-12-07", htmlEscape(webtext.Get("page.review.check.none"))} {
			if !strings.Contains(card, kept) {
				t.Errorf("the card lost %q", kept)
			}
		}
		if strings.Index(page, `action="/review/visit"`) > strings.Index(page, "<details><summary>"+htmlEscape(webtext.Get("page.review.visit.each"))) {
			t.Error("Accept comes after the folded forms")
		}
	})

	t.Run("SV-RWEB-38 with one kind asked for, the tabs still count every photo and comment that waits, and the line counts the reports' parts of every kind, as before [REQ-10][REQ-22]", func(t *testing.T) {
		h := visitHarness(t)
		a, b := rkAccount(h, alice), rkAccount(h, bob)
		aVisit(t, h, a)
		uploadKey(t, h, b, 2)
		written(t, h, b, 2, "placeId", "plaques-1201")
		c := reviewSession(t, h, owner)
		for q, want := range map[string][]string{
			"":             {"Photos (2)", "Comments (2)", "Waiting here: 2 items from reports, 2 photos and 2 comments."},
			"?kind=note":   {"Photos (2)", "Comments (2)", "Waiting here: 2 items from reports."},
			"?kind=access": {"Photos (2)", "Comments (2)", "Waiting here: 2 items from reports."},
			"?kind=gone":   {"Photos (2)", "Comments (2)", htmlEscape(webtext.Get("page.review.empty_here"))},
		} {
			p := string(h.Do("GET", "/review"+q, "", nil, cookie(c)).Raw)
			for _, w := range want {
				if !strings.Contains(p, w) {
					t.Errorf("%q lacks %q", q, w)
				}
			}
			if q != "" && (strings.Contains(p, "<img") || strings.Contains(p, `action="/review/comments/decide"`)) {
				t.Errorf("%q shows photos or comments", q)
			}
		}
	})
}
