package api_test

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"interestingrocks/internal/export"
	"interestingrocks/internal/testutil"
)

// Where the phone was (api.md 8.0.4, decision I-31): a found or not-found report may carry a fix. The author and the
// reviewer see it; the community status, the corrections export and everything else other people can see never do;
// withdrawing the report or deleting the account removes it.

// fixLat and fixLon are distinctive, so that finding their text anywhere means the fix leaked there.
const fixLat, fixLon = "51.51357", "-0.13579"

func withFix(r rep) rep {
	return r.with("fix", map[string]any{"lat": 51.51357, "lon": -0.13579, "accuracyM": 9})
}

// tablesHolding lists the tables (other than those named in skip) any of whose cells holds s as text.
func tablesHolding(t *testing.T, h *testutil.Harness, s string, skip ...string) []string {
	t.Helper()
	rows, err := h.DB.R.Query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for rows.Next() {
		var n string
		rows.Scan(&n)
		names = append(names, n)
	}
	rows.Close()
	var out []string
	for _, n := range names {
		skipped := false
		for _, x := range skip {
			skipped = skipped || x == n
		}
		if skipped {
			continue
		}
		rs, err := h.DB.R.Query(`SELECT * FROM "` + n + `"`)
		if err != nil {
			t.Fatal(err)
		}
		cols, _ := rs.Columns()
		for rs.Next() {
			vals := make([]any, len(cols))
			ptrs := make([]any, len(cols))
			for i := range vals {
				ptrs[i] = &vals[i]
			}
			rs.Scan(ptrs...)
			for _, v := range vals {
				var text string
				switch x := v.(type) {
				case []byte:
					text = string(x)
				case string:
					text = x
				default:
					text = fmt.Sprint(x)
				}
				if strings.Contains(text, s) {
					out = append(out, n)
				}
			}
		}
		rs.Close()
	}
	return out
}

func TestReportFix(t *testing.T) {
	t.Run("SV-FIX-01 a found report's fix is stored and shown to its author, and it is not a part anyone reviews [REQ-08][REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := rkAccount(h, "alice@example.org")
		r := withFix(rkRep("plaques-1201", "plaques")).with("note", "Moss.")
		created := rkPost(t, h, d, r, 201)
		if got := rkJSON(created["report"].(map[string]any)["parts"]); got != `[{"part":"note","review":"pending"}]` {
			t.Fatalf("parts %s", got)
		}
		one := h.Do("GET", "/v1/reports/"+r.id(), d.Token, nil)
		if one.Status != 200 || !strings.Contains(string(one.Raw), `"fix":{"accuracyM":9,"lat":51.51357,"lon":-0.13579}`) {
			t.Fatalf("E13: %d %s", one.Status, one.Raw)
		}
		list := h.Do("GET", "/v1/reports", d.Token, nil)
		if !strings.Contains(string(list.Raw), fixLat) {
			t.Fatalf("E12: %s", list.Raw)
		}
		other := rkAccount(h, "bob@example.org")
		if res := h.Do("GET", "/v1/reports/"+r.id(), other.Token, nil); res.Status != 404 || strings.Contains(string(res.Raw), fixLat) {
			t.Fatalf("someone else: %d %s", res.Status, res.Raw)
		}
		// A did-not-look report with one is refused through the API with the fixture's answer.
		res := h.Do("POST", "/v1/reports", d.Token, map[string]any(withFix(rkRep("plaques-1202", "plaques")).with("outcome", "not_looked", "note", "x")))
		if res.Status != 422 || res.Str("reason") != "part_not_allowed" || res.Str("field") != "fix" {
			t.Fatalf("not_looked with a fix: %d %s", res.Status, res.Raw)
		}
	})

	t.Run("SV-FIX-02 withdrawing removes the fix from the stored report at once; the same report sent again is still a replay [REQ-14][REQ-08]", func(t *testing.T) {
		h := testutil.New(t)
		d := rkAccount(h, "alice@example.org")
		r := withFix(rkRep("plaques-1201", "plaques"))
		rkPost(t, h, d, r, 201)
		var hashBefore []byte
		h.DB.R.QueryRow(`SELECT body_hash FROM reports`).Scan(&hashBefore)
		if res := h.Do("DELETE", "/v1/reports/"+r.id(), d.Token, nil); res.Status != 200 || strings.Contains(string(res.Raw), fixLat) {
			t.Fatalf("withdraw: %d %s", res.Status, res.Raw)
		}
		if got := tablesHolding(t, h, fixLat); len(got) != 0 {
			t.Fatalf("after withdrawal the fix is still in %v", got)
		}
		var body string
		var hashAfter []byte
		h.DB.R.QueryRow(`SELECT body, body_hash FROM reports`).Scan(&body, &hashAfter)
		if string(hashAfter) != string(hashBefore) || !strings.HasPrefix(body, `{"client":`) || !strings.Contains(body, `"day":"2026-12-08","id":`) {
			t.Fatalf("stored %s", body)
		}
		again := rkPost(t, h, d, r, 200)
		if again["report"].(map[string]any)["status"] != "withdrawn" {
			t.Fatalf("replay %s", rkJSON(again))
		}
		if res := h.Do("POST", "/v1/reports", d.Token, map[string]any(r.with("outcome", "not_found"))); res.Status != 409 {
			t.Fatalf("different content: %d", res.Status)
		}
		if res := h.Do("GET", "/v1/reports/"+r.id(), d.Token, nil); strings.Contains(string(res.Raw), fixLat) {
			t.Fatalf("E13 after withdrawal: %s", res.Raw)
		}
	})

	t.Run("SV-FIX-03 the community status never holds a fix: not in E15, not in E16, not in any table but the report's own row [REQ-14][REQ-08]", func(t *testing.T) {
		anyAge(t)
		h := testutil.New(t)
		d := rkAccount(h, "alice@example.org")
		rkPost(t, h, d, withFix(rkRep("plaques-1201", "plaques")).with("condition", "fair"), 201)
		rkPost(t, h, d, withFix(rkRep("plaques-1202", "plaques")).with("outcome", "not_found"), 201)
		anon := h.NewDevice()
		for _, path := range []string{"/v1/status?ids=plaques-1201,plaques-1202", "/v1/status/changes"} {
			res := h.Do("GET", path, anon.Token, nil)
			if res.Status != 200 || !strings.Contains(string(res.Raw), "plaques-1201") {
				t.Fatalf("%s: %d %s", path, res.Status, res.Raw)
			}
			for _, s := range []string{fixLat, fixLon, "fix", "13579"} {
				if strings.Contains(string(res.Raw), s) {
					t.Fatalf("%s holds %q: %s", path, s, res.Raw)
				}
			}
		}
		if got := tablesHolding(t, h, fixLat, "reports"); len(got) != 0 {
			t.Fatalf("the fix is in %v", got)
		}
		if got := tablesHolding(t, h, fixLat); len(got) != 2 {
			t.Fatalf("the scan does not see the stored reports (%v), so it proves nothing", got)
		}
	})

	t.Run("SV-FIX-04 the corrections export never holds a fix, even for an accepted moved pin of the same report [REQ-14][REQ-10]", func(t *testing.T) {
		anyAge(t)
		h, rv := reviewHarness(t, testutil.Unlimited())
		a := rkAccount(h, "alice@example.org")
		r := withFix(rkRep("plaques-1201", "plaques")).with(
			"position", map[string]any{"lat": 51.50741, "lon": -0.12771, "method": "map"},
			"note", "Moss.")
		rkPost(t, h, a, r, 201)
		res := decide(t, h, rv, dec(r.id(), "position", "accept"), dec(r.id(), "note", "publish"))
		for _, x := range res {
			if m := x.(map[string]any); m["review"] != "accepted" {
				t.Fatalf("decision %s", rkJSON(m))
			}
		}
		file := filepath.Join(t.TempDir(), "corrections.json")
		if _, err := export.Run(context.Background(), h.DB, h.Clock.Now(), export.Options{Out: file, Site: testutil.PublicURL}, nil); err != nil {
			t.Fatal(err)
		}
		b, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(b), "51.50741") {
			t.Fatalf("the export does not hold the accepted move, so it proves nothing: %s", b)
		}
		for _, s := range []string{fixLat, fixLon, `"fix"`} {
			if strings.Contains(string(b), s) {
				t.Fatalf("the corrections file holds %q: %s", s, b)
			}
		}
		if got := tablesHolding(t, h, fixLat, "reports"); len(got) != 0 {
			t.Fatalf("the fix is in %v", got)
		}
	})

	t.Run("SV-FIX-05 the person's own download of their data holds the fix [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := rkAccount(h, "alice@example.org")
		rkPost(t, h, d, withFix(rkRep("plaques-1201", "plaques")), 201)
		res := h.Do("GET", "/v1/me/export", d.Token, nil)
		if res.Status != 200 || !strings.Contains(string(res.Raw), `"fix":{"accuracyM":9,"lat":51.51357,"lon":-0.13579}`) {
			t.Fatalf("E19: %d %s", res.Status, res.Raw)
		}
		if !strings.Contains(string(res.Raw), "A report, photo or place includes where it was made") {
			t.Fatalf("the notes do not say the reports hold it: %s", res.Raw)
		}
	})

	t.Run("SV-FIX-06 deleting the account removes its fixes: after the daily prune neither the database file nor its WAL holds them [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		gone := rkAccount(h, "leaving@example.org")
		stays := rkAccount(h, "stays@example.org")
		for i := 0; i < 20; i++ {
			rkPost(t, h, stays, rkRep(fmt.Sprintf("plaques-%d", 3000+i), "plaques").with("fix", map[string]any{"lat": 51.52468, "lon": -0.14682, "accuracyM": 5}), 201)
		}
		rkPost(t, h, gone, withFix(rkRep("plaques-2999", "plaques")), 201)
		h.Do("POST", "/v1/me/deletion", gone.Token, nil)
		code, _ := deletionMail(t, h)
		if res := h.Do("POST", "/v1/me/delete", gone.Token, map[string]string{"code": code}); res.Status != 200 {
			t.Fatalf("delete: %d %s", res.Status, res.Raw)
		}
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		var all strings.Builder
		for _, suffix := range []string{"", "-wal"} {
			b, err := os.ReadFile(h.DB.Path + suffix)
			if err != nil && suffix == "" {
				t.Fatal(err)
			}
			for _, s := range []string{fixLat, fixLon} {
				if n := strings.Count(string(b), s); n > 0 {
					t.Errorf("rocks.db%s holds %q %d time(s)", suffix, s, n)
				}
			}
			all.Write(b)
		}
		if !strings.Contains(all.String(), "51.52468") {
			t.Fatal("the scan does not see the fixes that stay, so it proves nothing")
		}
	})

	t.Run("SV-FIX-07 the review queue gives a report's fix with its distance and bearing from the pin; a report without one has none [REQ-10][REQ-14]", func(t *testing.T) {
		anyAge(t)
		h, rv := reviewHarness(t, testutil.Unlimited())
		a := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1201", "plaques").with("note", "With.", "fix", map[string]any{"lat": 51.50741, "lon": -0.12771, "accuracyM": 8})
		bare := rkRep("plaques-1202", "plaques").with("note", "Without.")
		rkPost(t, h, a, r, 201)
		rkPost(t, h, a, bare, 201)
		q := queueOf(t, h, rv, "")
		seen := 0
		for _, x := range q["items"].([]any) {
			m := x.(map[string]any)
			switch m["reportId"] {
			case r.id():
				seen++
				if got := rkJSON(m["fix"]); got != `{"accuracyM":8,"bearing":328,"distanceM":14,"lat":51.50741,"lon":-0.12771}` {
					t.Fatalf("fix %s", got)
				}
			case bare.id():
				seen++
				if _, ok := m["fix"]; ok {
					t.Fatalf("a fix where there is none: %s", rkJSON(m))
				}
			}
		}
		if seen != 2 {
			t.Fatalf("queue %s", rkJSON(q))
		}
	})

	t.Run("SV-FIX-08 the review page shows a report's fix as distance, direction and accuracy with a map link, and gathers a place's found-it positions against the pin [REQ-10][REQ-14]", func(t *testing.T) {
		anyAge(t)
		h, _ := reviewHarness(t, testutil.Unlimited())
		people := []testutil.Device{rkAccount(h, "a@example.org"), rkAccount(h, "b@example.org"), rkAccount(h, "c@example.org"), rkAccount(h, "d@example.org")}
		// The pin is at 51.5073, -0.1276. Two finds about 14 m north-west (8 m accuracy: they agree), one about 110 m
		// east (10 m: it does not), and one that could not find it (not a found-it position).
		fixes := []map[string]any{
			{"lat": 51.50741, "lon": -0.12771, "accuracyM": 8},
			{"lat": 51.50742, "lon": -0.12770, "accuracyM": 8},
			{"lat": 51.5073, "lon": -0.12601, "accuracyM": 10},
		}
		for i, f := range fixes {
			r := rkRep("plaques-1201", "plaques").with("fix", f)
			if i == 0 {
				r = r.with("note", "Moss.") // a part to review, so the place is on the page
			}
			rkPost(t, h, people[i], r, 201)
		}
		rkPost(t, h, people[3], rkRep("plaques-1201", "plaques").with("outcome", "not_found", "presence", nil, "fix", map[string]any{"lat": 51.5, "lon": -0.2, "accuracyM": 50}), 201)
		c := reviewSession(t, h, owner)
		page, _ := pageCSRF(t, h, c)
		for _, want := range []string{
			"The phone was 14 m north-west of the pin, accurate to 8 m.",
			`href="geo:51.50741,-0.12771"`,
			"Where phones were when people found it",
			"Of the people who found it, 3 sent their position. Allowing for accuracy, 2 of them stood within 30 m of the pin.",
			"Taken together, they centre on a spot 14 m north-west of the pin.",
			"2026-12-08: 110 m east of the pin, accurate to 10 m.",
			`rel="noreferrer"`,
		} {
			if !strings.Contains(page, want) {
				t.Fatalf("the page lacks %q:\n%s", want, page)
			}
		}
		if strings.Contains(page, "geo:51.5,-0.2") {
			t.Fatal("a could-not-find position is listed among the found-it ones")
		}
	})

	t.Run("SV-FIX-09 I-31 a report's position stays on our pages: the review page's map links are geo: links and no position is in any outside address, so no other site receives it [REQ-14][REQ-10]", func(t *testing.T) {
		anyAge(t)
		h, _ := reviewHarness(t, testutil.Unlimited())
		rkPost(t, h, rkAccount(h, "a@example.org"), rkRep("plaques-1201", "plaques").with("note", "Moss.", "fix", map[string]any{"lat": 51.50741, "lon": -0.12771, "accuracyM": 8}), 201)
		page, _ := pageCSRF(t, h, reviewSession(t, h, owner))
		if !strings.Contains(page, "accurate to 8 m") {
			t.Fatalf("the fix is not on the page:\n%s", page)
		}
		if m := regexp.MustCompile(`(src|href|action)="https?://[^"]*`).FindString(page); m != "" {
			t.Fatalf("the page links to another site: %s", m)
		}
		if strings.Contains(strings.ToLower(page), "openstreetmap") {
			t.Fatal("the page names a map site the position would go to")
		}
	})
}
