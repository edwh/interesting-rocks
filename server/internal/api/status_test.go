package api_test

import (
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/privacy"
	"interestingrocks/internal/status"
	"interestingrocks/internal/testutil"
)

func TestStatusAPI(t *testing.T) {
	t.Run("SV-STAT-01 TestStatus_ByIds: records of the places asked for, absent when none, any device, ids checked [REQ-08]", func(t *testing.T) {
		anyAge(t)
		h := testutil.New(t)
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, rkRep("plaques-1201", "plaques").with("condition", "fair", "needs", []string{"signage", "clean"}), 201)
		rkPost(t, h, a, rkRep("wd-q42", "wikidata").with("outcome", "not_found", "gone", true), 201)
		anon := h.NewDevice()
		res := h.Do("GET", "/v1/status?ids=wd-q42,nothing-here,plaques-1201", anon.Token, nil)
		if res.Status != 200 || res.Header.Get("Cache-Control") != "no-store" {
			t.Fatalf("%d %v", res.Status, res.Header)
		}
		body := res.JSON()
		want := `[{"day":"2026-12-08","id":"wd-q42","notFound":{"last":"2026-12-08","n":1}},` +
			`{"condition":{"n":1,"of":1,"value":"fair"},"day":"2026-12-08","found":{"last":"2026-12-08","n":1},"id":"plaques-1201","needs":{"clean":1,"signage":1}}]`
		if got := rkJSON(body["status"]); got != want {
			t.Fatalf("status %s\nwant   %s", got, want)
		}
		if body["asOf"] != "2" {
			t.Fatalf("asOf %v", body["asOf"])
		}
		if res := h.Do("GET", "/v1/status?ids=a", "", nil); res.Status != 401 {
			t.Fatalf("no bearer: %d", res.Status)
		}
		many := strings.Repeat("p-1,", 100) + "p-2"
		for _, q := range []string{"", "?ids=", "?ids=Bad!", "?ids=" + many, "?ids=a,,b"} {
			if res := h.Do("GET", "/v1/status"+q, anon.Token, nil); res.Status != 400 || res.Str("field") != "ids" {
				t.Errorf("%q: %d %s", q, res.Status, res.Raw)
			}
		}
	})

	t.Run("SV-STAT-02 TestStatus_ChangesPaging and TestStatus_RemovedMarker: oldest change first, pages with more, a place that lost its last report is a removal marker [REQ-08]", func(t *testing.T) {
		anyAge(t)
		h := testutil.New(t, testutil.Unlimited())
		a := rkAccount(h, "alice@example.org")
		var last rep
		for _, p := range []string{"p-1", "p-2", "p-3", "p-4", "p-5"} {
			last = rkRep(p, "rocks")
			rkPost(t, h, a, last, 201)
		}
		h.Do("DELETE", "/v1/reports/"+last.id(), a.Token, nil)
		var ids []string
		since := ""
		pages := 0
		for {
			res := h.Do("GET", "/v1/status/changes?limit=2"+since, a.Token, nil).JSON()
			pages++
			for _, it := range res["items"].([]any) {
				m := it.(map[string]any)
				s := m["id"].(string)
				if m["removed"] == true {
					s += ":removed"
				}
				ids = append(ids, s)
			}
			if res["more"] != true {
				break
			}
			since = "&since=" + res["cursor"].(string)
		}
		if got := strings.Join(ids, ","); got != "p-1,p-2,p-3,p-4,p-5:removed" || pages != 3 {
			t.Fatalf("changes %s in %d pages", got, pages)
		}
		end := h.Do("GET", "/v1/status/changes?since=6", a.Token, nil).JSON()
		if len(end["items"].([]any)) != 0 || end["cursor"] != "6" || end["more"] != false {
			t.Fatalf("at the end %s", rkJSON(end))
		}
		for _, q := range []string{"?limit=0", "?limit=1001", "?since=-1", "?since=x"} {
			if res := h.Do("GET", "/v1/status/changes"+q, a.Token, nil); res.Status != 400 {
				t.Errorf("%s: %d", q, res.Status)
			}
		}
	})

	t.Run("SV-STAT-03 TestStatus_CursorAheadIs409: a cursor above the highest number (an older backup) asks for a full resync [REQ-08]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		res := h.Do("GET", "/v1/status/changes?since=7", d.Token, nil)
		if res.Status != 409 || res.Str("error") != "cursor_mismatch" {
			t.Fatalf("%d %s", res.Status, res.Raw)
		}
	})

	t.Run("SV-STAT-04 TestStatus_NoPersonalData: no email, note, detail, position, report id, author or time of day reaches the public record [REQ-08] [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		a := rkAccount(h, "alice.secret@example.org")
		r := rkRep("plaques-1201", "plaques").with("note", "NOTESECRET", "details", []any{map[string]any{"field": "name", "text": "DETAILSECRET"}},
			"position", map[string]any{"lat": 51.50741, "lon": -0.12771, "method": "gps", "accuracyM": 8}, "access", "limited")
		rkPost(t, h, a, r, 201)
		for _, path := range []string{"/v1/status?ids=plaques-1201", "/v1/status/changes"} {
			raw := string(h.Do("GET", path, a.Token, nil).Raw)
			for _, secret := range []string{"alice", "NOTESECRET", "DETAILSECRET", "51.50741", r.id(), "10:15", "T10", "author", a.ID} {
				if strings.Contains(raw, secret) {
					t.Errorf("%s holds %q: %s", path, secret, raw)
				}
			}
		}
	})

	t.Run("SV-STAT-05 TestStatus_ChangesQueryUsesIndex: the changes query reads place_status_seq and sorts nothing [REQ-08]", func(t *testing.T) {
		h := testutil.New(t)
		rows, err := h.DB.R.Query(`EXPLAIN QUERY PLAN SELECT place_id, removed, body, seq FROM place_status WHERE seq > ? ORDER BY seq LIMIT ?`, 0, 10)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var plan []string
		for rows.Next() {
			var id, parent, notused int
			var detail string
			rows.Scan(&id, &parent, &notused, &detail)
			plan = append(plan, detail)
		}
		p := strings.Join(plan, " | ")
		if !strings.Contains(p, "place_status_seq") || strings.Contains(p, "TEMP B-TREE") {
			t.Fatalf("plan: %s", p)
		}
	})

	t.Run("SV-STAT-06 TestRollup_NoChangeNoNewSeq: a report that changes nothing public takes no new number [REQ-08]", func(t *testing.T) {
		anyAge(t)
		h := testutil.New(t, testutil.Unlimited())
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, rkRep("plaques-1201", "plaques"), 201)
		before := h.SQLInt("SELECT value FROM counters WHERE name = 'status'")
		sum := h.SQLInt("SELECT count(*) FROM place_status WHERE seq = ?", before)
		rkPost(t, h, a, rkRep("plaques-1201", "plaques"), 201)                                                  // the same person finds it again, same day
		rkPost(t, h, a, rkRep("plaques-1201", "plaques").with("presence", map[string]any{"band": "away"}), 201) // away does not count
		rkPost(t, h, a, rkRep("plaques-1201", "plaques").with("outcome", "not_looked", "note", "hello"), 201)
		if after := h.SQLInt("SELECT value FROM counters WHERE name = 'status'"); after != before || sum != 1 {
			t.Fatalf("status counter %d -> %d", before, after)
		}
	})

	t.Run("SV-STAT-12 I-08 TestStatus_NewAccountsDoNotCountForMinAge: two accounts made that minute cannot mark a place may-be-gone within 48 hours (the production default, no test override), and a reviewer's own new account counts at once [REQ-08][REQ-10]", func(t *testing.T) {
		// No anyAge or SetMinAccountAgeForTest here: this test reads the production MinAccountAge, so a default
		// shortened to a second or to 47 hours fails it (review 2, TQ-04).
		h, rv := reviewHarness(t)
		reader := h.NewDevice()
		for _, alias := range []string{"one.person+alias0@example.org", "one.person+alias1@example.org"} {
			d := rkAccount(h, alias)
			rkPost(t, h, d, rkRep("plaques-777", "plaques").with("outcome", "not_found", "gone", true), 201)
		}
		if st := rkStatus(t, h, reader, "plaques-777"); st != nil {
			t.Fatalf("two accounts made that minute changed the public status: %s", rkJSON(st))
		}
		rkPost(t, h, rv, rkRep("plaques-1201", "plaques"), 201) // the owner's account is also brand new
		if st := rkStatus(t, h, reader, "plaques-1201"); st == nil || rkJSON(st["found"]) != `{"last":"2026-12-08","n":1}` {
			t.Fatalf("the reviewer's own report did not count at once: %s", rkJSON(st))
		}
		// The sweeps run as they would in production, and the accounts still do not count at one hour or at 47.
		for _, step := range []struct {
			by  time.Duration
			age string
		}{{time.Hour, "1 hour"}, {46 * time.Hour, "47 hours"}} {
			h.Clock.Advance(step.by)
			if err := h.Server.Hourly(t.Context()); err != nil {
				t.Fatal(err)
			}
			if err := h.Server.Prune(t.Context()); err != nil {
				t.Fatal(err)
			}
			if st := rkStatus(t, h, reader, "plaques-777"); st != nil {
				t.Fatalf("two accounts %s old changed the public status: %s", step.age, rkJSON(st))
			}
		}
		h.Clock.Advance(2 * time.Hour) // 49 hours
		if err := h.Server.Hourly(t.Context()); err != nil {
			t.Fatal(err)
		}
		if st := rkStatus(t, h, reader, "plaques-777"); st == nil || st["mayBeGone"] != true {
			t.Fatalf("after 48 hours the accounts count: %s", rkJSON(st))
		}
	})

	t.Run("SV-STAT-07 TestRollup_MaturitySweepStartsCounting: with a 48-hour minimum a new account counts after the sweep that follows its 48 hours [REQ-08]", func(t *testing.T) {
		restore := status.SetMinAccountAgeForTest(48 * time.Hour)
		defer restore()
		h := testutil.New(t)
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, rkRep("plaques-1201", "plaques"), 201)
		if rkStatus(t, h, a, "plaques-1201") != nil {
			t.Fatal("a young account counted")
		}
		h.Clock.Advance(47 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if rkStatus(t, h, a, "plaques-1201") != nil {
			t.Fatal("counted after 47 hours")
		}
		h.Clock.Advance(2 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		st := rkStatus(t, h, a, "plaques-1201")
		if st == nil || rkJSON(st["found"]) != `{"last":"2026-12-08","n":1}` || st["day"] != "2026-12-10" {
			t.Fatalf("after 49 hours and a sweep: %s", rkJSON(st))
		}
	})

	t.Run("SV-STAT-08 TestRollup_WindowAgeOut through the daily sweep: the condition goes after 365 days, the whole record after 24 months [REQ-08]", func(t *testing.T) {
		h := testutil.New(t)
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, rkRep("plaques-1201", "plaques").with("condition", "poor"), 201)
		h.Clock.Advance(366 * 24 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		st := rkStatus(t, h, a, "plaques-1201")
		if st == nil || st["condition"] != nil || st["found"] == nil {
			t.Fatalf("after a year: %s", rkJSON(st))
		}
		h.Clock.Advance(365 * 24 * time.Hour) // 2028-12-08: exactly 24 months, the find still counts
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if st := rkStatus(t, h, a, "plaques-1201"); st == nil {
			t.Fatal("gone on the last day of the window")
		}
		h.Clock.Advance(24 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if st := rkStatus(t, h, a, "plaques-1201"); st != nil {
			t.Fatalf("after two years: %s", rkJSON(st))
		}
	})

	t.Run("SV-STAT-09 TestRollup_DeleteAccountRecomputes: deleting the account takes its reports off the places [REQ-08] [REQ-14]", func(t *testing.T) {
		anyAge(t)
		h := testutil.New(t)
		a := rkAccount(h, "alice@example.org")
		b := rkAccount(h, "bob@example.org")
		rkPost(t, h, a, rkRep("plaques-1201", "plaques"), 201)
		rkPost(t, h, a, rkRep("wd-q42", "wikidata"), 201)
		rkPost(t, h, b, rkRep("wd-q42", "wikidata"), 201)
		uid := h.SQLInt("SELECT id FROM users WHERE email = 'alice@example.org'")
		res, err := privacy.DeleteAccount(t.Context(), h.DB, h.Secret, uid, h.Clock.Now())
		if err != nil || len(res.RecomputeErrors) != 0 {
			t.Fatal(err, res.RecomputeErrors)
		}
		if st := rkStatus(t, h, b, "plaques-1201"); st != nil {
			t.Fatalf("plaques-1201 still %s", rkJSON(st))
		}
		if st := rkStatus(t, h, b, "wd-q42"); rkJSON(st["found"]) != `{"last":"2026-12-08","n":1}` {
			t.Fatalf("wd-q42 %s", rkJSON(st))
		}
	})

	t.Run("SV-STAT-10 TestRollup_SandboxNeverCounts: the store-reviewer account's reports are stored and never counted [REQ-08]", func(t *testing.T) {
		const review = "store-reviewer-account-01@review.invalid"
		h := testutil.New(t, testutil.WithEnv(map[string]string{"REVIEW_EMAIL": review}))
		d := h.NewDevice()
		if res := h.Do("POST", "/v1/auth/start", d.Token, map[string]string{"email": review}); res.Status != 200 {
			t.Fatalf("start %d", res.Status)
		}
		rkPost(t, h, d, rkRep("plaques-1201", "plaques"), 201)
		if st := rkStatus(t, h, d, "plaques-1201"); st != nil {
			t.Fatalf("sandbox counted: %s", rkJSON(st))
		}
	})

	t.Run("SV-STAT-11 TestPrune_StaleAfter90Days and withdrawn reports go after 30 days [REQ-10]", func(t *testing.T) {
		h := testutil.New(t)
		a := rkAccount(h, "alice@example.org")
		r1 := rkRep("plaques-1201", "plaques").with("note", "one")
		r2 := rkRep("plaques-1202", "plaques").with("note", "two")
		rkPost(t, h, a, r1, 201)
		rkPost(t, h, a, r2, 201)
		h.Do("DELETE", "/v1/reports/"+r2.id(), a.Token, nil)
		h.Clock.Advance(89 * 24 * time.Hour)
		h.Server.Prune(t.Context())
		if n := h.SQLInt("SELECT count(*) FROM report_parts WHERE review = 'stale'"); n != 0 {
			t.Fatalf("%d stale after 89 days", n)
		}
		if n := h.SQLInt("SELECT count(*) FROM reports"); n != 1 {
			t.Fatalf("%d reports after 89 days (the withdrawn one should be gone)", n)
		}
		h.Clock.Advance(2 * 24 * time.Hour)
		h.Server.Prune(t.Context())
		got := h.Do("GET", "/v1/reports/"+r1.id(), a.Token, nil).JSON()
		if rkJSON(got["parts"]) != `[{"part":"note","review":"stale"}]` {
			t.Fatalf("after 91 days %s", rkJSON(got))
		}
	})
}
