package api_test

import (
	"html"
	"net/url"
	"regexp"
	"strings"
	"testing"

	"interestingrocks/internal/testutil"
	"interestingrocks/internal/webtext"
)

// decideByForm posts one decision through the review page and returns where the browser is sent.
func decideByForm(t *testing.T, h *testutil.Harness, c, csrf, form string) string {
	t.Helper()
	res := h.Do("POST", "/review/decide", "", nil, cookie(c), testutil.Form(form+"&csrf="+csrf))
	if res.Status != 303 {
		t.Fatalf("decide %s: %d %s", form, res.Status, res.Raw)
	}
	return res.Header.Get("Location")
}

func reviewPageAt(t *testing.T, h *testutil.Harness, c, path string) string {
	t.Helper()
	res := h.Do("GET", path, "", nil, cookie(c))
	if res.Status != 200 {
		t.Fatalf("%s: %d", path, res.Status)
	}
	return string(res.Raw)
}

var undoFormRE = regexp.MustCompile(`(?s)<form method="post" action="/review/decide"[^>]*>\s*<input type="hidden" name="csrf" value="[0-9a-f]+">\s*<input type="hidden" name="reportId" value="([^"]+)">\s*<input type="hidden" name="part" value="([^"]+)">\s*<input type="hidden" name="item" value="[0-9]+">\s*<button type="submit" name="decision" value="undo"`)

func TestReviewPageResults(t *testing.T) {
	t.Run("SV-RWEB-20 a decision that fails sends the reviewer back to the page saying why: not_found, not_pending, bad_text, bad_decision [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		a := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques").with("note", "Moss on the lower half.")
		rkPost(t, h, a, r, 201)
		c := reviewSession(t, h, owner)
		_, csrf := pageCSRF(t, h, c)
		cases := []struct{ form, code string }{
			{"reportId=" + url.QueryEscape("<b>made-up</b>") + "&part=note&decision=publish", "not_found"},
			{"reportId=" + r.id() + "&part=note&decision=publish&text=" + strings.Repeat("x", 501), "bad_text"},
			{"reportId=" + r.id() + "&part=note&decision=accept", "bad_decision"},
			{"reportId=" + r.id() + "&part=note&decision=keep", "saved"},
			{"reportId=" + r.id() + "&part=note&decision=keep", "not_pending"},
		}
		for _, cs := range cases {
			loc := decideByForm(t, h, c, csrf, cs.form)
			if loc != "/review?done="+cs.code {
				t.Fatalf("%s: sent to %q, want done=%s", cs.form, loc, cs.code)
			}
			page := reviewPageAt(t, h, c, loc)
			key := "page.review.error." + cs.code
			if cs.code == "saved" {
				key = "page.review.saved"
			}
			if !strings.Contains(page, html.EscapeString(webtext.Get(key))) {
				t.Errorf("%s: page lacks %q", cs.code, webtext.Get(key))
			}
		}
	})

	t.Run("SV-RWEB-21 the page lists the reviewer's recent decisions with Undo; undo puts the part back in the queue and leaves the list [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		a := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques").with("note", "Moss on the lower half.")
		rkPost(t, h, a, r, 201)
		c := reviewSession(t, h, owner)
		page, csrf := pageCSRF(t, h, c)
		if undoFormRE.MatchString(page) {
			t.Fatal("an undo form before any decision")
		}
		decideByForm(t, h, c, csrf, "reportId="+r.id()+"&part=note&decision=publish")
		page = reviewPageAt(t, h, c, "/review")
		if !strings.Contains(page, webtext.Get("page.review.recent")) {
			t.Fatal("no recent decisions heading")
		}
		want := webtext.Format("page.review.recent_item", "kind", webtext.Get("page.review.kind.note"), "place", "Place plaques-1201",
			"decision", webtext.Get("page.review.decision.published"), "day", "2026-12-08")
		if !strings.Contains(page, html.EscapeString(want)) {
			t.Fatalf("lacks %q in\n%s", want, page)
		}
		m := undoFormRE.FindStringSubmatch(page)
		if m == nil || m[1] != r.id() || m[2] != "note" {
			t.Fatalf("undo form: %v", m)
		}
		if n := h.SQLInt(`SELECT count(*) FROM corrections`); n != 1 {
			t.Fatalf("%d corrections", n)
		}
		if loc := decideByForm(t, h, c, csrf, "reportId="+r.id()+"&part=note&decision=undo"); loc != "/review?done=undone" {
			t.Fatalf("undo: %q", loc)
		}
		page = reviewPageAt(t, h, c, "/review?done=undone")
		if !strings.Contains(page, html.EscapeString(webtext.Get("page.review.undone"))) || undoFormRE.MatchString(page) {
			t.Fatal("after undo: no notice, or still listed")
		}
		if n := h.SQLInt(`SELECT count(*) FROM corrections`); n != 0 {
			t.Fatal("the correction stayed")
		}
		if n := h.SQLInt(`SELECT count(*) FROM report_parts WHERE review = 'pending'`); n != 1 {
			t.Fatal("the part is not pending again")
		}
	})

	t.Run("SV-RWEB-22 a decision whose correction is live is still in the recent list and can be undone; the page says when it comes off the map [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		a := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques").with("gone", true, "outcome", "not_found")
		rkPost(t, h, a, r, 201)
		c := reviewSession(t, h, owner)
		_, csrf := pageCSRF(t, h, c)
		if loc := decideByForm(t, h, c, csrf, "reportId="+r.id()+"&part=gone&decision=accept"); loc != "/review?done=saved" {
			t.Fatalf("accept: %q", loc)
		}
		h.MustExec(`INSERT INTO export_batches(created_at, changes, file) VALUES (1, 1, 'f.json')`)
		h.MustExec(`UPDATE corrections SET exported_in = 1`)
		page := reviewPageAt(t, h, c, "/review")
		if !undoFormRE.MatchString(page) || !strings.Contains(page, html.EscapeString(webtext.Get("page.review.recent_body"))) {
			t.Fatal("a live decision offers no undo, or the page does not say what it does")
		}
		loc := decideByForm(t, h, c, csrf, "reportId="+r.id()+"&part=gone&decision=undo")
		if loc != "/review?done=undone" || h.SQLInt("SELECT count(*) FROM corrections") != 0 {
			t.Fatalf("undo once live: %q", loc)
		}
	})

	t.Run("SV-RWEB-23 an unknown done value shows nothing, and the page links to the suggestions page [REQ-10][REQ-11]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		c := reviewSession(t, h, owner)
		page := reviewPageAt(t, h, c, "/review?done="+url.QueryEscape("<script>x</script>"))
		if strings.Contains(page, "script") || strings.Contains(page, `role="status"`) {
			t.Fatal("an unknown done value was shown")
		}
		if !strings.Contains(page, `<a href="/review/suggestions">`+webtext.Get("page.review.to_suggestions")+`</a>`) {
			t.Fatal("no link to the suggestions page")
		}
	})
}
