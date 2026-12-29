package api_test

import (
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/testutil"
)

// Post-review (decision I-92; Edward, 29 December 2026: "the reviewing should be post-reviewing, i.e. it needs to be
// visitable by other people before it's reviewed by me"): a photo or comment sent under the new agreement (version 2)
// is shown on its place at once and checked afterwards; one sent under version 1 keeps its promise and waits.

var agreeV2 = map[string]any{"version": 2, "atMs": testutil.StartTime.UnixMilli() - 60000}

func photoV2(rec map[string]any) { rec["agreement"] = agreeV2 }

// postHarness is a server with photos and comments on, the owner allow-listed and no rate limits.
func postHarness(t *testing.T) *testutil.Harness {
	t.Helper()
	return visitHarness(t)
}

func placePhotoKeys(t *testing.T, h *testutil.Harness, token, place string) []string {
	t.Helper()
	r := h.Do("GET", "/v1/places/"+place+"/photos", token, nil)
	if r.Status != 200 {
		t.Fatalf("E33 %d %s", r.Status, r.Raw)
	}
	var out []string
	for _, x := range r.JSON()["photos"].([]any) {
		out = append(out, x.(map[string]any)["key"].(string))
	}
	return out
}

func has(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func TestPostReview(t *testing.T) {
	t.Run("SV-POSTREV-01 a photo and a comment under agreement 2 are shown on their place at once, with their public file, and their senders are told so; under agreement 1 they stay private, file and counts included; version 3 is refused [REQ-22]", func(t *testing.T) {
		h := postHarness(t)
		a, viewer := rkAccount(h, alice), rkAccount(h, bob)
		old := uploadKey(t, h, a, 1)
		now := uploadKey(t, h, a, 2, photoV2)
		cOld := written(t, h, a, 1, "text", "Under the first rules.")
		cNow := written(t, h, a, 2, "text", "Under the new rules.", "agreement", map[string]any{"version": 2, "atMs": 1796727000000})

		keys := placePhotoKeys(t, h, viewer.Token, "plaques-1201")
		if !has(keys, now) || has(keys, old) {
			t.Fatalf("E33 %v: want the version 2 photo only", keys)
		}
		if got := shown(t, h, viewer.Token, "goldsworthy-12"); len(got) != 1 || got[0] != "Under the new rules." {
			t.Fatalf("E46 %v", got)
		}
		if r := h.Do("GET", "/photos/"+now+"-d.jpg", "", nil); r.Status != 200 {
			t.Fatalf("the version 2 photo's file: %d", r.Status)
		}
		for _, f := range []string{old + "-d.jpg", old + "-t.jpg"} {
			if r := h.Do("GET", "/photos/"+f, "", nil); r.Status != 404 {
				t.Fatalf("the version 1 photo's file %s: %d", f, r.Status)
			}
		}
		mine := string(h.Do("GET", "/v1/me/photos", a.Token, nil).Raw)
		if strings.Count(mine, `"state":"shown"`) != 1 || strings.Count(mine, `"state":"pending"`) != 1 {
			t.Fatalf("own photos %s", mine)
		}
		states := map[string]string{}
		for _, c := range myComments(t, h, a.Token) {
			m := c.(map[string]any)
			states[m["key"].(string)] = m["state"].(string)
		}
		if states[cNow] != "shown" || states[cOld] != "pending" {
			t.Fatalf("own comments %v", states)
		}
		// both wait for the owner all the same
		if n := h.SQLInt("SELECT count(*) FROM photos WHERE state = 'pending'") + h.SQLInt("SELECT count(*) FROM comments WHERE state = 'pending'"); n != 4 {
			t.Fatalf("%d waiting", n)
		}
		rec := photoRec(3, plainJPEG(t))
		rec["agreement"] = map[string]any{"version": 3, "atMs": 1796727000000}
		if r := upload(h, a.Token, rec, plainJPEG(t)); r.Status != 422 || !strings.Contains(string(r.Raw), "agreement_outdated") {
			t.Fatalf("version 3: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-POSTREV-02 a comment the server's checks flag is shown at once like any other, and comes first on the review pages with the reason; a muted writer's is shown to nobody [REQ-22][REQ-10]", func(t *testing.T) {
		h := postHarness(t)
		a, m, viewer := rkAccount(h, alice), rkAccount(h, "mallory@example.org"), rkAccount(h, bob)
		v2 := map[string]any{"version": 2, "atMs": 1796727000000}
		plain := written(t, h, a, 1, "text", "A plain comment, sent first.", "agreement", v2)
		k := written(t, h, a, 2, "text", "Ring 0161 496 0000 for the key.", "agreement", v2, "placeId", "goldsworthy-13")
		written(t, h, m, 3, "text", "A muted person's words.", "agreement", v2)
		h.MustExec("UPDATE users SET muted_at = 1 WHERE email = ?", "mallory@example.org")
		if got := shown(t, h, viewer.Token, "goldsworthy-13"); len(got) != 1 || got[0] != "Ring 0161 496 0000 for the key." {
			t.Fatalf("E46 %v: the flagged comment is not shown", got)
		}
		if got := shown(t, h, viewer.Token, "goldsworthy-12"); len(got) != 1 {
			t.Fatalf("E46 %v: the muted writer's is shown, or the plain one is not", got)
		}
		for _, c := range myComments(t, h, a.Token) {
			if c.(map[string]any)["key"] == k && c.(map[string]any)["state"] != "shown" {
				t.Fatalf("a flagged comment is told %v", c)
			}
		}
		c := reviewSession(t, h, owner)
		why := htmlEscape("The text contains: a phone number")
		for _, path := range []string{"/review", "/review/comments"} {
			p := string(h.Do("GET", path, "", nil, cookie(c)).Raw)
			i, j := strings.Index(p, `value="`+k+`"`), strings.Index(p, `value="`+plain+`"`)
			if i < 0 || j < 0 || i > j || !strings.Contains(p, why) {
				t.Errorf("%s: the flagged comment is not first, or the reason is missing (%d, %d)", path, i, j)
			}
		}
	})

	t.Run("SV-POSTREV-07 the old words' promise is one setting: with SHOW_OLD_UNCHECKED a version 1 photo and comment are shown at once and told so; without it they wait [REQ-22]", func(t *testing.T) {
		for _, on := range []bool{false, true} {
			env := map[string]string{}
			if on {
				env["SHOW_OLD_UNCHECKED"] = "1"
			}
			h, _ := reviewHarness(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1", "COMMENTS_ENABLED": "1"}), testutil.WithEnv(env), testutil.Unlimited())
			h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
			a, viewer := rkAccount(h, alice), rkAccount(h, bob)
			k := uploadKey(t, h, a, 1)
			written(t, h, a, 1, "text", "Under the first rules.")
			if got := has(placePhotoKeys(t, h, viewer.Token, "plaques-1201"), k); got != on {
				t.Errorf("setting %v: the version 1 photo shown: %v", on, got)
			}
			if got := len(shown(t, h, viewer.Token, "goldsworthy-12")) == 1; got != on {
				t.Errorf("setting %v: the version 1 comment shown: %v", on, got)
			}
			if got := h.Do("GET", "/photos/"+k+"-d.jpg", "", nil).Status == 200; got != on {
				t.Errorf("setting %v: the file served: %v", on, got)
			}
			if got := strings.Contains(string(h.Do("GET", "/v1/me/photos", a.Token, nil).Raw), `"state":"shown"`); got != on {
				t.Errorf("setting %v: told shown: %v", on, got)
			}
		}
	})

	t.Run("SV-POSTREV-03 the first report from a signed-in account hides an unchecked item; accepting it answers the reports shown and shows it again, a later one stays open; refusing takes it down at once with its files [REQ-22]", func(t *testing.T) {
		h := postHarness(t)
		a, r1, r2 := rkAccount(h, alice), rkAccount(h, bob), rkAccount(h, "carol@example.org")
		k := uploadKey(t, h, a, 1, photoV2)
		k2 := uploadKey(t, h, a, 2, photoV2)
		old := uploadKey(t, h, a, 3)
		if r := flagBy(h, r1, old, map[string]any{"reason": "person"}); r.Status != 404 {
			t.Fatalf("a report of a private photo: %d", r.Status)
		}
		if r := flagBy(h, r1, k, map[string]any{"reason": "person"}); r.Status != 200 {
			t.Fatalf("report: %d %s", r.Status, r.Raw)
		}
		if has(placePhotoKeys(t, h, r2.Token, "plaques-1201"), k) || h.Do("GET", "/photos/"+k+"-d.jpg", "", nil).Status != 404 {
			t.Fatal("one report from a signed-in account did not hide an unchecked photo")
		}
		c := reviewSession(t, h, owner)
		page, csrf := pageCSRF(t, h, c)
		for _, want := range []string{"Reported once: ", htmlEscape("Hidden after a report.")} {
			if !strings.Contains(page, want) {
				t.Errorf("the review page lacks %q", want)
			}
		}
		seen := h.SQLInt("SELECT max(seq) FROM photo_flags")
		if !strings.Contains(page, "p|"+k+"|"+itoa(seen)) {
			t.Fatalf("the card does not say which reports it showed")
		}
		flagBy(h, r2, k, map[string]any{"reason": "offensive"}) // after the page was drawn
		if r := visitPost(t, h, c, csrf, "accept", []string{"p|" + k + "|" + itoa(seen)}); r.Header.Get("Location") != "/review?done=visit_saved" {
			t.Fatalf("accept: %v", r.Header.Get("Location"))
		}
		if h.SQLInt("SELECT count(*) FROM photo_flags WHERE state = 'kept'") != 1 || h.SQLInt("SELECT count(*) FROM photo_flags WHERE state = 'open'") != 1 {
			t.Fatal("accepting did not answer exactly the reports shown")
		}
		if !has(placePhotoKeys(t, h, r2.Token, "plaques-1201"), k) {
			t.Fatal("accepted, it is not shown again")
		}
		// refusing a shown photo takes it down at once, files and reports included
		flagBy(h, r1, k2, map[string]any{"reason": "person"})
		if r := h.Do("POST", "/review/photos/decide", "", nil, cookie(c), testutil.Form("key="+k2+"&decision=reject&reason=people&back=queue&csrf="+csrf)); r.Status != 303 {
			t.Fatalf("reject: %d", r.Status)
		}
		if filesOf(t, h, k2) != 0 || h.Do("GET", "/photos/"+k2+"-d.jpg", "", nil).Status != 404 ||
			h.SQLInt("SELECT count(*) FROM photo_flags f JOIN photos p ON p.seq = f.photo_seq WHERE p.key = ? AND f.state = 'open'", k2) != 0 {
			t.Fatal("refused, the photo or its files or reports remain")
		}
	})

	t.Run("SV-POSTREV-04 a report of an unchecked comment hides it, accepting shows it again; reports of a private one are refused [REQ-22]", func(t *testing.T) {
		h := postHarness(t)
		a, r1 := rkAccount(h, alice), rkAccount(h, bob)
		k := written(t, h, a, 1, "agreement", map[string]any{"version": 2, "atMs": 1796727000000})
		old := written(t, h, a, 2, "text", "Private until checked.")
		if r := flagComment(h, r1, old, map[string]any{"reason": "spam"}); r.Status != 404 {
			t.Fatalf("a report of a private comment: %d", r.Status)
		}
		if r := flagComment(h, r1, k, map[string]any{"reason": "spam"}); r.Status != 200 {
			t.Fatalf("report: %d", r.Status)
		}
		if len(shown(t, h, r1.Token, "goldsworthy-12")) != 0 {
			t.Fatal("not hidden by one report")
		}
		c := reviewSession(t, h, owner)
		_, csrf := pageCSRF(t, h, c)
		if r := h.Do("POST", "/review/comments/decide", "", nil, cookie(c), testutil.Form("key="+k+"&decision=accept&back=queue&csrf="+csrf)); r.Status != 303 {
			t.Fatalf("accept: %d", r.Status)
		}
		if len(shown(t, h, r1.Token, "goldsworthy-12")) != 1 || h.SQLInt("SELECT count(*) FROM comment_flags WHERE state = 'kept'") != 1 {
			t.Fatal("accepted, it is not shown again, or its report is still open")
		}
	})

	t.Run("SV-POSTREV-05 nothing shown vanishes because nobody looked: after 90 days an unchecked shown photo and comment stay, a private one expires with its files [REQ-22]", func(t *testing.T) {
		h := postHarness(t)
		a := rkAccount(h, alice)
		shownPhoto := uploadKey(t, h, a, 1, photoV2)
		old := uploadKey(t, h, a, 2)
		shownComment := written(t, h, a, 1, "agreement", map[string]any{"version": 2, "atMs": 1796727000000})
		oldComment := written(t, h, a, 2, "text", "Waiting under the first rules.")
		h.Clock.Advance(91 * 24 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		for key, want := range map[string]string{shownPhoto: "pending", old: "expired"} {
			if h.SQLInt("SELECT count(*) FROM photos WHERE key = ? AND state = ?", key, want) != 1 {
				t.Errorf("photo %s is not %s", key, want)
			}
		}
		if filesOf(t, h, shownPhoto) == 0 || filesOf(t, h, old) != 0 {
			t.Error("the files of the shown photo went, or the expired one's stayed")
		}
		for key, want := range map[string]string{shownComment: "pending", oldComment: "expired"} {
			if h.SQLInt("SELECT count(*) FROM comments WHERE key = ? AND state = ?", key, want) != 1 {
				t.Errorf("comment %s is not %s", key, want)
			}
		}
	})

	t.Run("SV-POSTREV-06 the review pages say who can see each photo and comment [REQ-10][REQ-22]", func(t *testing.T) {
		h := postHarness(t)
		a := rkAccount(h, alice)
		uploadKey(t, h, a, 1, photoV2)
		written(t, h, a, 2, "placeId", "plaques-1201", "text", "Under the first rules.")
		c := reviewSession(t, h, owner)
		page, _ := pageCSRF(t, h, c)
		for _, want := range []string{"People can already see this.", "Only the sender can see this until you accept it."} {
			if !strings.Contains(page, want) {
				t.Errorf("/review lacks %q", want)
			}
		}
		if p := string(h.Do("GET", "/review/photos", "", nil, cookie(c)).Raw); !strings.Contains(p, "People can already see this.") {
			t.Error("/review/photos does not say the photo is shown")
		}
		if p := string(h.Do("GET", "/review/comments", "", nil, cookie(c)).Raw); !strings.Contains(p, "Only the sender can see this until you accept it.") {
			t.Error("/review/comments does not say the comment is private")
		}
	})
}

func itoa(n int64) string {
	b := []byte{}
	if n == 0 {
		return "0"
	}
	for n > 0 {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
	}
	return string(b)
}
