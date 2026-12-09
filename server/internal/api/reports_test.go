package api_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

func TestReports(t *testing.T) {
	t.Run("SV-REP-10 TestReports_CreateIs201ThenReplayIs200: the first call stores, an identical repeat answers the stored result [REQ-08]", func(t *testing.T) {
		h := testutil.New(t)
		d := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques").with("note", "Moss on the lower half.", "position", map[string]any{"lat": 51.50741, "lon": -0.12771, "method": "gps", "accuracyM": 8})
		first := rkPost(t, h, d, r, 201)
		rp := first["report"].(map[string]any)
		if rp["id"] != r.id() || rp["placeId"] != "plaques-1201" || rp["status"] != "active" || rp["createdDay"] != "2026-12-08" || rp["outcome"] != "found" {
			t.Fatalf("answer %s", rkJSON(first))
		}
		if got := rkJSON(rp["parts"]); got != `[{"part":"position","review":"pending"},{"part":"note","review":"pending"}]` {
			t.Fatalf("parts %s", got)
		}
		second := rkPost(t, h, d, r, 200)
		if rkJSON(second) != rkJSON(first) {
			t.Fatalf("replay %s, first %s", rkJSON(second), rkJSON(first))
		}
		if n := h.SQLInt("SELECT count(*) FROM reports"); n != 1 {
			t.Fatalf("%d rows", n)
		}
		// The same content in another spelling (unknown fields, padding) is the same report.
		rkPost(t, h, d, r.with("extra", true, "note", "  Moss on the lower half. "), 200)
	})

	t.Run("SV-REP-11 TestReports_ReplayAfterWithdrawStaysWithdrawn [REQ-08]", func(t *testing.T) {
		h := testutil.New(t)
		d := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques")
		rkPost(t, h, d, r, 201)
		if res := h.Do("DELETE", "/v1/reports/"+r.id(), d.Token, nil); res.Status != 200 || res.JSON()["status"] != "withdrawn" {
			t.Fatalf("withdraw: %d %s", res.Status, res.Raw)
		}
		again := rkPost(t, h, d, r, 200)
		if again["report"].(map[string]any)["status"] != "withdrawn" {
			t.Fatalf("replay %s", rkJSON(again))
		}
	})

	t.Run("SV-REP-12 TestReports_SameIdDifferentContentIs409 [REQ-08]", func(t *testing.T) {
		h := testutil.New(t)
		d := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques")
		rkPost(t, h, d, r, 201)
		res := h.Do("POST", "/v1/reports", d.Token, map[string]any(r.with("outcome", "not_found")))
		if res.Status != 409 || res.Str("error") != "id_conflict" {
			t.Fatalf("%d %s", res.Status, res.Raw)
		}
		// Another account may use the same id: ids are per account.
		e := rkAccount(h, "bob@example.org")
		rkPost(t, h, e, r.with("outcome", "not_found"), 201)
	})

	t.Run("SV-REP-13 TestReports_UnknownPlaceIdAccepted: the server does not hold the places and accepts any well-formed id [REQ-08]", func(t *testing.T) {
		h := testutil.New(t)
		d := rkAccount(h, "alice@example.org")
		rkPost(t, h, d, rkRep("no-such-place-anywhere-9", "nolayer"), 201)
	})

	t.Run("SV-REP-14 TestReports_ValidationFixtures and TestReports_PartMatrix: every invalid fixture is refused through the API with its status, code, field and reason [REQ-08]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		d := rkAccount(h, "alice@example.org")
		h.Clock.Advance(105 * time.Minute) // the fixtures are judged at 12:00Z, the harness starts at 10:15Z
		dir := filepath.Join(fixtures.Root(t), "reports", "invalid")
		entries, _ := os.ReadDir(dir)
		n := 0
		for _, e := range entries {
			var c struct {
				Report json.RawMessage `json:"report"`
				Expect struct {
					Status int    `json:"status"`
					Error  string `json:"error"`
					Field  string `json:"field"`
					Reason string `json:"reason"`
				} `json:"expect"`
			}
			fixtures.JSON(t, "reports/invalid/"+e.Name(), &c)
			res := h.Do("POST", "/v1/reports", d.Token, []byte(c.Report))
			body := res.JSON()
			field, _ := body["field"].(string)
			if res.Status != c.Expect.Status || body["error"] != c.Expect.Error || field != c.Expect.Field || body["reason"] != c.Expect.Reason {
				t.Errorf("%s: %d %s, want %+v", e.Name(), res.Status, res.Raw, c.Expect)
			}
			n++
		}
		if n < 26 {
			t.Fatalf("only %d fixtures", n)
		}
		if c := h.SQLInt("SELECT count(*) FROM reports"); c != 0 {
			t.Fatalf("%d refused reports were stored", c)
		}
		// Every valid fixture is accepted through the API.
		vdir := filepath.Join(fixtures.Root(t), "reports", "valid")
		ventries, _ := os.ReadDir(vdir)
		for i, e := range ventries {
			if strings.HasSuffix(e.Name(), ".canonical.json") {
				continue
			}
			// Most fixtures are of one place on one day: one account each keeps under the five-a-day limit.
			v := rkAccount(h, "valid"+strings.Repeat("x", i)+"@example.org")
			res := h.Do("POST", "/v1/reports", v.Token, fixtures.Read(t, "reports/valid/"+e.Name()))
			if res.Status != 201 {
				t.Errorf("%s: %d %s", e.Name(), res.Status, res.Raw)
			}
		}
	})

	t.Run("SV-REP-15 TestReports_NeedsSignIn: no bearer is 401, an anonymous device is 403 not_signed_in [REQ-08] [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		r := rkRep("plaques-1201", "plaques")
		if res := h.Do("POST", "/v1/reports", "", map[string]any(r)); res.Status != 401 {
			t.Fatalf("no bearer: %d", res.Status)
		}
		d := h.NewDevice()
		for _, call := range [][2]string{{"POST", "/v1/reports"}, {"GET", "/v1/reports"}, {"GET", "/v1/reports/" + r.id()}, {"DELETE", "/v1/reports/" + r.id()}} {
			var body any
			if call[0] == "POST" {
				body = map[string]any(r)
			}
			res := h.Do(call[0], call[1], d.Token, body)
			if res.Status != 403 || res.Str("error") != "not_signed_in" {
				t.Errorf("%s %s: %d %s", call[0], call[1], res.Status, res.Raw)
			}
		}
	})

	t.Run("SV-REP-16 TestReports_RateLimited: 30 quick reports pass, the next is 429 with Retry-After [REQ-08]", func(t *testing.T) {
		h := testutil.New(t)
		d := rkAccount(h, "alice@example.org")
		for i := 0; i < 30; i++ {
			res := h.Do("POST", "/v1/reports", d.Token, map[string]any(rkRep("rocks-"+string(rune('a'+i%26))+"x"+string(rune('a'+i/26)), "rocks")))
			if res.Status != 201 {
				t.Fatalf("report %d: %d %s", i, res.Status, res.Raw)
			}
			h.Clock.Advance(100 * time.Millisecond)
		}
		res := h.Do("POST", "/v1/reports", d.Token, map[string]any(rkRep("rocks-last", "rocks")))
		if res.Status != 429 || res.Header.Get("Retry-After") == "" {
			t.Fatalf("31st: %d %s", res.Status, res.Raw)
		}
	})

	t.Run("SV-REP-17 TestReports_FiveAPlacePerDay: a sixth report of one place on one day is 409, another day or place is fine [REQ-08]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		d := rkAccount(h, "alice@example.org")
		var fifth rep
		for i := 0; i < 5; i++ {
			fifth = rkRep("plaques-1201", "plaques")
			rkPost(t, h, d, fifth, 201)
		}
		res := h.Do("POST", "/v1/reports", d.Token, map[string]any(rkRep("plaques-1201", "plaques")))
		if res.Status != 409 || res.Str("error") != "too_many_for_place" {
			t.Fatalf("%d %s", res.Status, res.Raw)
		}
		rkPost(t, h, d, fifth, 200) // a replay of the fifth is still answered
		rkPost(t, h, d, rkRep("plaques-1201", "plaques").with("day", "2026-12-07"), 201)
		rkPost(t, h, d, rkRep("plaques-1202", "plaques"), 201)
	})

	t.Run("SV-REP-18 TestReports_NoDuplicateCountAfterRetry: a retried report counts once in the status [REQ-08]", func(t *testing.T) {
		anyAge(t)
		h := testutil.New(t)
		d := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques")
		rkPost(t, h, d, r, 201)
		rkPost(t, h, d, r, 200)
		rkPost(t, h, d, r, 200)
		st := rkStatus(t, h, d, "plaques-1201")
		if rkJSON(st["found"]) != `{"last":"2026-12-08","n":1}` {
			t.Fatalf("status %s", rkJSON(st))
		}
		if n := h.SQLInt("SELECT value FROM counters WHERE name = 'status'"); n != 1 {
			t.Fatalf("status counter %d after one report and two replays", n)
		}
	})

	t.Run("SV-REP-19 TestReports_WithdrawRemovesFromStatus: withdrawing stops it counting at once and leaves a removal marker [REQ-08] [REQ-14]", func(t *testing.T) {
		anyAge(t)
		h := testutil.New(t)
		d := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques")
		rkPost(t, h, d, r, 201)
		if rkStatus(t, h, d, "plaques-1201") == nil {
			t.Fatal("no status after the report")
		}
		h.Do("DELETE", "/v1/reports/"+r.id(), d.Token, nil)
		if st := rkStatus(t, h, d, "plaques-1201"); st != nil {
			t.Fatalf("still %s", rkJSON(st))
		}
		ch := h.Do("GET", "/v1/status/changes", d.Token, nil).JSON()
		if got := rkJSON(ch["items"]); got != `[{"id":"plaques-1201","removed":true}]` {
			t.Fatalf("changes %s", got)
		}
	})

	t.Run("SV-REP-20 TestReports_WithdrawOthersIs404 and TestReports_WithdrawTwice [REQ-08] [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		a := rkAccount(h, "alice@example.org")
		b := rkAccount(h, "bob@example.org")
		r := rkRep("plaques-1201", "plaques")
		rkPost(t, h, a, r, 201)
		for _, m := range []string{"DELETE", "GET"} {
			if res := h.Do(m, "/v1/reports/"+r.id(), b.Token, nil); res.Status != 404 || res.Str("error") != "not_found" {
				t.Fatalf("%s someone else's: %d %s", m, res.Status, res.Raw)
			}
		}
		if res := h.Do("DELETE", "/v1/reports/01a25518-8500-7c3a-9d4e-ffffffffffff", a.Token, nil); res.Status != 404 {
			t.Fatalf("unknown: %d", res.Status)
		}
		one := h.Do("DELETE", "/v1/reports/"+r.id(), a.Token, nil)
		sum := h.Checksum(nil)
		two := h.Do("DELETE", "/v1/reports/"+r.id(), a.Token, nil)
		if one.Status != 200 || two.Status != 200 || string(one.Raw) != string(two.Raw) || two.JSON()["status"] != "withdrawn" {
			t.Fatalf("twice: %d %s / %d %s", one.Status, one.Raw, two.Status, two.Raw)
		}
		if h.Checksum(nil) != sum {
			t.Fatal("a second withdrawal changed something")
		}
	})

	t.Run("SV-REP-21 the list is the caller's own reports, newest first, in pages, filtered by place, withdrawn ones for 30 days [REQ-08]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		a := rkAccount(h, "alice@example.org")
		b := rkAccount(h, "bob@example.org")
		var ids []string
		for i := 0; i < 5; i++ {
			place := "plaques-1201"
			if i%2 == 1 {
				place = "wd-q42"
			}
			r := rkRep(place, "plaques")
			rkPost(t, h, a, r, 201)
			ids = append(ids, r.id())
			h.Clock.Advance(time.Second)
		}
		rkPost(t, h, b, rkRep("plaques-1201", "plaques"), 201)
		var got []string
		cursor := ""
		for page := 0; page < 5; page++ {
			res := h.Do("GET", "/v1/reports?limit=2"+cursor, a.Token, nil).JSON()
			for _, it := range res["reports"].([]any) {
				m := it.(map[string]any)
				got = append(got, m["id"].(string))
				if m["report"].(map[string]any)["v"] != float64(1) {
					t.Fatalf("item without its report: %s", rkJSON(m))
				}
			}
			if res["next"] == nil {
				break
			}
			cursor = "&cursor=" + res["next"].(string)
		}
		want := append([]string(nil), ids...)
		sort.Sort(sort.Reverse(sort.StringSlice(want)))
		if strings.Join(got, ",") != strings.Join(want, ",") {
			t.Fatalf("list %v, want %v", got, want)
		}
		byPlace := h.Do("GET", "/v1/reports?place=wd-q42", a.Token, nil).JSON()["reports"].([]any)
		if len(byPlace) != 2 {
			t.Fatalf("place filter gave %d", len(byPlace))
		}
		h.Do("DELETE", "/v1/reports/"+ids[0], a.Token, nil)
		if n := len(h.Do("GET", "/v1/reports", a.Token, nil).JSON()["reports"].([]any)); n != 5 {
			t.Fatalf("withdrawn not listed: %d", n)
		}
		h.Clock.Advance(31 * 24 * time.Hour)
		if n := len(h.Do("GET", "/v1/reports", a.Token, nil).JSON()["reports"].([]any)); n != 4 {
			t.Fatalf("withdrawn still listed after 30 days: %d", n)
		}
		if res := h.Do("GET", "/v1/reports?limit=0", a.Token, nil); res.Status != 400 || res.Str("field") != "limit" {
			t.Fatalf("limit 0: %d %s", res.Status, res.Raw)
		}
		if res := h.Do("GET", "/v1/reports?place=Bad!", a.Token, nil); res.Status != 400 {
			t.Fatalf("bad place: %d", res.Status)
		}
		one := h.Do("GET", "/v1/reports/"+ids[1], a.Token, nil).JSON()
		if one["id"] != ids[1] || one["status"] != "active" {
			t.Fatalf("get %s", rkJSON(one))
		}
	})

	t.Run("SV-REP-22 TestReports_FlagsForUrlEmailPhone: the stored flags mark a web address, an email address and a phone number [REQ-10]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		d := rkAccount(h, "alice@example.org")
		cases := []struct {
			note string
			want int64
		}{{"Moss on the lower half.", 0}, {"see www.example.org", 1}, {"write to a@example.org", 2}, {"ring 01632 960000", 4},
			{"see https://x.example and a@example.org, 01632 960000", 7}}
		for _, c := range cases {
			r := rkRep("rocks-1", "rocks").with("note", c.note)
			rkPost(t, h, d, r, 201)
			if got := h.SQLInt("SELECT flags FROM reports WHERE id = ?", r.id()); got != c.want {
				t.Errorf("%q: flags %d, want %d", c.note, got, c.want)
			}
		}
	})

	t.Run("SV-REP-23 TestReports_MutedStoredButNotCounted: a muted account's report is answered exactly the same and stored, and does not count [REQ-08] [REQ-10]", func(t *testing.T) {
		h := testutil.New(t)
		a := rkAccount(h, "alice@example.org")
		m := rkAccount(h, "mallory@example.org")
		h.MustExec("UPDATE users SET muted_at = 1 WHERE email = 'mallory@example.org'")
		r1, r2 := rkRep("plaques-1201", "plaques"), rkRep("plaques-1202", "plaques")
		ra := rkPost(t, h, a, r1.with("note", "hello"), 201)["report"].(map[string]any)
		rm := rkPost(t, h, m, r2.with("note", "hello"), 201)["report"].(map[string]any)
		delete(ra, "id")
		delete(ra, "placeId")
		delete(rm, "id")
		delete(rm, "placeId")
		if rkJSON(ra) != rkJSON(rm) {
			t.Fatalf("answers differ: %s / %s", rkJSON(ra), rkJSON(rm))
		}
		if rkStatus(t, h, a, "plaques-1202") != nil {
			t.Fatal("a muted account's report counted")
		}
		if h.SQLInt("SELECT count(*) FROM reports r JOIN users u ON u.id = r.user_id WHERE u.email = 'mallory@example.org'") != 1 {
			t.Fatal("not stored")
		}
	})

	t.Run("SV-REP-24 TestReports_DailyLimit: the 151st report in 24 hours is 429 rate_limited with Retry-After until the oldest leaves the window (api.md limits) [REQ-08]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited()) // the in-memory limiters off: this is the stored daily count
		d := rkAccount(h, "alice@example.org")
		rkPost(t, h, d, rkRep("rocks-first", "rocks"), 201) // the oldest in the window
		h.Clock.Advance(20 * time.Hour)
		seedReports(t, h, "alice@example.org", 148, "active", h.Clock.Now().Add(-time.Hour).Unix())
		rkPost(t, h, d, rkRep("rocks-150th", "rocks"), 201)
		res := h.Do("POST", "/v1/reports", d.Token, map[string]any(rkRep("rocks-151st", "rocks")))
		if res.Status != 429 || res.Str("error") != "rate_limited" || res.Header.Get("Retry-After") != "14400" {
			t.Fatalf("151st: %d Retry-After %q %s", res.Status, res.Header.Get("Retry-After"), res.Raw)
		}
		h.Clock.Advance(4*time.Hour - time.Second)
		if res := h.Do("POST", "/v1/reports", d.Token, map[string]any(rkRep("rocks-early", "rocks"))); res.Status != 429 || res.Header.Get("Retry-After") != "1" {
			t.Fatalf("a second early: %d Retry-After %q", res.Status, res.Header.Get("Retry-After"))
		}
		h.Clock.Advance(time.Second) // the first report is now 24 hours old and out of the window
		rkPost(t, h, d, rkRep("rocks-later", "rocks"), 201)
	})

	t.Run("SV-REP-25 TestReports_ActiveLimit: with 2,000 active reports the next is 409 report_limit, a withdrawn one does not count and withdrawing one lets the next in (api.md limits) [REQ-08]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		d := rkAccount(h, "alice@example.org")
		mine := rkRep("rocks-mine", "rocks")
		rkPost(t, h, d, mine, 201)
		old := h.Clock.Now().Add(-72 * time.Hour).Unix() // outside the daily window
		seedReports(t, h, "alice@example.org", 1998, "active", old)
		seedReports(t, h, "alice@example.org", 5, "withdrawn", old)
		rkPost(t, h, d, rkRep("rocks-2000th", "rocks"), 201)
		res := h.Do("POST", "/v1/reports", d.Token, map[string]any(rkRep("rocks-2001st", "rocks")))
		if res.Status != 409 || res.Str("error") != "report_limit" {
			t.Fatalf("2001st: %d %s", res.Status, res.Raw)
		}
		if res := h.Do("DELETE", "/v1/reports/"+mine.id(), d.Token, nil); res.Status != 200 {
			t.Fatalf("withdraw: %d %s", res.Status, res.Raw)
		}
		rkPost(t, h, d, rkRep("rocks-after", "rocks"), 201)
	})
}

// seedReports puts n reports of distinct places straight into the database for an account, so the limit tests
// need not post thousands.
func seedReports(t *testing.T, h *testutil.Harness, email string, n int, status string, createdAt int64) {
	t.Helper()
	uid := h.SQLInt("SELECT id FROM users WHERE email = ?", email)
	var withdrawn any
	if status == "withdrawn" {
		withdrawn = createdAt
	}
	h.MustExec(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ?)
		INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, body, body_hash, status, created_at, withdrawn_at)
		SELECT printf('seed-%s-%05d', ?, i), ?, printf('rocks-seed-%s-%05d', ?, i), 'rocks', '2026-12-08', 'found', 'at', '{}', X'00', ?, ?, ? FROM k`,
		n, status, uid, status, status, createdAt, withdrawn)
}
