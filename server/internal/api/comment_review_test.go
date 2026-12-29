package api_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"interestingrocks/internal/mail"
	"interestingrocks/internal/review"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/webtext"
)

// The review of comments, build step 3 of docs/app/design/comments.md (4.2 E50 to E52, 4.6, 4.7): the reviewer's JSON
// lists and decisions, the page /review/comments with its tab on every review page, mute, the review notice, the
// rules page, account deletion, the download of my data, the prune and the corrections export.

// commentReviewHarness is a server with comments on, the owner allow-listed and signed in, the clock at the fixtures'
// instant, and no rate limits.
func commentReviewHarness(t *testing.T, opts ...testutil.Option) (*testutil.Harness, testutil.Device) {
	t.Helper()
	h, rv := reviewHarness(t, append([]testutil.Option{testutil.WithEnv(map[string]string{"COMMENTS_ENABLED": "1"}), testutil.Unlimited()}, opts...)...)
	h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
	return h, rv
}

// written sends the comment of n with the given changes and returns its key.
func written(t *testing.T, h *testutil.Harness, d testutil.Device, n int, kv ...any) string {
	t.Helper()
	r := postComment(h, d.Token, commentRec(t, n, kv...))
	if r.Status != 201 {
		t.Fatalf("comment %d: %d %s", n, r.Status, r.Raw)
	}
	return commentOf(t, r)["key"].(string)
}

func reviewComments(t *testing.T, h *testutil.Harness, rv testutil.Device, path string) map[string]any {
	t.Helper()
	r := h.Do("GET", path, rv.Token, nil)
	if r.Status != 200 {
		t.Fatalf("E50 %s: %d %s", path, r.Status, r.Raw)
	}
	return r.JSON()
}

func decideComment(t *testing.T, h *testutil.Harness, rv testutil.Device, key, decision, reason string) map[string]any {
	t.Helper()
	body := map[string]any{"key": key, "decision": decision}
	if reason != "" {
		body["reason"] = reason
	}
	r := h.Do("POST", "/v1/review/comments/decisions", rv.Token, body)
	if r.Status != 200 {
		t.Fatalf("E51 %v: %d %s", body, r.Status, r.Raw)
	}
	return r.JSON()
}

// reporters numbers the accounts flagFrom makes.
var reporters atomic.Int64

// flagFrom reports a comment from n new devices, each signed in to an account of its own (so that three of them hide
// it, by the rule of package hiding).
func flagFrom(t *testing.T, h *testutil.Harness, key string, n int, reason, note string) {
	t.Helper()
	for i := 0; i < n; i++ {
		body := map[string]any{"reason": reason}
		if note != "" {
			body["note"] = note
		}
		d := h.NewDevice()
		h.SignIn(d, fmt.Sprintf("reporter-%d@example.org", reporters.Add(1)))
		if r := flagComment(h, d, key, body); r.Status != 200 {
			t.Fatalf("report: %d %s", r.Status, r.Raw)
		}
	}
}

func ownState(t *testing.T, h *testutil.Harness, d testutil.Device, key string) map[string]any {
	t.Helper()
	for _, x := range myComments(t, h, d.Token) {
		if m := x.(map[string]any); m["key"] == key {
			return m
		}
	}
	return nil
}

func TestCommentReview(t *testing.T) {
	t.Run("SV-COMMENT-08 E50: the queue oldest first without muted or sandbox writers, the text flags by name, the review handle; the reported list grouped, longest waiting first; non-reviewers 403 [REQ-22][REQ-10]", func(t *testing.T) {
		h, rv := commentReviewHarness(t)
		a := rkAccount(h, alice)
		k1 := written(t, h, a, 1, "text", "Call 0161 496 0000 or see www.example.org for the key.")
		h.Clock.Advance(time.Minute)
		k2 := written(t, h, a, 2, "text", "Moss on the north side.", "placeId", "goldsworthy-13")
		h.Clock.Advance(time.Minute)
		k3 := written(t, h, a, 3, "text", "A third comment.", "placeId", "goldsworthy-14")
		s := rkAccount(h, "sandy@example.org")
		written(t, h, s, 4, "text", "From the store reviewer.")
		h.MustExec("UPDATE users SET sandbox = 1 WHERE email = 'sandy@example.org'")
		q := reviewComments(t, h, rv, "/v1/review/comments")
		list := q["comments"].([]any)
		if len(list) != 3 || q["pending"] != 3.0 || q["next"] != nil {
			t.Fatalf("queue %v", q)
		}
		uid := h.SQLInt("SELECT id FROM users WHERE email = ?", alice)
		first, _ := json.Marshal(list[0])
		want := fmt.Sprintf(`{"author":"%s","createdDay":"2026-12-08","credit":"Jo Bloggs","day":"2026-12-08","flags":["url","phone"],"hidden":false,"key":"%s",`+
			`"place":{"checked":false,"id":"goldsworthy-12","known":false,"layer":"goldsworthy","name":"Sheepfold at Rydal","pos":[54.45123,-2.99871],"warnings":[]},"shown":false,"text":"Call 0161 496 0000 or see www.example.org for the key."}`,
			review.Handle(h.Secret, uid), k1)
		if string(first) != want {
			t.Fatalf("item\n got %s\nwant %s", first, want)
		}
		if list[1].(map[string]any)["key"] != k2 || list[2].(map[string]any)["key"] != k3 || fmt.Sprint(list[1].(map[string]any)["flags"]) != "[]" {
			t.Fatalf("order %v", list)
		}
		p := reviewComments(t, h, rv, "/v1/review/comments?limit=2")
		if len(p["comments"].([]any)) != 2 || p["next"] == nil {
			t.Fatalf("page 1 %v", p)
		}
		p = reviewComments(t, h, rv, "/v1/review/comments?limit=2&cursor="+p["next"].(string))
		if l := p["comments"].([]any); len(l) != 1 || l[0].(map[string]any)["key"] != k3 || p["next"] != nil {
			t.Fatalf("page 2 %v", p)
		}
		for _, qs := range []string{"limit=0", "limit=101", "cursor=x", "cursor=0"} {
			if r := h.Do("GET", "/v1/review/comments?"+qs, rv.Token, nil); r.Status != 400 {
				t.Errorf("%s: %d", qs, r.Status)
			}
		}

		// The reported list: accepted comments with open reports, grouped, the longest waiting first.
		decideComment(t, h, rv, k1, "accept", "")
		decideComment(t, h, rv, k2, "accept", "")
		decideComment(t, h, rv, k3, "accept", "")
		flagFrom(t, h, k2, 1, "spam", "Selling things")
		h.Clock.Advance(time.Hour)
		flagFrom(t, h, k1, 2, "private", "")
		flagFrom(t, h, k1, 1, "offensive", "Rude")
		h.Clock.Advance(24 * time.Hour)
		flagFrom(t, h, k2, 1, "offensive", "")
		f := reviewComments(t, h, rv, "/v1/review/comment-flags")["comments"].([]any)
		if len(f) != 2 {
			t.Fatalf("reported %v", f)
		}
		g2, g1 := f[0].(map[string]any), f[1].(map[string]any)
		if g2["key"] != k2 || g2["devices"] != 2.0 || fmt.Sprint(g2["reasons"]) != "[offensive spam]" || fmt.Sprint(g2["notes"]) != "[Selling things]" ||
			g2["firstDay"] != "2026-12-08" || g2["latestDay"] != "2026-12-09" || g2["hidden"] != false || g2["text"] != "Moss on the north side." {
			t.Errorf("k2 group %v", g2)
		}
		if g1["key"] != k1 || g1["devices"] != 3.0 || fmt.Sprint(g1["reasons"]) != "[offensive private]" || fmt.Sprint(g1["notes"]) != "[Rude]" || g1["hidden"] != true {
			t.Errorf("k1 group %v", g1)
		}

		for _, d := range []testutil.Device{a, h.NewDevice()} {
			for _, c := range [][2]string{{"GET", "/v1/review/comments"}, {"GET", "/v1/review/comment-flags"}, {"POST", "/v1/review/comments/decisions"}} {
				if r := h.Do(c[0], c[1], d.Token, map[string]any{"key": k1, "decision": "take_down"}); r.Status != 403 {
					t.Errorf("%s %s by a non-reviewer: %d", c[0], c[1], r.Status)
				}
			}
		}
		if r := h.Do("GET", "/v1/review/comments", "", nil); r.Status != 401 {
			t.Errorf("no bearer: %d", r.Status)
		}
		if n := h.SQLInt("SELECT count(*) FROM comments WHERE state = 'accepted'"); n != 3 {
			t.Fatal("a non-reviewer changed something")
		}
	})

	t.Run("SV-COMMENT-09 E51: accept publishes; reject needs a reason; keep shows again; take down; undo of accept, keep and reject within 24 hours, never of a take-down; no way to change the text [REQ-22][REQ-10]", func(t *testing.T) {
		h, rv := commentReviewHarness(t)
		a := rkAccount(h, alice)
		anon := h.NewDevice()
		k1 := written(t, h, a, 1, "text", "First words.")
		k2 := written(t, h, a, 2, "text", "Second words.")

		r := h.Do("POST", "/v1/review/comments/decisions", rv.Token, map[string]any{"key": k1, "decision": "accept", "text": "Changed words."})
		if r.Status != 200 || r.Str("state") != "accepted" || r.JSON()["error"] != nil {
			t.Fatalf("accept %d %s", r.Status, r.Raw)
		}
		if got := shown(t, h, anon.Token, "goldsworthy-12"); len(got) != 1 || got[0] != "First words." {
			t.Fatalf("after accept E46 shows %q", got)
		}
		for _, c := range []struct{ key, decision, reason, want string }{
			{k1, "accept", "", "not_pending"},
			{"AAAAAAAAAAAAAAAAAAAAAA", "accept", "", "not_found"},
			{k2, "edit", "", "bad_decision"},
			{k2, "reject", "", "bad_reason"},
			{k2, "reject", "blurry", "bad_reason"},
			{k2, "keep", "", "not_pending"},
			{k1, "keep", "", "not_pending"},
			{k2, "take_down", "", "not_pending"},
			{k2, "undo", "", "cannot_undo"},
		} {
			if got := decideComment(t, h, rv, c.key, c.decision, c.reason); got["error"] != c.want {
				t.Errorf("%s %s %q: %v, want %s", c.key, c.decision, c.reason, got, c.want)
			}
		}
		if got := decideComment(t, h, rv, k2, "reject", "personal"); got["state"] != "rejected" || got["reason"] != "personal" {
			t.Fatalf("reject %v", got)
		}
		if o := ownState(t, h, a, k2); o["state"] != "rejected" || o["reason"] != "personal" || o["text"] != "Second words." || o["decidedDay"] != "2026-12-08" {
			t.Fatalf("the writer sees %v", o)
		}
		// Undo of a reject: pending again, the reason gone.
		if got := decideComment(t, h, rv, k2, "undo", ""); got["state"] != "pending" || got["reason"] != nil {
			t.Fatalf("undo reject %v", got)
		}
		if o := ownState(t, h, a, k2); o["state"] != "pending" || o["decidedDay"] != nil {
			t.Fatalf("after undo the writer sees %v", o)
		}

		// Reports hide it at three; keep shows it again; undo of the keep hides it again.
		flagFrom(t, h, k1, 3, "offensive", "")
		if got := shown(t, h, anon.Token, "goldsworthy-12"); len(got) != 0 {
			t.Fatalf("hidden by three: %q", got)
		}
		h.Clock.Advance(time.Hour)
		if got := decideComment(t, h, rv, k1, "keep", ""); got["state"] != "accepted" || got["hidden"] != false {
			t.Fatalf("keep %v", got)
		}
		if n := h.SQLInt("SELECT count(*) FROM comment_flags WHERE state = 'kept' AND decided_at IS NOT NULL"); n != 3 {
			t.Fatalf("%d reports kept", n)
		}
		if got := shown(t, h, anon.Token, "goldsworthy-12"); len(got) != 1 {
			t.Fatalf("after keep: %q", got)
		}
		if got := decideComment(t, h, rv, k1, "undo", ""); got["state"] != "accepted" || got["hidden"] != true {
			t.Fatalf("undo keep %v", got)
		}
		if n := h.SQLInt("SELECT count(*) FROM comment_flags WHERE state = 'open'"); n != 3 {
			t.Fatalf("%d reports open after undoing the keep", n)
		}
		decideComment(t, h, rv, k1, "keep", "")

		// Undo of an accept within 24 hours: pending again and out of E46; after 24 hours, no.
		if got := decideComment(t, h, rv, k1, "undo", ""); got["state"] != "accepted" {
			t.Fatalf("an undo after a keep undoes the keep first: %v", got)
		}
		decideComment(t, h, rv, k1, "keep", "")
		h.Clock.Advance(25 * time.Hour)
		if got := decideComment(t, h, rv, k1, "undo", ""); got["error"] != "cannot_undo" {
			t.Fatalf("undo after 25 hours: %v", got)
		}
		k3 := written(t, h, a, 3, "text", "Third words.")
		decideComment(t, h, rv, k3, "accept", "")
		h.Clock.Advance(23 * time.Hour)
		if got := decideComment(t, h, rv, k3, "undo", ""); got["state"] != "pending" {
			t.Fatalf("undo accept %v", got)
		}
		if got := shown(t, h, anon.Token, "goldsworthy-12"); len(got) != 1 || got[0] != "First words." {
			t.Fatalf("after undoing the accept: %q", got)
		}

		// Take down: answered reports, out of E46, the text kept for the writer; never undone.
		flagFrom(t, h, k1, 1, "spam", "")
		if got := decideComment(t, h, rv, k1, "take_down", ""); got["state"] != "taken_down" {
			t.Fatalf("take down %v", got)
		}
		if n := h.SQLInt("SELECT count(*) FROM comment_flags WHERE state = 'taken_down'"); n != 1 {
			t.Fatalf("%d reports answered taken down", n)
		}
		if got := shown(t, h, anon.Token, "goldsworthy-12"); len(got) != 0 {
			t.Fatalf("after take down: %q", got)
		}
		if got := decideComment(t, h, rv, k1, "undo", ""); got["error"] != "cannot_undo" {
			t.Fatalf("undo of a take-down: %v", got)
		}
		if o := ownState(t, h, a, k1); o["state"] != "taken_down" || o["text"] != "First words." {
			t.Fatalf("the writer sees %v", o)
		}
		if n := h.SQLInt("SELECT count(*) FROM comments WHERE body LIKE 'Changed%'"); n != 0 {
			t.Fatal("the reviewer changed a text")
		}
		for _, b := range []map[string]any{{"decision": "accept"}, {"key": k2}, {"key": "", "decision": "accept"}} {
			if r := h.Do("POST", "/v1/review/comments/decisions", rv.Token, b); r.Status != 400 {
				t.Errorf("%v: %d", b, r.Status)
			}
		}
	})

	t.Run("SV-COMMENT-10 mute takes accepted comments out of E46 and pending ones out of the queue at once; the writer's E47 is unchanged; unmute restores [REQ-22][REQ-10]", func(t *testing.T) {
		h, rv := commentReviewHarness(t)
		m := rkAccount(h, "mallory@example.org")
		anon := h.NewDevice()
		k1 := written(t, h, m, 1, "text", "Shown words.")
		written(t, h, m, 2, "text", "Waiting words.")
		decideComment(t, h, rv, k1, "accept", "")
		handle := ""
		for _, x := range reviewComments(t, h, rv, "/v1/review/comments")["comments"].([]any) {
			handle = x.(map[string]any)["author"].(string)
		}
		before := h.Do("GET", "/v1/me/comments", m.Token, nil).Raw
		if r := h.Do("POST", "/v1/review/mute", rv.Token, map[string]any{"author": handle}); r.Status != 200 {
			t.Fatalf("mute %d %s", r.Status, r.Raw)
		}
		if got := shown(t, h, anon.Token, "goldsworthy-12"); len(got) != 0 {
			t.Fatalf("a muted writer's comment in E46: %q", got)
		}
		if q := reviewComments(t, h, rv, "/v1/review/comments"); len(q["comments"].([]any)) != 0 || q["pending"] != 0.0 {
			t.Fatalf("a muted writer in the queue: %v", q)
		}
		if after := h.Do("GET", "/v1/me/comments", m.Token, nil).Raw; !bytes.Equal(before, after) {
			t.Fatalf("the writer's answer changed:\n%s\n%s", before, after)
		}
		if r := postComment(h, m.Token, commentRec(t, 3, "text", "More words.")); r.Status != 201 {
			t.Fatalf("a muted writer is answered the same: %d %s", r.Status, r.Raw)
		}
		h.Do("POST", "/v1/review/unmute", rv.Token, map[string]any{"author": handle})
		if got := shown(t, h, anon.Token, "goldsworthy-12"); len(got) != 1 {
			t.Fatalf("after unmute E46: %q", got)
		}
		if q := reviewComments(t, h, rv, "/v1/review/comments"); len(q["comments"].([]any)) != 2 {
			t.Fatalf("after unmute the queue: %v", q)
		}
	})
}

func TestCommentReviewNotice(t *testing.T) {
	t.Run("SV-COMMENT-11 the review notice counts new comments and reported comments as two kinds, once, never as a reminder; a muted writer's brings none; with comments off no comment state is written [REQ-22][REQ-10]", func(t *testing.T) {
		h, rv := noticeHarness(t, testutil.WithEnv(map[string]string{"COMMENTS_ENABLED": "1"}), testutil.Unlimited())
		h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
		a := rkAccount(h, alice)
		check(t, h)
		wantNotices(t, h, 0, "nothing waits")
		k1 := written(t, h, a, 1, "text", "Secret words of alice.")
		check(t, h)
		got := notices(h)
		wantNotices(t, h, 2, "a new comment")
		if got[0].Subject != webtext.Plural("mail.notice.subject", 1) || !strings.Contains(got[0].Text, noticeIntro(mail.NoticeCounts{NewComments: 1, Comments: 1})) ||
			!strings.Contains(got[0].Text, webtext.Plural("mail.notice.comments", 1)) {
			t.Fatalf("a comment:\n%s\n%s", got[0].Subject, got[0].Text)
		}
		for i := 0; i < 3; i++ {
			h.Clock.Advance(2 * time.Hour)
			check(t, h)
		}
		wantNotices(t, h, 2, "still waiting is no reminder")
		decideComment(t, h, rv, k1, "accept", "")
		decideComment(t, h, rv, k1, "undo", "")
		decideComment(t, h, rv, k1, "accept", "")
		h.Clock.Advance(2 * time.Hour)
		check(t, h)
		wantNotices(t, h, 2, "decisions and undo are not new")

		flagFrom(t, h, k1, 1, "spam", "Words of a reporter")
		check(t, h)
		wantNotices(t, h, 4, "a reported comment")
		if !strings.Contains(notices(h)[3].Text, noticeIntro(mail.NoticeCounts{NewCommentFlags: 1, CommentFlags: 1})) ||
			!strings.Contains(notices(h)[3].Text, webtext.Plural("mail.notice.comment_flags", 1)) {
			t.Fatalf("reported comment:\n%s", notices(h)[3].Text)
		}
		h.Clock.Advance(2 * time.Hour)
		check(t, h)
		wantNotices(t, h, 4, "a report still open is no reminder")

		// A comment and a report at once: two kinds joined; a muted writer's comment brings none.
		written(t, h, a, 2, "text", "Second words.")
		flagFrom(t, h, k1, 1, "other", "")
		h.Clock.Advance(2 * time.Hour)
		check(t, h)
		wantNotices(t, h, 6, "a comment and a report")
		if want := noticeIntro(mail.NoticeCounts{NewComments: 1, Comments: 1, NewCommentFlags: 1, CommentFlags: 1}); !strings.Contains(notices(h)[5].Text, want) {
			t.Fatalf("two kinds:\n%s\nwant %s", notices(h)[5].Text, want)
		}
		m := rkAccount(h, "mallory@example.org")
		written(t, h, m, 3, "text", "Mallory's words.")
		handle := ""
		for _, x := range reviewComments(t, h, rv, "/v1/review/comments")["comments"].([]any) {
			if x.(map[string]any)["text"] == "Mallory's words." {
				handle = x.(map[string]any)["author"].(string)
			}
		}
		h.Do("POST", "/v1/review/mute", rv.Token, map[string]any{"author": handle})
		h.Clock.Advance(2 * time.Hour)
		check(t, h)
		wantNotices(t, h, 6, "a muted writer's comment")
		for _, k := range []string{"review_notice_comment_seq", "review_notice_comment_flag_seq"} {
			if h.SQLInt("SELECT count(*) FROM meta WHERE key = ?", k) != 1 {
				t.Errorf("no meta row %s", k)
			}
		}
		for _, n := range notices(h) {
			if strings.Contains(n.Text, "Secret words") || strings.Contains(n.Text, "Words of a reporter") || strings.Contains(n.Text, k1) || strings.Contains(n.Text, "Jo Bloggs") {
				t.Fatal("a notice holds a text, a report's words, a key or a credit")
			}
		}

		off, _ := noticeHarness(t)
		b := rkAccount(off, bob)
		rkPost(t, off, b, noteRep("plaques-1201"), 201)
		check(t, off)
		if n := off.SQLInt("SELECT count(*) FROM meta WHERE key LIKE 'review_notice_comment%'"); n != 0 {
			t.Fatal("comments off: a comment watermark was written")
		}
	})
}

func TestCommentPrivacy(t *testing.T) {
	t.Run("SV-COMMENT-12 deleting an account deletes every comment of it, accepted ones too, and the reports its devices made; another's comment it reported stays, its hidden mark worked out again [REQ-22][REQ-14]", func(t *testing.T) {
		h, rv := commentReviewHarness(t)
		a := rkAccount(h, alice)
		b := rkAccount(h, bob)
		anon := h.NewDevice()
		ka := written(t, h, a, 1, "text", "Alice wrote this, accepted.")
		kr := written(t, h, a, 2, "text", "Alice wrote this, rejected.", "placeId", "goldsworthy-13")
		written(t, h, a, 3, "text", "Alice wrote this, waiting.", "placeId", "goldsworthy-14")
		kb := written(t, h, b, 4, "text", "Bob wrote this.")
		decideComment(t, h, rv, ka, "accept", "")
		decideComment(t, h, rv, kr, "reject", "personal")
		decideComment(t, h, rv, kb, "accept", "")
		if r := flagComment(h, a, kb, map[string]any{"reason": "spam", "note": "Alice reports bob"}); r.Status != 200 {
			t.Fatalf("alice reports: %d", r.Status)
		}
		flagFrom(t, h, kb, 2, "spam", "")
		flagFrom(t, h, ka, 1, "other", "Someone reports alice")
		if got := shown(t, h, anon.Token, "goldsworthy-12"); len(got) != 1 || got[0] != "Alice wrote this, accepted." {
			t.Fatalf("before: %q", got)
		}
		uid := h.SQLInt("SELECT id FROM users WHERE email = ?", alice)
		h.Do("POST", "/v1/me/deletion", a.Token, nil)
		code, _ := deletionMail(t, h)
		res := h.Do("POST", "/v1/me/delete", a.Token, map[string]string{"code": code})
		if res.Status != 200 || strings.Contains(string(res.Raw), "comment") {
			t.Fatalf("delete: %d %s", res.Status, res.Raw)
		}
		if n := h.SQLInt("SELECT count(*) FROM comments WHERE user_id = ? OR decided_by = ?", uid, uid); n != 0 {
			t.Fatalf("%d comments still refer to the account", n)
		}
		if tbl := tablesHolding(t, h, "Alice wrote this"); len(tbl) != 0 {
			t.Fatalf("alice's words are still in %v", tbl)
		}
		if tbl := tablesHolding(t, h, "Alice reports bob"); len(tbl) != 0 {
			t.Fatalf("alice's report is still in %v", tbl)
		}
		if n := h.SQLInt("SELECT count(*) FROM comment_flags WHERE device_id = ?", a.ID); n != 0 {
			t.Fatal("alice's device's report is left")
		}
		if n := h.SQLInt("SELECT count(*) FROM comment_flags"); n != 2 {
			t.Fatalf("%d reports left, want the two of other devices on bob's", n)
		}
		// Two accounts' reports are left: the mark is worked out again and the comment is shown, its reports still
		// waiting for the reviewer (finding S3 of the review of 10 December 2026).
		if n := h.SQLInt("SELECT hidden FROM comments WHERE key = ?", kb); n != 0 {
			t.Fatal("bob's comment stays hidden by reports that no longer exist")
		}
		if l := myComments(t, h, b.Token); len(l) != 1 || l[0].(map[string]any)["text"] != "Bob wrote this." {
			t.Fatalf("bob's own %v", l)
		}
	})

	t.Run("SV-COMMENT-13 E19 lists every own comment; with comments off the key is there only when the account holds some [REQ-22][REQ-14]", func(t *testing.T) {
		h, rv := commentReviewHarness(t)
		a := rkAccount(h, alice)
		b := rkAccount(h, bob)
		k1 := written(t, h, a, 1, "text", "First of alice.")
		written(t, h, a, 2, "text", "Second of alice.", "placeId", "goldsworthy-13")
		written(t, h, b, 3, "text", "Bob's words.")
		decideComment(t, h, rv, k1, "reject", "advert")
		res := h.Do("GET", "/v1/me/export", a.Token, nil)
		var m map[string]any
		if res.Status != 200 || json.Unmarshal(res.Raw, &m) != nil {
			t.Fatalf("export %d", res.Status)
		}
		list, _ := m["comments"].([]any)
		if len(list) != 2 {
			t.Fatalf("%d comments in the export: %s", len(list), res.Raw)
		}
		got, _ := json.Marshal(list[0])
		want := fmt.Sprintf(`{"agreement":{"at":"2026-12-08T10:50:00Z","version":1},"createdDay":"2026-12-08","credit":"Jo Bloggs","day":"2026-12-08",`+
			`"decidedDay":"2026-12-08","id":"%s","key":"%s","licence":"CC-BY-SA-4.0","place":{"id":"goldsworthy-12","layer":"goldsworthy",`+
			`"name":"Sheepfold at Rydal"},"reason":"advert","state":"rejected","text":"First of alice."}`, commentID(1), k1)
		if string(got) != want {
			t.Fatalf("export item\n got %s\nwant %s", got, want)
		}
		if list[1].(map[string]any)["text"] != "Second of alice." || strings.Contains(string(res.Raw), "Bob's words") {
			t.Fatalf("export %s", res.Raw)
		}
		c := rkAccount(h, "carol@example.org")
		if res := h.Do("GET", "/v1/me/export", c.Token, nil); !strings.Contains(string(res.Raw), `"comments":[]`) {
			t.Fatalf("no comments key while comments are on: %s", res.Raw)
		}
		off := testutil.New(t)
		d := rkAccount(off, alice)
		if res := off.Do("GET", "/v1/me/export", d.Token, nil); strings.Contains(string(res.Raw), `"comments"`) {
			t.Fatalf("off and none held: %s", res.Raw)
		}
		seedComments(off, alice, "goldsworthy-12", "accepted", 1)
		if res := off.Do("GET", "/v1/me/export", d.Token, nil); !strings.Contains(string(res.Raw), `"comments":[{`) {
			t.Fatalf("off and one held: %s", res.Raw)
		}
	})

	t.Run("SV-COMMENT-13 the prune: pending 90 days becomes expired with its text kept; decided reports go after 180 days, open ones stay; with comments off the prune still runs [REQ-22][REQ-14]", func(t *testing.T) {
		h, rv := commentReviewHarness(t)
		a := rkAccount(h, alice)
		k1 := written(t, h, a, 1, "text", "Old words.")
		k2 := written(t, h, a, 2, "text", "Accepted words.", "placeId", "goldsworthy-13")
		k3 := written(t, h, a, 3, "text", "Reported words.", "placeId", "goldsworthy-14")
		decideComment(t, h, rv, k2, "accept", "")
		decideComment(t, h, rv, k3, "accept", "")
		flagFrom(t, h, k2, 1, "spam", "")
		decideComment(t, h, rv, k2, "keep", "")
		flagFrom(t, h, k3, 1, "spam", "")
		h.Clock.Advance(89 * 24 * time.Hour)
		k4 := written(t, h, a, 4, "text", "Young words.", "placeId", "goldsworthy-15")
		h.Clock.Advance(24*time.Hour + time.Minute)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		for key, want := range map[string]string{k1: "expired", k2: "accepted", k4: "pending"} {
			if o := ownState(t, h, a, key); o["state"] != want {
				t.Errorf("%s: %v, want %s", key, o, want)
			}
		}
		if o := ownState(t, h, a, k1); o["text"] != "Old words." || o["decidedDay"] == nil {
			t.Fatalf("the expired one %v", o)
		}
		h.Clock.Advance(91 * 24 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if n := h.SQLInt("SELECT count(*) FROM comment_flags"); n != 1 || h.SQLInt("SELECT count(*) FROM comment_flags WHERE state = 'open'") != 1 {
			t.Fatalf("after 181 days: %d reports", n)
		}

		off := testutil.New(t)
		off.MustExec(`INSERT INTO users(id, email, created_at, sync_id) VALUES (50, 'x@example.org', 1, 'syncx')`)
		seedComments(off, "x@example.org", "goldsworthy-12", "pending", 1)
		seedComments(off, "x@example.org", "goldsworthy-12", "removed", 1)
		off.MustExec("UPDATE comments SET decided_at = 1 WHERE state = 'removed'")
		if err := off.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		// The prune runs whatever the switch says (finding P6 of the review of 10 December 2026).
		if n := off.SQLInt("SELECT count(*) FROM comments WHERE state IN ('pending','removed')"); n != 0 || off.SQLInt("SELECT count(*) FROM comments WHERE state = 'expired'") != 1 {
			t.Fatal("comments off: the prune did not keep the promises of the notice")
		}
	})

	t.Run("SV-COMMENT-13 the corrections export is byte for byte the same with comments in every state as without [REQ-22]", func(t *testing.T) {
		h, rv := commentReviewHarness(t)
		a := rkAccount(h, alice)
		rep := rkRep("plaques-1201", "plaques").with("details", []any{map[string]any{"field": "name", "text": "Ada plaque"}})
		rkPost(t, h, a, rep, 201)
		q := queueOf(t, h, rv, "")
		decide(t, h, rv, dec(rep.id(), q["items"].([]any)[0].(map[string]any)["part"].(string), "accept"))
		before := exportDry(t, h)
		keys := []string{}
		for i := 1; i <= 5; i++ {
			keys = append(keys, written(t, h, a, i, "text", fmt.Sprintf("Words %d about plaques-1201", i), "placeId", "plaques-1201"))
		}
		decideComment(t, h, rv, keys[0], "accept", "")
		decideComment(t, h, rv, keys[1], "reject", "rules")
		decideComment(t, h, rv, keys[2], "accept", "")
		flagFrom(t, h, keys[2], 3, "spam", "")
		decideComment(t, h, rv, keys[3], "accept", "")
		decideComment(t, h, rv, keys[3], "take_down", "")
		h.Do("DELETE", "/v1/comments/"+commentID(5), a.Token, nil)
		if after := exportDry(t, h); !bytes.Equal(before, after) || bytes.Contains(after, []byte("Words")) || bytes.Contains(after, []byte("comment")) {
			t.Fatalf("comments changed the export:\n%s\n%s", before, after)
		}
	})
}

func TestCommentPages(t *testing.T) {
	t.Run("SV-COMMENT-14 /review/comments: a text holding markup and a script tag is shown as text, its line breaks kept; the checklist, the flags, the reasons; CSRF and origin on the form; default-src 'none'; Referrer-Policy same-origin [REQ-22][REQ-10]", func(t *testing.T) {
		h, _ := commentReviewHarness(t)
		a := rkAccount(h, alice)
		evil := "<script>alert(1)</script> <b>bold</b> & \"quoted\"\nsee www.example.org"
		k1 := written(t, h, a, 1, "text", evil)
		c := reviewSession(t, h, owner)
		if res := h.Do("GET", "/review/comments", "", nil); res.Status != 303 || res.Header.Get("Location") != "/review/signin" {
			t.Fatalf("no session: %d %v", res.Status, res.Header)
		}
		res := h.Do("GET", "/review/comments", "", nil, cookie(c))
		page := string(res.Raw)
		if res.Status != 200 || !strings.HasPrefix(res.Header.Get("Content-Security-Policy"), "default-src 'none'") || strings.Contains(res.Header.Get("Content-Security-Policy"), "img-src") {
			t.Fatalf("page %d %v", res.Status, res.Header)
		}
		if res.Header.Get("Referrer-Policy") != "same-origin" {
			t.Fatalf("Referrer-Policy %q", res.Header.Get("Referrer-Policy"))
		}
		if strings.Contains(page, "<script>") || strings.Contains(page, "<b>") || !strings.Contains(page, htmlEscape("<script>alert(1)</script> <b>bold</b> & \"quoted\"")) {
			t.Fatalf("the text is not shown as text:\n%s", page)
		}
		if strings.Contains(page, "<img") || strings.Contains(page, `href="http`) || strings.Contains(page, `href="www`) {
			t.Fatal("the page draws an image or makes a link of the text")
		}
		for _, want := range []string{
			`white-space:pre-line`, `dir="auto"`, webtext.Get("page.review.comment.title"), webtext.Get("page.review.comment.waiting"),
			webtext.Get("page.review.comment.reported_tab"), htmlEscape(webtext.Get("page.review.comment.check_people")),
			htmlEscape(webtext.Get("page.review.comment.check_copy")), htmlEscape(webtext.Format("page.review.flags", "flags", webtext.Get("page.review.flag.url"))),
			htmlEscape(webtext.Format("page.review.comment.credit", "credit", "Jo Bloggs")), "Sheepfold at Rydal (goldsworthy)",
			htmlEscape(webtext.Format("page.review.place_ref", "id", "goldsworthy-12")), webtext.Get("page.review.comment.accept"),
			webtext.Get("page.review.comment.reject"), `value="personal"`, `value="rules"`, `action="/review/mute"`, `name="key" value="` + k1 + `"`,
			htmlEscape(webtext.Get("page.review.comment.counts_one")),
			htmlEscape(webtext.Format("page.review.comment.meta", "day", "2026-12-08", "created", "2026-12-08",
				"author", review.Handle(h.Secret, h.SQLInt("SELECT id FROM users WHERE email = ?", alice)), "place", "Sheepfold at Rydal")),
		} {
			if !strings.Contains(page, want) {
				t.Errorf("the page lacks %q", want)
			}
		}
		if strings.Contains(page, `name="text"`) || strings.Contains(page, "<textarea") {
			t.Fatal("the page offers a way to change the text")
		}
		_, csrf := pageCSRF(t, h, c)
		// Without CSRF, or from another origin: refused, nothing changed.
		for _, mod := range []testutil.Mod{testutil.Form("key=" + k1 + "&decision=accept&back=waiting"), testutil.Form("key=" + k1 + "&decision=accept&back=waiting&csrf=00")} {
			if r := h.Do("POST", "/review/comments/decide", "", nil, cookie(c), mod); r.Status != 403 {
				t.Fatalf("no csrf: %d", r.Status)
			}
		}
		if r := h.Do("POST", "/review/comments/decide", "", nil, cookie(c), testutil.Form("key="+k1+"&decision=accept&back=waiting&csrf="+csrf),
			testutil.Header("Origin", "https://evil.example")); r.Status != 403 {
			t.Fatalf("another origin: %d", r.Status)
		}
		if n := h.SQLInt("SELECT count(*) FROM comments WHERE state = 'pending'"); n != 1 {
			t.Fatal("a refused form changed something")
		}
		r := h.Do("POST", "/review/comments/decide", "", nil, cookie(c), testutil.Form("key="+k1+"&decision=reject&reason=&back=waiting&csrf="+csrf))
		if r.Status != 303 || r.Header.Get("Location") != "/review/comments?done=bad_reason" {
			t.Fatalf("reject without a reason: %d %v", r.Status, r.Header.Get("Location"))
		}
		page = string(h.Do("GET", "/review/comments?done=bad_reason", "", nil, cookie(c)).Raw)
		if !strings.Contains(page, htmlEscape(webtext.Get("page.review.comment.error.bad_reason"))) {
			t.Fatal("no sentence for bad_reason")
		}
		r = h.Do("POST", "/review/comments/decide", "", nil, cookie(c), testutil.Form("key="+k1+"&decision=accept&back=waiting&csrf="+csrf+"&text=Changed"),
			testutil.Header("Origin", testutil.PublicURL))
		if r.Status != 303 || r.Header.Get("Location") != "/review/comments?done=saved" {
			t.Fatalf("accept: %d %v", r.Status, r.Header.Get("Location"))
		}
		if o := ownState(t, h, a, k1); o["state"] != "accepted" || o["text"] != evil {
			t.Fatalf("after the form %v", o)
		}
		page = string(h.Do("GET", "/review/comments", "", nil, cookie(c)).Raw)
		if !strings.Contains(page, htmlEscape(webtext.Get("page.review.comment.empty"))) || !strings.Contains(page, `value="undo"`) ||
			!strings.Contains(page, htmlEscape(webtext.Get("page.review.comment.recent_body"))) {
			t.Fatalf("after the accept:\n%s", page)
		}

		// Reported: how many phones, reasons and words, hidden, Keep it shown and Take it down.
		flagFrom(t, h, k1, 3, "offensive", "<i>rude</i>")
		page = string(h.Do("GET", "/review/comments?tab=reported", "", nil, cookie(c)).Raw)
		for _, want := range []string{
			htmlEscape(webtext.Format("page.review.comment.flag_meta", "count", "3", "day", "2026-12-08", "reasons", webtext.Get("page.review.comment.flag.offensive"))),
			htmlEscape(webtext.Format("page.review.comment.flag_note", "note", "<i>rude</i>")), htmlEscape(webtext.Get("page.review.comment.hidden")),
			webtext.Get("page.review.comment.keep"), webtext.Get("page.review.comment.take_down"), `name="back" value="reported"`,
			htmlEscape(webtext.Get("page.review.comment.flag_counts_one")),
		} {
			if !strings.Contains(page, want) {
				t.Errorf("the reported tab lacks %q", want)
			}
		}
		if strings.Contains(page, "<i>") {
			t.Fatal("a report's words are shown as markup")
		}
		r = h.Do("POST", "/review/comments/decide", "", nil, cookie(c), testutil.Form("key="+k1+"&decision=take_down&back=reported&csrf="+csrf))
		if r.Header.Get("Location") != "/review/comments?tab=reported&done=saved" {
			t.Fatalf("take down: %v", r.Header.Get("Location"))
		}
		r = h.Do("POST", "/review/comments/decide", "", nil, cookie(c), testutil.Form("key="+k1+"&decision=undo&back=reported&csrf="+csrf))
		if r.Header.Get("Location") != "/review/comments?tab=reported&done=cannot_undo" {
			t.Fatalf("undo of a take down: %v", r.Header.Get("Location"))
		}
		r = h.Do("POST", "/review/mute", "", nil, cookie(c), testutil.Form("author=000000&back=comments&csrf="+csrf))
		if r.Header.Get("Location") != "/review/comments" {
			t.Fatalf("mute from the comments page goes to %v", r.Header.Get("Location"))
		}
	})

	t.Run("SV-COMMENT-14 the tab Comments is on every review page while comments are on, and on none while they are off [REQ-22][REQ-10]", func(t *testing.T) {
		h, _ := commentReviewHarness(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1", "PLACES_ENABLED": "1"}))
		c := reviewSession(t, h, owner)
		tab := `<a href="/review/comments">` + webtext.Get("page.review.comment.tab") + `</a>`
		for _, p := range []string{"/review", "/review/suggestions", "/review/photos", "/review/flags", "/review/places", "/review/comments", "/review/comments?tab=reported"} {
			res := h.Do("GET", p, "", nil, cookie(c))
			if res.Status != 200 || !strings.Contains(string(res.Raw), tab) {
				t.Errorf("%s: %d, no Comments tab", p, res.Status)
			}
		}
		off, _ := reviewHarness(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1", "PLACES_ENABLED": "1"}))
		oc := reviewSession(t, off, owner)
		for _, p := range []string{"/review", "/review/suggestions", "/review/photos", "/review/flags", "/review/places"} {
			if res := off.Do("GET", p, "", nil, cookie(oc)); strings.Contains(string(res.Raw), "/review/comments") {
				t.Errorf("comments off: %s has the tab", p)
			}
		}
	})

	t.Run("SV-COMMENT-14 /rules has the part for comments only while comments are on, after the others; with comments alone /rules exists [REQ-22]", func(t *testing.T) {
		keys := []string{"comments_head", "comments_own", "comments_people", "comments_safe", "comments_content", "comments_enforce"}
		alone := testutil.New(t, testutil.WithEnv(map[string]string{"COMMENTS_ENABLED": "1", "OWNER_CONTACT_EMAIL": "hello@example.org"}))
		res := alone.Do("GET", "/rules", "", nil)
		page := string(res.Raw)
		if res.Status != 200 || !strings.Contains(page, webtext.Get("page.rules.title")) {
			t.Fatalf("comments alone: %d", res.Status)
		}
		for _, k := range keys {
			if !strings.Contains(page, htmlEscape(webtext.Get("page.rules."+k))) {
				t.Errorf("comments alone: /rules lacks page.rules.%s", k)
			}
		}
		if !strings.Contains(page, htmlEscape(webtext.Format("page.rules.comments_report", "contact", "hello@example.org"))) {
			t.Error("comments alone: no way to report with the contact")
		}
		if strings.Contains(page, htmlEscape(webtext.Get("page.rules.own"))) || strings.Contains(page, webtext.Get("page.rules.places_head")) {
			t.Error("comments alone: /rules holds the other parts")
		}
		all := testutil.New(t, testutil.WithEnv(map[string]string{"COMMENTS_ENABLED": "1", "PLACES_ENABLED": "1", "PHOTOS_ENABLED": "1"}))
		page = string(all.Do("GET", "/rules", "", nil).Raw)
		own, places, comments := strings.Index(page, htmlEscape(webtext.Get("page.rules.own"))), strings.Index(page, webtext.Get("page.rules.places_head")),
			strings.Index(page, htmlEscape(webtext.Get("page.rules.comments_own")))
		if own < 0 || places < own || comments < places {
			t.Errorf("all on: photos, places, then comments: %d %d %d", own, places, comments)
		}
		for _, env := range []map[string]string{{"PHOTOS_ENABLED": "1"}, {"PLACES_ENABLED": "1"}} {
			if p := string(testutil.New(t, testutil.WithEnv(env)).Do("GET", "/rules", "", nil).Raw); strings.Contains(p, htmlEscape(webtext.Get("page.rules.comments_own"))) {
				t.Errorf("%v: the comments part with comments off", env)
			}
		}
	})
}
