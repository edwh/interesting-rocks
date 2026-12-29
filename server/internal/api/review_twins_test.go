package api_test

import (
	"net/url"
	"regexp"
	"strings"
	"testing"

	"interestingrocks/internal/testutil"
)

// Report ids are chosen by the phone and unique per account only (server.md 3.3), so two accounts can store the
// same id. A decision must land on the item the reviewer was shown, never on its twin (review round 2, SL-02).

// twinItems returns the queue items of one report id and part, in queue order.
func twinItems(t *testing.T, q map[string]any, id, part string) []map[string]any {
	t.Helper()
	var out []map[string]any
	for _, it := range q["items"].([]any) {
		m := it.(map[string]any)
		if m["reportId"] == id && m["part"] == part {
			out = append(out, m)
		}
	}
	return out
}

func decItem(it map[string]any, decision string, text ...string) map[string]any {
	m := dec(it["reportId"].(string), it["part"].(string), decision, text...)
	m["item"] = it["item"]
	return m
}

func TestReview_SameReportIdTwoAccounts(t *testing.T) {
	// bad and good send the same report id; corro agrees with good, so good's item comes first in the queue
	// although bad's report was stored first.
	setup := func(t *testing.T) (*testutil.Harness, testutil.Device, string) {
		h, rv := reviewHarness(t, testutil.Unlimited())
		bad, good, corro := rkAccount(h, "bad@example.org"), rkAccount(h, "good@example.org"), rkAccount(h, "corro@example.org")
		r := rkRep("amb-9", "plaques")
		rkPost(t, h, bad, r.with("position", map[string]any{"lat": 51.77, "lon": -0.1276, "method": "map"}, "note", "BAD NOTE http://spam.example"), 201)
		rkPost(t, h, good, r.with("position", map[string]any{"lat": 51.50745, "lon": -0.12775, "method": "map"}, "note", "Good note"), 201)
		rkPost(t, h, corro, rkRep("amb-9", "plaques").with("position", map[string]any{"lat": 51.50741, "lon": -0.12771, "method": "map"}), 201)
		return h, rv, r.id()
	}

	t.Run("SV-REV-22 TestReview_SameReportIdTwoAccounts_DecisionAppliesToItemShown: accept, publish and undo act on the item shown, not on its twin [REQ-10]", func(t *testing.T) {
		anyAge(t)
		h, rv, id := setup(t)
		pos := twinItems(t, queueOf(t, h, rv, "?kind=position"), id, "position")
		if len(pos) != 2 || pos[0]["corroboratedBy"] != float64(1) {
			t.Fatalf("twins %s", rkJSON(pos))
		}
		if pos[0]["item"] == nil || pos[0]["item"] == pos[1]["item"] {
			t.Fatalf("the twins are not told apart: %s", rkJSON(pos))
		}
		shown := pos[0] // good's 33 m move
		res := decide(t, h, rv, decItem(shown, "accept"))
		if res[0].(map[string]any)["review"] != "accepted" {
			t.Fatalf("accept %s", rkJSON(res))
		}
		if n := h.SQLInt(`SELECT count(*) FROM corrections WHERE place_id = 'amb-9' AND kind = 'move' AND payload LIKE '%51.77%'`); n != 0 {
			t.Fatal("the other author's 30 km move was accepted")
		}
		if n := h.SQLInt(`SELECT count(*) FROM corrections WHERE place_id = 'amb-9' AND kind = 'move' AND payload LIKE '%51.50745%'`); n != 1 {
			t.Fatal("the move shown was not accepted")
		}
		left := twinItems(t, queueOf(t, h, rv, "?kind=position"), id, "position")
		if len(left) != 1 || left[0]["item"] != pos[1]["item"] {
			t.Fatalf("still listed %s", rkJSON(left))
		}

		// Undo of the accepted item undoes that item, though its twin is pending.
		res = decide(t, h, rv, decItem(shown, "undo"))
		if res[0].(map[string]any)["review"] != "pending" {
			t.Fatalf("undo %s", rkJSON(res))
		}
		if n := h.SQLInt(`SELECT count(*) FROM corrections WHERE place_id = 'amb-9'`); n != 0 {
			t.Fatalf("%d corrections after undo", n)
		}

		// Publishing the good note with the reviewer's wording publishes that note, not the twin.
		notes := twinItems(t, queueOf(t, h, rv, "?kind=note"), id, "note")
		var goodNote map[string]any
		for _, n := range notes {
			if n["payload"].(map[string]any)["text"] == "Good note" {
				goodNote = n
			}
		}
		if len(notes) != 2 || goodNote == nil {
			t.Fatalf("notes %s", rkJSON(notes))
		}
		decide(t, h, rv, decItem(goodNote, "publish", "Good note, edited"))
		if n := h.SQLInt(`SELECT count(*) FROM corrections WHERE kind = 'note' AND payload LIKE '%Good note, edited%'`); n != 1 {
			t.Fatal("the note shown was not published")
		}
		if n := h.SQLInt(`SELECT count(*) FROM report_parts p JOIN reports r ON r.seq = p.report_seq JOIN users u ON u.id = r.user_id
			WHERE u.email = 'bad@example.org' AND p.review != 'pending'`); n != 0 {
			t.Fatalf("%d of the twin's parts were decided", n)
		}
	})

	t.Run("SV-REV-23 a decision that names a report id two accounts share but no item is refused as ambiguous and changes nothing; an item that is not that report is not_found [REQ-10]", func(t *testing.T) {
		h, rv, id := setup(t)
		rkPost(t, h, rkAccount(h, "x@example.org"), rkRep("amb-10", "plaques").with("gone", true, "outcome", "not_found"), 201)
		goneItem := twinItems(t, queueOf(t, h, rv, "?kind=gone"), rkRepLastID(t, h), "gone")
		if len(goneItem) != 1 {
			t.Fatal("no gone item")
		}
		sum := h.Checksum(map[string][]string{"devices": {"last_seen_day"}})
		wrong := dec(id, "position", "accept")
		wrong["item"] = goneItem[0]["item"] // an item of another report
		bogus := dec(id, "position", "accept")
		bogus["item"] = "not-a-number"
		res := decide(t, h, rv, dec(id, "position", "accept"), dec(id, "position", "undo"), dec(id, "note", "publish", "x"), wrong, bogus)
		for i, want := range []string{"ambiguous", "ambiguous", "ambiguous", "not_found", "not_found"} {
			if got := res[i].(map[string]any)["error"]; got != want {
				t.Fatalf("decision %d: %v, want %s (%s)", i, got, want, rkJSON(res))
			}
		}
		if h.Checksum(map[string][]string{"devices": {"last_seen_day"}}) != sum {
			t.Fatal("a refused decision changed something")
		}
		if n := h.SQLInt(`SELECT count(*) FROM report_parts WHERE review != 'pending'`); n != 0 {
			t.Fatalf("%d parts decided", n)
		}
	})

	t.Run("SV-REV-24 the review page's forms carry the item, and a page decision lands on the item shown [REQ-10]", func(t *testing.T) {
		anyAge(t)
		h, _, id := setup(t)
		c := reviewSession(t, h, owner)
		page, csrf := pageCSRF(t, h, c)
		re := regexp.MustCompile(`name="reportId" value="` + id + `">\s*<input type="hidden" name="part" value="position">\s*<input type="hidden" name="item" value="(\d+)">`)
		m := re.FindAllStringSubmatch(page, -1)
		if len(m) != 2 || m[0][1] == m[1][1] {
			t.Fatalf("forms %v", m)
		}
		form := "reportId=" + url.QueryEscape(id) + "&part=position&item=" + m[0][1] + "&decision=accept&csrf=" + csrf
		res := h.Do("POST", "/review/decide", "", nil, cookie(c), testutil.Form(form), testutil.Header("Origin", testutil.PublicURL))
		if res.Status != 303 || !strings.HasSuffix(res.Header.Get("Location"), "done=saved") {
			t.Fatalf("decide %d %v", res.Status, res.Header)
		}
		if n := h.SQLInt(`SELECT count(*) FROM corrections WHERE payload LIKE '%51.50745%'`); n != 1 {
			t.Fatal("the move shown was not accepted")
		}
		if n := h.SQLInt(`SELECT count(*) FROM corrections WHERE payload LIKE '%51.77%'`); n != 0 {
			t.Fatal("the twin was accepted")
		}
		page, _ = pageCSRF(t, h, c)
		undo := regexp.MustCompile(`name="item" value="` + m[0][1] + `">\s*<button type="submit" name="decision" value="undo"`)
		if !undo.MatchString(page) {
			t.Fatal("the recent decision's undo form does not carry the item")
		}
		// A form without the item for the shared id is refused with a notice, and changes nothing.
		res = h.Do("POST", "/review/decide", "", nil, cookie(c), testutil.Form("reportId="+url.QueryEscape(id)+"&part=note&decision=publish&csrf="+csrf),
			testutil.Header("Origin", testutil.PublicURL))
		if res.Header.Get("Location") != "/review?done=ambiguous" {
			t.Fatalf("no item: %v", res.Header.Get("Location"))
		}
		if n := h.SQLInt(`SELECT count(*) FROM corrections WHERE kind = 'note'`); n != 0 {
			t.Fatal("a note was published")
		}
	})
}

func TestReviewSuggestions_SameIdTwoAccounts(t *testing.T) {
	t.Run("SV-RSUG-05 a suggestion id two accounts share: the status change names the item and changes that suggestion only; without the item it is refused [REQ-11][REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		alice, bob := rkAccount(h, "alice@example.org"), rkAccount(h, "bob@example.org")
		id := sendSuggestion(t, h, alice, 1)
		if again := sendSuggestion(t, h, bob, 1, "name", "Bob's register"); again != id {
			t.Fatal("ids differ")
		}
		list := reviewSuggestions(t, h, rv, "")["suggestions"].([]any)
		if len(list) != 2 {
			t.Fatalf("list %s", rkJSON(list))
		}
		bobs := list[1].(map[string]any)
		if bobs["name"] != "Bob's register" || bobs["item"] == nil || bobs["item"] == list[0].(map[string]any)["item"] {
			t.Fatalf("the twins are not told apart: %s", rkJSON(list))
		}
		sum := h.Checksum(map[string][]string{"devices": {"last_seen_day"}})
		if r := h.Do("POST", "/v1/review/suggestions/"+id, rv.Token, map[string]any{"status": "declined"}); r.Status != 400 || r.Str("field") != "item" {
			t.Fatalf("no item: %d %s", r.Status, r.Raw)
		}
		if r := h.Do("POST", "/v1/review/suggestions/"+id, rv.Token, map[string]any{"status": "declined", "item": "999"}); r.Status != 404 {
			t.Fatalf("unknown item: %d %s", r.Status, r.Raw)
		}
		if h.Checksum(map[string][]string{"devices": {"last_seen_day"}}) != sum {
			t.Fatal("a refused change changed something")
		}
		if r := h.Do("POST", "/v1/review/suggestions/"+id, rv.Token, map[string]any{"status": "declined", "item": bobs["item"]}); r.Status != 200 {
			t.Fatalf("with item: %d %s", r.Status, r.Raw)
		}
		if n := h.SQLInt(`SELECT count(*) FROM suggestions s JOIN users u ON u.id = s.user_id WHERE s.status = 'declined' AND u.email = 'bob@example.org'`); n != 1 {
			t.Fatal("bob's suggestion was not the one changed")
		}
		if n := h.SQLInt(`SELECT count(*) FROM suggestions WHERE status = 'new'`); n != 1 {
			t.Fatal("alice's suggestion changed too")
		}

		// The page's form carries the item as well.
		c := reviewSession(t, h, owner)
		res := h.Do("GET", "/review/suggestions", "", nil, cookie(c))
		if !strings.Contains(string(res.Raw), `name="item" value="`+list[0].(map[string]any)["item"].(string)+`"`) {
			t.Fatalf("the form lacks the item: %s", res.Raw)
		}
	})
}

// rkRepLastID is the id of the newest stored report.
func rkRepLastID(t *testing.T, h *testutil.Harness) string {
	t.Helper()
	var id string
	if err := h.DB.R.QueryRow(`SELECT id FROM reports ORDER BY seq DESC LIMIT 1`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}
