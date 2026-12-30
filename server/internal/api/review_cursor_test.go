package api_test

import (
	"fmt"
	"net/url"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/testutil"
)

func noteTexts(q map[string]any) []string {
	var out []string
	for _, it := range q["items"].([]any) {
		out = append(out, it.(map[string]any)["payload"].(map[string]any)["text"].(string))
	}
	return out
}

// Review round 2, SL-06: the next page starts after the last item shown, whatever was decided meanwhile.
func TestReviewQueue_CursorAfterDecisions(t *testing.T) {
	t.Run("SV-REV-25 deciding the items of page 1 does not skip items on page 2, in the JSON queue and on the page [REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t, testutil.Unlimited())
		a := rkAccount(h, "alice@example.org")
		for i := 1; i <= 6; i++ {
			rkPost(t, h, a, rkRep(fmt.Sprintf("n-%d", i), "rocks").with("outcome", "not_looked", "note", fmt.Sprintf("note %d", i)), 201)
			h.Clock.Advance(time.Minute)
		}
		page1 := queueOf(t, h, rv, "?kind=note&limit=2")
		if strings.Join(noteTexts(page1), ",") != "note 1,note 2" || page1["next"] == nil {
			t.Fatalf("page 1 %v next %v", noteTexts(page1), page1["next"])
		}
		for _, it := range page1["items"].([]any) {
			decide(t, h, rv, decItem(it.(map[string]any), "keep"))
		}
		page2 := queueOf(t, h, rv, "?kind=note&limit=2&cursor="+url.QueryEscape(page1["next"].(string)))
		if got := strings.Join(noteTexts(page2), ","); got != "note 3,note 4" {
			t.Fatalf("page 2 after deciding page 1: %s", got)
		}
		page3 := queueOf(t, h, rv, "?kind=note&limit=2&cursor="+url.QueryEscape(page2["next"].(string)))
		if got := strings.Join(noteTexts(page3), ","); got != "note 5,note 6" || page3["next"] != nil {
			t.Fatalf("page 3: %s next %v", got, page3["next"])
		}

		// The page's Next link carries the same cursor: decide the first 50 of 55, then follow it.
		h2, _ := reviewHarness(t, testutil.Unlimited())
		b := rkAccount(h2, "bob@example.org")
		for i := 0; i < 55; i++ {
			rkPost(t, h2, b, rkRep(fmt.Sprintf("m-%02d", i), "rocks").with("outcome", "not_looked", "note", fmt.Sprintf("note %02d", i)), 201)
			h2.Clock.Advance(time.Minute)
		}
		c := reviewSession(t, h2, owner)
		page, _ := pageCSRF(t, h2, c)
		next := nextHref(t, page)
		// The first 50 are decided (as by their forms; the forms themselves are SV-REV-24's and SV-RWEB-21's).
		h2.MustExec(`UPDATE report_parts SET review = 'accepted' WHERE report_seq IN (SELECT seq FROM reports ORDER BY created_at LIMIT 50)`)
		res := h2.Do("GET", next, "", nil, cookie(c))
		if n := strings.Count(string(res.Raw), ` action="/review/decide"`); n != 5 || !strings.Contains(string(res.Raw), "note 50") || !strings.Contains(string(res.Raw), "note 54") {
			t.Fatalf("second page after deciding the first: %d forms", n)
		}
	})

	t.Run("SV-REV-26 a cursor the server did not give is refused by the JSON queue and ignored by the page [REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		for _, c := range []string{"x", "6", "1.2.3", "0.9.1.1.note", "0.4.1.0.note", "0.4.1.1.photo", "0.1.1.1.note", "-1.4.1.1.note"} {
			if res := h.Do("GET", "/v1/review/queue?cursor="+url.QueryEscape(c), rv.Token, nil); res.Status != 400 || res.Str("field") != "cursor" {
				t.Errorf("%q: %d %s", c, res.Status, res.Raw)
			}
		}
		c := reviewSession(t, h, owner)
		if res := h.Do("GET", "/review?cursor=nonsense", "", nil, cookie(c)); res.Status != 200 {
			t.Fatalf("page with a bad cursor: %d", res.Status)
		}
	})
}

func TestReviewSuggestions_CursorAfterDecisions(t *testing.T) {
	t.Run("SV-RSUG-06 setting the status of page 1's suggestions does not skip suggestions on page 2 [REQ-11][REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t, testutil.Unlimited())
		a := rkAccount(h, "alice@example.org")
		var ids []string
		for i := 1; i <= 4; i++ {
			ids = append(ids, sendSuggestion(t, h, a, i))
		}
		page1 := reviewSuggestions(t, h, rv, "?limit=2")
		if strings.Join(idsOf(page1), ",") != ids[0]+","+ids[1] || page1["next"] == nil {
			t.Fatalf("page 1 %v", idsOf(page1))
		}
		for _, it := range page1["suggestions"].([]any) {
			m := it.(map[string]any)
			if r := h.Do("POST", "/v1/review/suggestions/"+m["id"].(string), rv.Token, map[string]any{"status": "seen", "item": m["item"]}); r.Status != 200 {
				t.Fatalf("seen: %d %s", r.Status, r.Raw)
			}
		}
		page2 := reviewSuggestions(t, h, rv, "?limit=2&cursor="+url.QueryEscape(page1["next"].(string)))
		if got := strings.Join(idsOf(page2), ","); got != ids[2]+","+ids[3] {
			t.Fatalf("page 2 after page 1 was seen: %s", got)
		}
	})
}

// nextHref is the page's Next link, unescaped.
func nextHref(t *testing.T, page string) string {
	t.Helper()
	i := strings.Index(page, `href="/review?cursor=`)
	if i < 0 {
		t.Fatal("no next link")
	}
	rest := page[i+len(`href="`):]
	return strings.ReplaceAll(rest[:strings.IndexByte(rest, '"')], "&amp;", "&")
}
