package api_test

import (
	"net/url"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/export"
	"interestingrocks/internal/review"
	"interestingrocks/internal/testutil"
)

const owner = "owner@example.org"

func reviewHarness(t *testing.T, opts ...testutil.Option) (*testutil.Harness, testutil.Device) {
	h := testutil.New(t, append([]testutil.Option{testutil.WithEnv(map[string]string{"REVIEWER_EMAILS": owner})}, opts...)...)
	return h, rkAccount(h, owner)
}

func queueOf(t *testing.T, h *testutil.Harness, rv testutil.Device, query string) map[string]any {
	t.Helper()
	res := h.Do("GET", "/v1/review/queue"+query, rv.Token, nil)
	if res.Status != 200 {
		t.Fatalf("queue: %d %s", res.Status, res.Raw)
	}
	return res.JSON()
}

func decide(t *testing.T, h *testutil.Harness, rv testutil.Device, ds ...map[string]any) []any {
	t.Helper()
	list := make([]any, len(ds))
	for i, d := range ds {
		list[i] = d
	}
	res := h.Do("POST", "/v1/review/decisions", rv.Token, map[string]any{"decisions": list})
	if res.Status != 200 {
		t.Fatalf("decisions: %d %s", res.Status, res.Raw)
	}
	return res.JSON()["results"].([]any)
}

func dec(id, part, decision string, text ...string) map[string]any {
	m := map[string]any{"reportId": id, "part": part, "decision": decision}
	if len(text) > 0 {
		m["text"] = text[0]
	}
	return m
}

func partsOf(q map[string]any) []string {
	var out []string
	for _, it := range q["items"].([]any) {
		m := it.(map[string]any)
		out = append(out, m["placeId"].(string)+"/"+m["part"].(string))
	}
	return out
}

func TestReviewAPI(t *testing.T) {
	t.Run("SV-REV-01 TestReview_AnonymousIs401, TestReview_PlainUserIs403, TestReview_AllowListedUserIs200, TestReview_DemotedByConfigIs403AtOnce [REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		plain := rkAccount(h, "alice@example.org")
		anon := h.NewDevice()
		calls := [][2]string{{"GET", "/v1/review/queue"}, {"POST", "/v1/review/decisions"}, {"POST", "/v1/review/mute"}, {"POST", "/v1/review/unmute"}}
		for _, c := range calls {
			var body any
			if c[0] == "POST" {
				body = map[string]any{}
			}
			if res := h.Do(c[0], c[1], "", body); res.Status != 401 {
				t.Errorf("%s no bearer: %d", c[1], res.Status)
			}
			if res := h.Do(c[0], c[1], anon.Token, body); res.Status != 403 || res.Str("error") != "not_signed_in" {
				t.Errorf("%s anonymous device: %d %s", c[1], res.Status, res.Raw)
			}
			if res := h.Do(c[0], c[1], plain.Token, body); res.Status != 403 || res.Str("error") != "forbidden" {
				t.Errorf("%s plain user: %d %s", c[1], res.Status, res.Raw)
			}
		}
		if res := h.Do("GET", "/v1/review/queue", rv.Token, nil); res.Status != 200 {
			t.Fatalf("reviewer: %d %s", res.Status, res.Raw)
		}
		h.Server.SetReviewers(nil)
		if res := h.Do("GET", "/v1/review/queue", rv.Token, nil); res.Status != 403 {
			t.Fatalf("demoted: %d", res.Status)
		}
	})

	t.Run("SV-REV-02 TestReview_QueueOrder and TestQueue_OrderCorroboratedFirst: corroborated first, then gone, position, access, detail, note, then oldest [REQ-10]", func(t *testing.T) {
		anyAge(t)
		h, rv := reviewHarness(t, testutil.Unlimited())
		users := map[string]testutil.Device{}
		for _, n := range []string{"a", "b", "c", "d", "e", "f", "g"} {
			users[n] = rkAccount(h, n+"@example.org")
		}
		post := func(who string, r rep) {
			rkPost(t, h, users[who], r, 201)
			h.Clock.Advance(time.Minute)
		}
		post("c", rkRep("x-1", "rocks").with("outcome", "not_looked", "note", "Moss"))
		post("f", rkRep("x-1", "rocks").with("details", []any{map[string]any{"field": "year", "text": "1897"}}))
		post("e", rkRep("x-1", "rocks").with("access", "limited"))
		post("a", rkRep("x-1", "rocks").with("position", map[string]any{"lat": 51.50741, "lon": -0.12771, "method": "map"}))
		post("d", rkRep("x-1", "rocks").with("outcome", "not_found", "gone", true))
		post("b", rkRep("x-1", "rocks").with("position", map[string]any{"lat": 51.50745, "lon": -0.12775, "method": "map"}))
		post("g", rkRep("x-1", "rocks").with("position", map[string]any{"lat": 51.508, "lon": -0.128, "method": "map"})) // 90 m away: agrees with nobody
		q := queueOf(t, h, rv, "")
		got := strings.Join(partsOf(q), ",")
		want := "x-1/position,x-1/position,x-1/gone,x-1/position,x-1/access,x-1/detail:0,x-1/note"
		if got != want {
			t.Fatalf("order %s\nwant  %s", got, want)
		}
		items := q["items"].([]any)
		first := items[0].(map[string]any)
		if first["corroboratedBy"] != float64(1) || first["author"] != review.Handle(h.Secret, 2) {
			t.Fatalf("first %s", rkJSON(first))
		}
		if rkJSON(first["payload"]) != `{"from":[51.5073,-0.1276],"method":"map","movedM":14,"to":[51.50741,-0.12771]}` {
			t.Fatalf("payload %s", rkJSON(first["payload"]))
		}
		if q["pending"] != float64(7) || q["waiting"] != float64(0) || q["next"] != nil {
			t.Fatalf("counts %s", rkJSON(q))
		}
		onlyNotes := queueOf(t, h, rv, "?kind=note")
		if strings.Join(partsOf(onlyNotes), ",") != "x-1/note" {
			t.Fatalf("kind filter %v", partsOf(onlyNotes))
		}
		// Pages follow the cursor each page gives (an opaque string, D-API-09; it was an offset until SL-06).
		page := queueOf(t, h, rv, "?limit=3")
		if len(page["items"].([]any)) != 3 || page["next"] == nil {
			t.Fatalf("page %s", rkJSON(page["next"]))
		}
		page2 := queueOf(t, h, rv, "?limit=3&cursor="+url.QueryEscape(page["next"].(string)))
		if strings.Join(partsOf(page2), ",") != "x-1/position,x-1/access,x-1/detail:0" || page2["next"] == nil {
			t.Fatalf("second page %v", partsOf(page2))
		}
		rest := queueOf(t, h, rv, "?limit=3&cursor="+url.QueryEscape(page2["next"].(string)))
		if strings.Join(partsOf(rest), ",") != "x-1/note" || rest["next"] != nil {
			t.Fatalf("last page %v", partsOf(rest))
		}
		for _, q := range []string{"?kind=photo", "?limit=101", "?cursor=x"} {
			if res := h.Do("GET", "/v1/review/queue"+q, rv.Token, nil); res.Status != 400 {
				t.Errorf("%s: %d", q, res.Status)
			}
		}
	})

	t.Run("SV-REV-03 TestReview_DecisionPerPart: each part's decisions, the corrections rows of the design's table, item errors [REQ-10]", func(t *testing.T) {
		anyAge(t)
		h, rv := reviewHarness(t, testutil.Unlimited())
		a := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques").with(
			"place", map[string]any{"id": "plaques-1201", "layer": "plaques", "name": "Blue plaque", "pos": []float64{51.5073, -0.1276}, "src": "openplaques 1201"},
			"position", map[string]any{"lat": 51.50741, "lon": -0.12771, "method": "gps", "accuracyM": 8},
			"access", "restricted",
			"details", []any{map[string]any{"field": "name", "text": "Ada plaque"}, map[string]any{"field": "position", "text": ""}, map[string]any{"field": "year", "text": "1990"}},
			"note", "Moss on the lower half, says Jo.")
		g := rkRep("wd-q42", "wikidata").with("outcome", "not_found", "gone", true, "note", "Not there.")
		rkPost(t, h, a, r, 201)
		rkPost(t, h, a, g, 201)
		res := decide(t, h, rv,
			dec(r.id(), "position", "accept"),
			dec(r.id(), "access", "accept"),
			dec(r.id(), "detail:0", "accept", "Ada Lovelace plaque"),
			dec(r.id(), "detail:1", "accept"),
			dec(r.id(), "detail:2", "reject"),
			dec(r.id(), "note", "publish", "Moss on the lower half."),
			dec(g.id(), "gone", "accept"),
			dec(g.id(), "note", "keep"),
			dec(r.id(), "position", "accept"),
			dec(r.id(), "note", "accept"),
			dec(r.id(), "access", "accept", "text"),
			dec(r.id(), "detail:9", "accept"),
			dec("01a25518-8500-7c3a-9d4e-000000000000", "note", "publish"),
			dec(r.id(), "nonsense", "accept"),
			dec(g.id(), "position", "accept"),
		)
		var got []string
		for _, x := range res {
			m := x.(map[string]any)
			s, _ := m["review"].(string)
			if e, ok := m["error"].(string); ok {
				s = "!" + e
			}
			got = append(got, m["part"].(string)+"="+s)
		}
		want := "position=accepted,access=accepted,detail:0=accepted,detail:1=accepted,detail:2=rejected,note=accepted,gone=accepted,note=accepted," +
			"position=!not_pending,note=!bad_decision,access=!bad_text,detail:9=!not_found,note=!not_found,nonsense=!not_found,position=!not_found"
		if strings.Join(got, ",") != want {
			t.Fatalf("results %s\nwant    %s", strings.Join(got, ","), want)
		}
		rows, err := h.DB.R.Query(`SELECT place_id, layer, place_name, COALESCE(place_src, ''), kind, payload, day FROM corrections ORDER BY id`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var corr []string
		for rows.Next() {
			var p, l, n, src, k, pl, d string
			rows.Scan(&p, &l, &n, &src, &k, &pl, &d)
			corr = append(corr, strings.Join([]string{p, l, n, src, k, pl, d}, "|"))
		}
		wantCorr := []string{
			`plaques-1201|plaques|Blue plaque|openplaques 1201|move|{"from":[51.5073,-0.1276],"method":"gps","movedM":14,"to":[51.50741,-0.12771]}|2026-12-08`,
			`plaques-1201|plaques|Blue plaque|openplaques 1201|access|{"value":"restricted"}|2026-12-08`,
			`plaques-1201|plaques|Blue plaque|openplaques 1201|set|{"field":"name","text":"Ada Lovelace plaque"}|2026-12-08`,
			`plaques-1201|plaques|Blue plaque|openplaques 1201|note|{"text":"Moss on the lower half."}|2026-12-08`,
			`wd-q42|wikidata|Place wd-q42||gone|{}|2026-12-08`,
		}
		if strings.Join(corr, "\n") != strings.Join(wantCorr, "\n") {
			t.Fatalf("corrections:\n%s\nwant:\n%s", strings.Join(corr, "\n"), strings.Join(wantCorr, "\n"))
		}
		for _, x := range []string{"alice", "user", "email"} {
			if n := h.SQLInt("SELECT count(*) FROM corrections WHERE payload LIKE ? OR place_name LIKE ?", "%"+x+"%", "%"+x+"%"); n != 0 {
				t.Fatalf("a correction holds %q", x)
			}
		}
		if res := h.Do("POST", "/v1/review/decisions", rv.Token, map[string]any{"decisions": make([]any, 51)}); res.Status != 400 {
			t.Fatalf("51 decisions: %d", res.Status)
		}
		if st := rkStatus(t, h, a, "plaques-1201"); rkJSON(st["access"]) != `{"restricted":1}` {
			t.Fatalf("decisions changed the status: %s", rkJSON(st))
		}
	})

	t.Run("SV-REV-04 a decision can be undone before its correction is on the map and after, when the daily update takes it off (decision I-97) [REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		a := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques").with("note", "Moss.")
		rkPost(t, h, a, r, 201)
		decide(t, h, rv, dec(r.id(), "note", "publish"))
		if res := decide(t, h, rv, dec(r.id(), "note", "undo")); rkJSON(res) != `[{"part":"note","reportId":"`+r.id()+`","review":"pending"}]` {
			t.Fatalf("undo %s", rkJSON(res))
		}
		if n := h.SQLInt("SELECT count(*) FROM corrections"); n != 0 {
			t.Fatalf("%d corrections after undo", n)
		}
		if len(queueOf(t, h, rv, "")["items"].([]any)) != 1 {
			t.Fatal("undone part not back in the queue")
		}
		if res := decide(t, h, rv, dec(r.id(), "note", "undo")); res[0].(map[string]any)["error"] != "not_pending" {
			t.Fatalf("undo of a pending part %s", rkJSON(res))
		}
		decide(t, h, rv, dec(r.id(), "note", "publish"))
		h.MustExec("INSERT INTO export_batches(created_at, changes, file) VALUES (1, 1, 'x')")
		h.MustExec("UPDATE corrections SET exported_in = 1")
		if res := decide(t, h, rv, dec(r.id(), "note", "undo")); res[0].(map[string]any)["review"] != "pending" {
			t.Fatalf("undo once live %s", rkJSON(res))
		}
		if n := h.SQLInt("SELECT count(*) FROM corrections"); n != 0 {
			t.Fatal("the correction stays in the list of the next update")
		}
	})

	t.Run("SV-REV-20 the sender's own list says of an accepted part whether its correction is due or live on the map, and nothing for a part that changes nothing there [REQ-10][REQ-08]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		a := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques").with("access", "limited", "note", "Between us.", "details", []any{map[string]any{"field": "other", "text": "It is odd."}, map[string]any{"field": "year", "text": "1990"}})
		rkPost(t, h, a, r, 201)
		parts := func() string {
			return rkJSON(h.Do("GET", "/v1/reports", a.Token, nil).JSON()["reports"].([]any)[0].(map[string]any)["parts"])
		}
		decide(t, h, rv, dec(r.id(), "access", "accept"), dec(r.id(), "note", "keep"), dec(r.id(), "detail:0", "accept"), dec(r.id(), "detail:1", "reject"))
		if got, want := parts(), `[{"map":"due","part":"access","review":"accepted"},{"part":"detail:0","review":"accepted"},{"part":"detail:1","review":"rejected"},{"part":"note","review":"accepted"}]`; got != want {
			t.Fatalf("accepted: %s\nwant %s", got, want)
		}
		if n, err := export.Published(t.Context(), h.DB, h.Clock.Now(), []int64{int64(h.SQLInt("SELECT id FROM corrections"))}); err != nil || n != 1 {
			t.Fatalf("published %d %v", n, err)
		}
		if got := parts(); !strings.Contains(got, `{"map":"live","part":"access","review":"accepted"}`) || strings.Contains(got, "due") {
			t.Fatalf("live: %s", got)
		}
	})

	t.Run("SV-REV-05 TestReview_MuteHidesAuthor and TestRollup_MuteRemovesAndUnmuteRestores: muting hides the author from queue and status at once; unmuting restores; the author sees no difference [REQ-10] [REQ-08]", func(t *testing.T) {
		anyAge(t)
		h, rv := reviewHarness(t)
		m := rkAccount(h, "mallory@example.org")
		r := rkRep("plaques-1201", "plaques").with("note", "Spam spam.")
		rkPost(t, h, m, r, 201)
		item := queueOf(t, h, rv, "")["items"].([]any)[0].(map[string]any)
		before := h.Do("GET", "/v1/reports/"+r.id(), m.Token, nil).Raw
		if res := h.Do("POST", "/v1/review/mute", rv.Token, map[string]any{"author": item["author"]}); res.Status != 200 || string(res.Raw) != "{\"ok\":true}\n" {
			t.Fatalf("mute %d %s", res.Status, res.Raw)
		}
		if q := queueOf(t, h, rv, ""); len(q["items"].([]any)) != 0 || q["pending"] != float64(0) {
			t.Fatalf("muted author still in the queue: %s", rkJSON(q))
		}
		if st := rkStatus(t, h, m, "plaques-1201"); st != nil {
			t.Fatalf("muted author still counts: %s", rkJSON(st))
		}
		if after := h.Do("GET", "/v1/reports/"+r.id(), m.Token, nil).Raw; string(after) != string(before) {
			t.Fatalf("the author sees a difference:\n%s\n%s", before, after)
		}
		if res := decide(t, h, rv, dec(r.id(), "note", "publish")); res[0].(map[string]any)["error"] != "not_pending" {
			t.Fatalf("decision on a muted author %s", rkJSON(res))
		}
		h.Do("POST", "/v1/review/unmute", rv.Token, map[string]any{"author": item["author"]})
		if len(queueOf(t, h, rv, "")["items"].([]any)) != 1 || rkStatus(t, h, m, "plaques-1201") == nil {
			t.Fatal("unmute did not restore")
		}
		if res := h.Do("POST", "/v1/review/mute", rv.Token, map[string]any{"author": "zzzzzz"}); res.Status != 404 {
			t.Fatalf("unknown handle: %d", res.Status)
		}
		if res := h.Do("POST", "/v1/review/mute", rv.Token, map[string]any{}); res.Status != 400 {
			t.Fatalf("no author: %d", res.Status)
		}
	})

	t.Run("SV-REV-06 TestReview_NoEmailsInQueue and TestQueue_NoteFlags [REQ-10] [REQ-14]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		a := rkAccount(h, "alice.private@example.org")
		rkPost(t, h, a, rkRep("plaques-1201", "plaques").with("note", "Call 01632 960000 or see www.example.org",
			"details", []any{map[string]any{"field": "artist", "text": "mail jo@example.org"}}), 201)
		res := h.Do("GET", "/v1/review/queue", rv.Token, nil)
		if strings.Contains(string(res.Raw), "alice") || strings.Contains(string(res.Raw), a.ID) {
			t.Fatalf("queue shows the person: %s", res.Raw)
		}
		var flags []string
		for _, it := range res.JSON()["items"].([]any) {
			m := it.(map[string]any)
			flags = append(flags, m["part"].(string)+":"+rkJSON(m["flags"]))
		}
		if got := strings.Join(flags, " "); got != `detail:0:["email"] note:["url","phone"]` {
			t.Fatalf("flags %s", got)
		}
	})

	t.Run("SV-REV-07 TestReview_StaleAfter90Days: a part pending 90 days becomes stale and leaves the queue [REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, rkRep("plaques-1201", "plaques").with("note", "Moss."), 201)
		h.Clock.Advance(91 * 24 * time.Hour)
		h.Server.Prune(t.Context())
		if q := queueOf(t, h, rv, ""); len(q["items"].([]any)) != 0 || q["pending"] != float64(0) {
			t.Fatalf("stale part in the queue: %s", rkJSON(q))
		}
	})

	t.Run("SV-REV-08 TestQueue_Window300: 300 parts shown, the rest counted as waiting and moving in as parts are decided [REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t, testutil.Unlimited())
		a := rkAccount(h, "alice@example.org")
		details := []any{}
		for _, f := range []string{"name", "kind", "year", "artist", "description"} {
			details = append(details, map[string]any{"field": f, "text": "x " + f})
		}
		var first rep
		for i := 0; i < 51; i++ { // 51 reports of 6 parts: 306
			r := rkRep("p-"+strings.Repeat("a", i+1), "rocks").with("details", details, "note", "n")
			if i == 0 {
				first = r
			}
			rkPost(t, h, a, r, 201)
		}
		q := queueOf(t, h, rv, "?limit=100")
		for i := 0; i < 2; i++ { // the third page of 100 is the end of the window
			if len(q["items"].([]any)) != 100 || q["next"] == nil {
				t.Fatalf("page %d: %d items, next %v", i+1, len(q["items"].([]any)), q["next"])
			}
			q = queueOf(t, h, rv, "?limit=100&cursor="+url.QueryEscape(q["next"].(string)))
		}
		if q["pending"] != float64(306) || q["waiting"] != float64(6) || len(q["items"].([]any)) != 100 || q["next"] != nil {
			t.Fatalf("window: pending %v waiting %v items %d next %v", q["pending"], q["waiting"], len(q["items"].([]any)), q["next"])
		}
		decide(t, h, rv, dec(first.id(), "note", "keep"))
		if q := queueOf(t, h, rv, "?limit=1"); q["waiting"] != float64(5) {
			t.Fatalf("after a decision waiting %v", q["waiting"])
		}
	})

	t.Run("SV-REV-09 TestQueue_SandboxAndMutedExcluded and a withdrawn report's parts leave the queue [REQ-10]", func(t *testing.T) {
		const store = "store-reviewer-account-01@review.invalid"
		h, rv := reviewHarness(t, testutil.WithEnv(map[string]string{"REVIEW_EMAIL": store, "REVIEWER_EMAILS": owner}))
		s := h.NewDevice()
		h.Do("POST", "/v1/auth/start", s.Token, map[string]string{"email": store})
		rkPost(t, h, s, rkRep("plaques-1201", "plaques").with("note", "sandbox"), 201)
		w := rkAccount(h, "walt@example.org")
		wr := rkRep("plaques-1202", "plaques").with("note", "withdrawn")
		rkPost(t, h, w, wr, 201)
		h.Do("DELETE", "/v1/reports/"+wr.id(), w.Token, nil)
		if q := queueOf(t, h, rv, ""); len(q["items"].([]any)) != 0 {
			t.Fatalf("queue %s", rkJSON(q))
		}
		if res := decide(t, h, rv, dec(wr.id(), "note", "publish")); res[0].(map[string]any)["error"] != "not_pending" {
			t.Fatalf("withdrawn part decided: %s", rkJSON(res))
		}
	})

	t.Run("SV-REV-11 an accepted part of another person corroborates; the same person never corroborates themselves [REQ-10]", func(t *testing.T) {
		anyAge(t)
		h, rv := reviewHarness(t, testutil.Unlimited())
		a := rkAccount(h, "alice@example.org")
		b := rkAccount(h, "bob@example.org")
		ra := rkRep("x-1", "rocks").with("access", "limited")
		rkPost(t, h, a, ra, 201)
		decide(t, h, rv, dec(ra.id(), "access", "accept"))
		rkPost(t, h, a, rkRep("x-1", "rocks").with("access", "limited"), 201)
		rkPost(t, h, b, rkRep("x-1", "rocks").with("access", "limited"), 201)
		rkPost(t, h, b, rkRep("x-2", "rocks").with("access", "limited"), 201)
		var got []string
		for _, it := range queueOf(t, h, rv, "")["items"].([]any) {
			m := it.(map[string]any)
			got = append(got, m["placeId"].(string)+":"+rkJSON(m["corroboratedBy"]))
		}
		if strings.Join(got, ",") != "x-1:1,x-1:1,x-2:0" {
			t.Fatalf("corroboration %v", got)
		}
	})

	t.Run("SV-REV-10 TestReports_WithdrawLeavesAcceptedCorrection: an accepted part stays accepted and its correction stays after withdrawal [REQ-10] [REQ-14]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		a := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques").with("position", map[string]any{"lat": 51.50741, "lon": -0.12771, "method": "map"}, "note", "x")
		rkPost(t, h, a, r, 201)
		decide(t, h, rv, dec(r.id(), "position", "accept"))
		got := h.Do("DELETE", "/v1/reports/"+r.id(), a.Token, nil).JSON()
		if rkJSON(got["parts"]) != `[{"map":"due","part":"position","review":"accepted"},{"part":"note","review":"pending"}]` {
			t.Fatalf("parts after withdrawal %s", rkJSON(got["parts"]))
		}
		if n := h.SQLInt("SELECT count(*) FROM corrections WHERE kind = 'move'"); n != 1 {
			t.Fatalf("%d move corrections", n)
		}
		if q := queueOf(t, h, rv, ""); len(q["items"].([]any)) != 0 {
			t.Fatalf("pending part of a withdrawn report still queued: %s", rkJSON(q))
		}
	})
}
