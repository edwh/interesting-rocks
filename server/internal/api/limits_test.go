package api_test

import (
	"fmt"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/status"
	"interestingrocks/internal/testutil"
)

// A few people must not be able to stop the service for everyone, or watch where others are (decision I-81).
func TestLimits_OthersKeepWorking(t *testing.T) {
	t.Run("SV-LIMIT-01 a stranger who keeps asking for somebody's address uses up their own allowance: its owner still gets a link, and links sent before still work [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		owner := h.NewDevice()
		_, link := h.StartSignIn(owner, alice)
		bad := h.NewDeviceFrom("198.51.100.7:1")
		sent, refused := 0, 0
		for i := 0; i < 30; i++ {
			h.Clock.Advance(20 * time.Second)
			if r := start(h, bad, alice, testutil.Remote("198.51.100.7:1")); r.Status == 200 {
				sent++
			} else {
				refused++
			}
		}
		if sent > 8 || refused == 0 {
			t.Fatalf("the stranger got %d links sent", sent)
		}
		if r := approve(h, link, ""); r.Status != 200 {
			t.Fatalf("the owner's link was withdrawn: %d %s", r.Status, r.Raw)
		}
		if r := start(h, h.NewDevice(), alice); r.Status != 200 {
			t.Fatalf("the owner is shut out: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-LIMIT-02 an address gets at most 20 links an hour whoever asks, with or without a +tag, and the refusal tells nothing of when others asked [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		sent := 0
		var last *testutil.Response
		for i := 0; i < 30; i++ {
			from := fmt.Sprintf("198.51.%d.7:1", i)
			last = start(h, h.NewDeviceFrom(from), fmt.Sprintf("carol+%d@example.org", i), testutil.Remote(from))
			if last.Status == 200 {
				sent++
			}
		}
		if sent != 20 || last.Status != 429 || last.Header.Get("Retry-After") != "1800" {
			t.Fatalf("%d sent; the last %d, Retry-After %q", sent, last.Status, last.Header.Get("Retry-After"))
		}
	})

	t.Run("SV-LIMIT-03 with STATUS_PUBLISH nightly a report, a withdrawal and a deletion change the public status only in the nightly run [REQ-08][REQ-14]", func(t *testing.T) {
		anyAge(t)
		h := testutil.New(t, testutil.WithEnv(map[string]string{"STATUS_PUBLISH": "nightly"}))
		t.Cleanup(func() { status.SetAtOnce(true) })
		d := rkAccount(h, alice)
		r := rkRep("plaques-1201", "plaques")
		rkPost(t, h, d, r, 201)
		changes := func() string { return rkJSON(h.Do("GET", "/v1/status/changes", d.Token, nil).JSON()["items"]) }
		night := func() {
			t.Helper()
			if err := h.Server.Prune(t.Context()); err != nil {
				t.Fatal(err)
			}
		}
		h.Server.Hourly(t.Context())
		if got := changes(); got != "[]" {
			t.Fatalf("shown at once: %s", got)
		}
		night()
		if got := changes(); !strings.Contains(got, `"found"`) {
			t.Fatalf("not shown after the night: %s", got)
		}
		h.Do("DELETE", "/v1/reports/"+r.id(), d.Token, nil)
		if got := changes(); strings.Contains(got, "removed") {
			t.Fatalf("a withdrawal shown at once: %s", got)
		}
		night()
		if got := changes(); !strings.Contains(got, "removed") || h.SQLInt("SELECT count(*) FROM status_due") != 0 {
			t.Fatalf("after the second night: %s", got)
		}
	})

	t.Run("SV-LIMIT-04 with less than MIN_FREE_MB left nothing more is stored, and signing in, reading and withdrawing go on [REQ-15]", func(t *testing.T) {
		h := testutil.New(t)
		d := rkAccount(h, alice)
		r := rkRep("plaques-1201", "plaques")
		rkPost(t, h, d, r, 201)
		full := testutil.New(t, testutil.WithEnv(map[string]string{"MIN_FREE_MB": "1000000000"}))
		f := rkAccount(full, alice) // signing in works
		for _, req := range []struct {
			path string
			body any
		}{{"/v1/reports", map[string]any(r)}, {"/v1/sync", map[string]any{"cursor": nil, "items": []any{}}}} {
			res := full.Do("POST", req.path, f.Token, req.body)
			if res.Status != 503 || res.Str("error") != "busy" || res.Header.Get("Retry-After") == "" {
				t.Errorf("%s: %d %s", req.path, res.Status, res.Raw)
			}
		}
		for _, p := range []string{"/v1/reports", "/v1/me", "/v1/me/export"} {
			if res := full.Do("GET", p, f.Token, nil); res.Status != 200 {
				t.Errorf("%s: %d %s", p, res.Status, res.Raw)
			}
		}
	})

	t.Run("SV-LIMIT-05 the download of a person's data comes whole, with its length, and leaves no file behind [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := rkAccount(h, alice)
		res := h.Do("GET", "/v1/me/export", d.Token, nil)
		if res.Status != 200 || res.Header.Get("Content-Length") != fmt.Sprint(len(res.Raw)) || res.JSON()["reports"] == nil {
			t.Fatalf("%d %v %s", res.Status, res.Header, res.Raw)
		}
		if left, _ := filepath.Glob(filepath.Join(h.Server.Cfg.StateDir, ".export-*")); len(left) != 0 {
			t.Fatalf("left behind: %v", left)
		}
	})

	t.Run("SV-LIMIT-06 an account keeps at most 60 reports of one place, whatever days they claim [REQ-08]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		d := rkAccount(h, alice)
		uid := h.SQLInt("SELECT id FROM users")
		h.MustExec(`INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, body, body_hash, created_at)
			WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60)
			SELECT printf('0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d%04d', i), ?, 'plaques-1201', 'plaques', '2026-01-01', 'found', 'at', '{}', x'00', 1 FROM n`, uid)
		if res := h.Do("POST", "/v1/reports", d.Token, map[string]any(rkRep("plaques-1201", "plaques"))); res.Status != 409 || res.Str("error") != "too_many_for_place" {
			t.Fatalf("%d %s", res.Status, res.Raw)
		}
		rkPost(t, h, d, rkRep("plaques-1202", "plaques"), 201)
	})

	t.Run("SV-LIMIT-07 a pushed row of nested or odd values is refused as a row, and the good one beside it is kept [REQ-05]", func(t *testing.T) {
		h := testutil.New(t)
		d := rkAccount(h, alice)
		at := h.Clock.Now().UnixMilli() - 60000
		good := map[string]any{"kind": "visited", "placeId": "plaques-1201", "present": true, "layer": "plaques", "day": "2026-12-07", "name": "A plaque", "at": at, "pos": []float64{51.5073, -0.1276}, "more": map[string]any{"x": 1}}
		odd := map[string]any{"kind": map[string]any{"a": []any{1, 2}}, "placeId": []any{"x"}, "present": true}
		res := h.Do("POST", "/v1/sync", d.Token, map[string]any{"cursor": nil, "items": []any{odd, 7, good}})
		if res.Status != 200 || h.SQLInt("SELECT count(*) FROM sync_items") != 1 {
			t.Fatalf("%d %s", res.Status, res.Raw)
		}
	})

	t.Run("SV-LIMIT-08 the storage alert goes to the reviewers, or to ALERT_EMAILS when set, and the mail ceiling has no say in it [REQ-15]", func(t *testing.T) {
		for _, env := range []map[string]string{{"REVIEWER_EMAILS": "owner@example.org"}, {"REVIEWER_EMAILS": "else@example.org", "ALERT_EMAILS": "Owner@example.org"}} {
			env["MIN_FREE_MB"], env["RATE_MAIL_PER_HOUR"] = "1000000000", "1"
			h := testutil.New(t, testutil.WithEnv(env))
			h.MustExec("INSERT INTO mail_log(at, kind) VALUES (?, 'signin')", h.Clock.Now().Unix())
			for range 2 {
				if err := h.Server.StorageAlert(t.Context()); err != nil {
					t.Fatal(err)
				}
			}
			m := h.Mail.All()
			if len(m) != 1 || m[0].To != "owner@example.org" || !strings.Contains(m[0].Text, "being turned away") {
				t.Fatalf("%d emails: %+v", len(m), m)
			}
		}
	})
}

func TestSmallHoles(t *testing.T) {
	t.Run("SV-LIMIT-09 a keep answers the reports the reviewer was shown, and one that came since stays open [REQ-22]", func(t *testing.T) {
		h, rv := photoReviewHarness(t)
		a, b, c := rkAccount(h, alice), rkAccount(h, bob), rkAccount(h, "carol@example.org")
		k := uploadKey(t, h, a, 1)
		decidePhoto(t, h, rv, k, "accept", "")
		flagPhoto(h, k, b.ID, h.Clock.Now())
		list := func() []any { return h.Do("GET", "/v1/review/flags", rv.Token, nil).JSON()["flags"].([]any) }
		seen := list()[0].(map[string]any)["seen"]
		flagPhoto(h, k, c.ID, h.Clock.Now())
		res := h.Do("POST", "/v1/review/photos/decisions", rv.Token, map[string]any{"key": k, "decision": "keep", "seen": seen})
		if res.Status != 200 || res.Str("state") != "accepted" {
			t.Fatalf("%d %s", res.Status, res.Raw)
		}
		if l := list(); len(l) != 1 || l[0].(map[string]any)["devices"] != float64(1) {
			t.Fatalf("after the keep: %v", l)
		}
		page := string(h.Do("GET", "/review/flags", "", nil, cookie(reviewSession(t, h, owner))).Raw)
		if !strings.Contains(page, `name="seen" value="`) {
			t.Fatal("the page does not send back what it showed")
		}
	})

	t.Run("SV-LIMIT-10 a new sign-in of the store reviewer deletes the files of the photos it clears away [REQ-22]", func(t *testing.T) {
		const store = "store-reviewer-account-01@review.invalid"
		h, _ := photoReviewHarness(t, map[string]string{"REVIEW_EMAIL": store})
		d := h.NewDevice()
		start(h, d, store)
		uploadKey(t, h, d, 1)
		files := func() (n int) {
			filepath.WalkDir(filepath.Join(h.Server.Cfg.PhotoDir, "files"), func(_ string, e fs.DirEntry, err error) error {
				if err == nil && !e.IsDir() {
					n++
				}
				return nil
			})
			return n
		}
		if files() == 0 {
			t.Fatal("no files to begin with")
		}
		if r := start(h, d, store); r.Status != 200 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if n := files(); n != 0 || h.SQLInt("SELECT count(*) FROM photos") != 0 {
			t.Fatalf("%d files left", n)
		}
	})
}
