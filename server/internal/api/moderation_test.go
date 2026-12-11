package api_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"interestingrocks/internal/review"
	"interestingrocks/internal/testutil"
)

// The mends of the review of 10 December 2026 to moderation and to what is held (findings S3, S4, S6, P3, P4, P6 to
// P9): who can hide an item, reports left open, the clean-up behind the switches, the download, released places,
// removed items, E33 and E40.

// moderationHarness is a server with photos and comments on, the owner allow-listed and signed in, and no rate
// limits (the tests sign many devices in).
func moderationHarness(t *testing.T) (*testutil.Harness, testutil.Device) {
	t.Helper()
	h, rv := reviewHarness(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1", "COMMENTS_ENABLED": "1"}), testutil.Unlimited())
	return h, rv
}

// reporterIn registers a device from an address of its own and signs it in to the account of email ("" for none).
func reporterIn(h *testutil.Harness, n int, email string) testutil.Device {
	h.T.Helper()
	d := h.NewDeviceFrom(fmt.Sprintf("198.51.100.%d:4000", n))
	if email != "" {
		h.SignIn(d, email)
	}
	return d
}

// muteAccount mutes (or unmutes) the account of email through E24.
func muteAccount(t *testing.T, h *testutil.Harness, rv testutil.Device, email string, mute bool) {
	t.Helper()
	path := "/v1/review/mute"
	if !mute {
		path = "/v1/review/unmute"
	}
	handle := review.Handle(h.Secret, h.SQLInt("SELECT id FROM users WHERE email = ?", email))
	if r := h.Do("POST", path, rv.Token, map[string]any{"author": handle}); r.Status != 200 {
		t.Fatalf("%s: %d %s", path, r.Status, r.Raw)
	}
}

// deleteAccountOf deletes the account a device is signed in to, through E20 and E21.
func deleteAccountOf(t *testing.T, h *testutil.Harness, d testutil.Device) {
	t.Helper()
	if r := h.Do("POST", "/v1/me/deletion", d.Token, nil); r.Status != 200 {
		t.Fatalf("deletion: %d %s", r.Status, r.Raw)
	}
	code, _ := deletionMail(t, h)
	if r := h.Do("POST", "/v1/me/delete", d.Token, map[string]string{"code": code}); r.Status != 200 {
		t.Fatalf("delete: %d %s", r.Status, r.Raw)
	}
}

// acceptedComment writes comment n as d and accepts it; it returns the key.
func acceptedComment(t *testing.T, h *testutil.Harness, rv, d testutil.Device, n int) string {
	t.Helper()
	k := written(t, h, d, n, "text", fmt.Sprintf("A comment numbered %d", n))
	decideComment(t, h, rv, k, "accept", "")
	return k
}

func TestModeration_NoOpenReportsLeft(t *testing.T) {
	note := map[string]any{"reason": "private", "note": "That is my house"}

	t.Run("SV-PHOTO-33 no report stays open on a photo that is not accepted: the undo of an accept, a removal and the daily prune close them with the time, so the 180-day rule deletes them [REQ-22] [REQ-14]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		a := rkAccount(h, alice)
		k1 := uploadKey(t, h, a, 1)
		k2 := uploadKey(t, h, a, 2)
		k3 := uploadKey(t, h, a, 3)
		for _, k := range []string{k1, k2, k3} {
			decidePhoto(t, h, rv, k, "accept", "")
			flagBy(h, reporterIn(h, 11, ""), k, note)
		}
		open := func(k string) int64 {
			return h.SQLInt("SELECT count(*) FROM photo_flags WHERE state = 'open' AND photo_seq = (SELECT seq FROM photos WHERE key = ?)", k)
		}
		decidePhoto(t, h, rv, k1, "undo", "")
		decidePhoto(t, h, rv, k1, "reject", "private")
		if open(k1) != 0 || h.SQLInt("SELECT count(*) FROM photo_flags WHERE decided_at IS NULL AND state <> 'open'") != 0 {
			t.Fatal("a report of an accept undone and rejected stayed open, or was closed with no time")
		}
		if r := h.Do("DELETE", "/v1/photos/"+photoID(2), a.Token, nil); r.Status != 200 {
			t.Fatalf("remove: %d %s", r.Status, r.Raw)
		}
		if open(k2) != 0 {
			t.Fatal("a report of a removed photo stayed open")
		}
		h.MustExec("UPDATE photos SET state = 'expired' WHERE key = ?", k3) // as left by an earlier version
		h.Clock.Advance(time.Hour)
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if open(k3) != 0 {
			t.Fatal("the prune left a report open on a photo that is not accepted")
		}
		h.Clock.Advance(181 * 24 * time.Hour)
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if n := h.SQLInt("SELECT count(*) FROM photo_flags"); n != 0 {
			t.Fatalf("%d reports outlived 180 days", n)
		}
	})

	t.Run("SV-COMMENT-16 no report stays open on a comment that is not accepted: the undo of an accept, a removal, an expiry and the daily prune close them with the time [REQ-22] [REQ-14]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
		a := rkAccount(h, alice)
		k1 := acceptedComment(t, h, rv, a, 1)
		k2 := acceptedComment(t, h, rv, a, 2)
		k3 := acceptedComment(t, h, rv, a, 3)
		k4 := acceptedComment(t, h, rv, a, 4)
		for _, k := range []string{k1, k2, k3, k4} {
			flagComment(h, reporterIn(h, 11, ""), k, note)
		}
		open := func(k string) int64 {
			return h.SQLInt("SELECT count(*) FROM comment_flags WHERE state = 'open' AND comment_seq = (SELECT seq FROM comments WHERE key = ?)", k)
		}
		decideComment(t, h, rv, k1, "undo", "")
		decideComment(t, h, rv, k1, "reject", "rules")
		if open(k1) != 0 {
			t.Fatal("a report of an accept undone and rejected stayed open")
		}
		if r := h.Do("DELETE", "/v1/comments/"+commentID(2), a.Token, nil); r.Status != 200 {
			t.Fatalf("remove: %d %s", r.Status, r.Raw)
		}
		if open(k2) != 0 {
			t.Fatal("a report of a removed comment stayed open")
		}
		h.MustExec("UPDATE comments SET state = 'pending', decided_at = NULL WHERE key = ?", k3) // an undo of an earlier version
		h.MustExec("UPDATE comments SET state = 'taken_down' WHERE key = ?", k4)
		h.Clock.Advance(91 * 24 * time.Hour)
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if open(k3) != 0 || open(k4) != 0 || h.SQLInt("SELECT count(*) FROM comments WHERE key = ? AND state = 'expired'", k3) != 1 {
			t.Fatal("the prune left a report open on a comment that is not accepted")
		}
		h.Clock.Advance(181 * 24 * time.Hour)
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if n := h.SQLInt("SELECT count(*) FROM comment_flags"); n != 0 {
			t.Fatalf("%d reports outlived 180 days", n)
		}
	})
}

func TestModeration_WhoHides(t *testing.T) {
	other := map[string]any{"reason": "other"}

	t.Run("SV-PHOTO-30 a photo is hidden only while devices signed in to three different accounts, neither muted nor the store reviewer's, have open reports on it, and not again once kept; every report is still listed; mute, unmute and the undo of a keep work the mark out again [REQ-22]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		a := rkAccount(h, alice)
		k := uploadKey(t, h, a, 1)
		decidePhoto(t, h, rv, k, "accept", "")
		public := func() bool { return h.Do("GET", "/photos/"+k+"-t.jpg", "", nil).Status == 200 }
		flagged := func() map[string]any {
			l := h.Do("GET", "/v1/review/flags", rv.Token, nil).JSON()["flags"].([]any)
			if len(l) != 1 {
				t.Fatalf("%d photos on the reported list", len(l))
			}
			return l[0].(map[string]any)
		}

		// S4: three registrations from one address, with no account, hide nothing.
		for i := 0; i < 3; i++ {
			if r := flagBy(h, h.NewDeviceFrom("198.51.100.7:4000"), k, other); r.Status != 200 {
				t.Fatalf("report: %d %s", r.Status, r.Raw)
			}
		}
		if !public() {
			t.Fatal("hidden by three devices with no account")
		}
		// S3's first step: three devices of one account hide nothing.
		for i := 1; i <= 3; i++ {
			flagBy(h, reporterIn(h, 10+i, "mallory@example.org"), k, other)
		}
		if !public() {
			t.Fatal("hidden by three devices of one account")
		}
		// The store reviewer's account does not count; a second ordinary account makes two.
		sb := reporterIn(h, 20, "store@example.org")
		h.MustExec("UPDATE users SET sandbox = 1 WHERE email = 'store@example.org'")
		flagBy(h, sb, k, other)
		flagBy(h, reporterIn(h, 21, "r2@example.org"), k, other)
		if !public() {
			t.Fatal("hidden by two accounts and the store reviewer's")
		}
		flagBy(h, reporterIn(h, 22, "r3@example.org"), k, other)
		if public() {
			t.Fatal("not hidden by three accounts")
		}
		if f := flagged(); f["devices"] != float64(9) || f["hidden"] != true {
			t.Fatalf("every report is listed: %v", f)
		}
		muteAccount(t, h, rv, "r3@example.org", true)
		if !public() {
			t.Fatal("a muted account's report still counts")
		}
		muteAccount(t, h, rv, "r3@example.org", false)
		if public() {
			t.Fatal("not hidden again after the unmute")
		}

		// A kept photo is not hidden again by later reports; they still reach the owner.
		if res := decidePhoto(t, h, rv, k, "keep", ""); res["hidden"] != false {
			t.Fatalf("keep: %v", res)
		}
		for i := 1; i <= 3; i++ {
			flagBy(h, reporterIn(h, 30+i, fmt.Sprintf("late%d@example.org", i)), k, other)
		}
		if !public() {
			t.Fatal("a kept photo hidden again by three new accounts")
		}
		if f := flagged(); f["devices"] != float64(3) || f["hidden"] != false {
			t.Fatalf("the reports after a keep: %v", f)
		}
		if res := decidePhoto(t, h, rv, k, "undo", ""); res["hidden"] != true {
			t.Fatalf("undo of the keep: %v", res)
		}
	})

	t.Run("SV-PHOTO-31 when a reporting account is deleted its reports go and the photo's mark is worked out again: shown, its other reports still on the list, keep possible [REQ-22]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		a := rkAccount(h, alice)
		k := uploadKey(t, h, a, 1)
		decidePhoto(t, h, rv, k, "accept", "")
		m := reporterIn(h, 11, "mallory@example.org")
		flagBy(h, m, k, other)
		flagBy(h, reporterIn(h, 12, "r2@example.org"), k, other)
		flagBy(h, reporterIn(h, 13, "r3@example.org"), k, other)
		if h.Do("GET", "/photos/"+k+"-t.jpg", "", nil).Status != 404 {
			t.Fatal("not hidden by three accounts")
		}
		deleteAccountOf(t, h, m)
		if r := h.Do("GET", "/photos/"+k+"-t.jpg", "", nil); r.Status != 200 {
			t.Fatalf("still hidden after the reporting account went: %d", r.Status)
		}
		l := h.Do("GET", "/v1/review/flags", rv.Token, nil).JSON()["flags"].([]any)
		if len(l) != 1 || l[0].(map[string]any)["devices"] != float64(2) {
			t.Fatalf("the reports left: %v", l)
		}
		if res := decidePhoto(t, h, rv, k, "keep", ""); res["state"] != "accepted" {
			t.Fatalf("keep: %v", res)
		}
	})

	t.Run("SV-PHOTO-32 the daily prune works out the mark of every hidden or reported photo again: a mark left by an older rule goes, and a reporting device signed in since counts [REQ-22]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		a := rkAccount(h, alice)
		k1 := uploadKey(t, h, a, 1)
		k2 := uploadKey(t, h, a, 2)
		decidePhoto(t, h, rv, k1, "accept", "")
		decidePhoto(t, h, rv, k2, "accept", "")
		for i := 0; i < 3; i++ {
			flagBy(h, h.NewDeviceFrom("198.51.100.7:4000"), k1, other)
		}
		h.MustExec("UPDATE photos SET hidden = 1 WHERE key = ?", k1) // as the rule of three devices left it
		flagBy(h, reporterIn(h, 11, "r1@example.org"), k2, other)
		flagBy(h, reporterIn(h, 12, "r2@example.org"), k2, other)
		late := reporterIn(h, 13, "")
		flagBy(h, late, k2, other)
		h.SignIn(late, "r3@example.org")
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if h.SQLInt("SELECT hidden FROM photos WHERE key = ?", k1) != 0 || h.SQLInt("SELECT hidden FROM photos WHERE key = ?", k2) != 1 {
			t.Fatal("the prune did not work the marks out again")
		}
	})

	t.Run("SV-COMMENT-15 a comment is hidden by the photos' rule: three different accounts' open reports, not anonymous devices nor one account's many; not again once kept; worked out again when a reporting account is deleted and by the prune [REQ-22]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs)) // the comment fixtures' instant, as commentsOn sets it
		a := rkAccount(h, alice)
		k := acceptedComment(t, h, rv, a, 1)
		hidden := func() bool { return h.SQLInt("SELECT hidden FROM comments WHERE key = ?", k) == 1 }
		for i := 0; i < 3; i++ {
			if r := flagComment(h, h.NewDeviceFrom("198.51.100.7:4000"), k, other); r.Status != 200 {
				t.Fatalf("report: %d %s", r.Status, r.Raw)
			}
		}
		for i := 1; i <= 3; i++ {
			flagComment(h, reporterIn(h, 10+i, "mallory@example.org"), k, other)
		}
		if hidden() || len(shown(t, h, a.Token, "goldsworthy-12")) != 1 {
			t.Fatal("hidden by devices with no account or of one account")
		}
		r2 := reporterIn(h, 21, "r2@example.org")
		flagComment(h, r2, k, other)
		flagComment(h, reporterIn(h, 22, "r3@example.org"), k, other)
		if !hidden() || len(shown(t, h, a.Token, "goldsworthy-12")) != 0 {
			t.Fatal("not hidden by three accounts")
		}
		deleteAccountOf(t, h, r2)
		if hidden() {
			t.Fatal("still hidden after a reporting account went")
		}
		flagComment(h, reporterIn(h, 23, "r4@example.org"), k, other)
		if !hidden() {
			t.Fatal("not hidden by three accounts again")
		}
		decideComment(t, h, rv, k, "keep", "")
		for i := 1; i <= 3; i++ {
			flagComment(h, reporterIn(h, 30+i, fmt.Sprintf("late%d@example.org", i)), k, other)
		}
		if hidden() {
			t.Fatal("a kept comment hidden again")
		}
		k2 := acceptedComment(t, h, rv, a, 2)
		h.MustExec("UPDATE comments SET hidden = 1 WHERE key = ?", k2)
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if h.SQLInt("SELECT hidden FROM comments WHERE key = ?", k2) != 0 {
			t.Fatal("the prune left a mark no rule holds")
		}
	})
}
