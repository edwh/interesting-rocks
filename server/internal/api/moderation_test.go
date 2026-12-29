package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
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

// switchOff turns a feature off and restarts the server over the same database and folders.
func switchOff(h *testutil.Harness, photos, comments bool) {
	h.T.Helper()
	if photos {
		h.Cfg.PhotosEnabled = false
	}
	if comments {
		h.Cfg.CommentsEnabled = false
	}
	h.Restart()
}

// noWarnings fails when the server logged a warning or an error.
func noWarnings(t *testing.T, h *testutil.Harness) {
	t.Helper()
	if l := h.Logs.String(); strings.Contains(l, `"level":"WARN"`) || strings.Contains(l, `"level":"ERROR"`) {
		t.Fatalf("the server warned:\n%s", l)
	}
}

func TestModeration_PublicAndOwnLists(t *testing.T) {
	t.Run("SV-PHOTO-37 E33 no longer gives a photo's day of the visit; every other field is as before [REQ-22] [REQ-14]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		a := rkAccount(h, alice)
		k := uploadKey(t, h, a, 1)
		decidePhoto(t, h, rv, k, "accept", "")
		l := h.Do("GET", "/v1/places/plaques-1201/photos", h.NewDevice().Token, nil).JSON()["photos"].([]any)
		if len(l) != 1 {
			t.Fatalf("E33: %v", l)
		}
		item := l[0].(map[string]any)
		if _, there := item["takenDay"]; there {
			t.Fatalf("E33 gives the day of the visit: %v", item)
		}
		for _, f := range []string{"key", "url", "thumbUrl", "w", "h", "credit", "licence", "author"} {
			if _, there := item[f]; !there {
				t.Errorf("E33 lacks %s", f)
			}
		}
	})

	t.Run("SV-PLACE-18 each E40 item carries the version of the rules it was sent under, agreement: { version }, so a second phone tells the sender truly whether the note is published [REQ-23] [REQ-14]", func(t *testing.T) {
		h, _ := reviewHarness(t, testutil.WithEnv(map[string]string{"PLACES_ENABLED": "1", "PLACE_AGREEMENT": "2", "PLACE_AGREEMENT_MIN": "1"}), testutil.Unlimited())
		h.Clock.Set(time.UnixMilli(readPlaceFx(t).NowMs))
		a := rkAccount(h, alice)
		proposed(t, h, a, 1)
		proposed(t, h, a, 2, "name", "Second plaque", "agreement", map[string]any{"version": 2, "atMs": readPlaceFx(t).NowMs - 1000})
		got := map[string]string{}
		for _, x := range myPlaces(t, h, a.Token) {
			m := x.(map[string]any)
			got[m["id"].(string)] = fmt.Sprint(m["agreement"])
		}
		if got[placeID(1)] != "map[version:1]" || got[placeID(2)] != "map[version:2]" {
			t.Fatalf("E40 agreements: %v", got)
		}
	})
}

func TestModeration_RemovedKeepsNoName(t *testing.T) {
	t.Run("SV-PHOTO-36 removing a photo clears the name it was credited with; the row stays 30 days with its state and days, E30 listing it removed with an empty credit; the prune clears a name an earlier version left [REQ-22] [REQ-14]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		a := rkAccount(h, alice)
		k := uploadKey(t, h, a, 1)
		decidePhoto(t, h, rv, k, "accept", "")
		if r := h.Do("DELETE", "/v1/photos/"+photoID(1), a.Token, nil); r.Status != 200 {
			t.Fatalf("remove: %d %s", r.Status, r.Raw)
		}
		if h.SQLInt("SELECT count(*) FROM photos WHERE key = ? AND state = 'removed' AND credit = '' AND decided_at IS NOT NULL", k) != 1 {
			t.Fatal("a removed photo keeps its credit name")
		}
		l := h.Do("GET", "/v1/me/photos", a.Token, nil).JSON()["photos"].([]any)
		if len(l) != 1 || l[0].(map[string]any)["state"] != "removed" || l[0].(map[string]any)["credit"] != "" || l[0].(map[string]any)["createdDay"] == nil {
			t.Fatalf("E30 of the removed photo: %v", l)
		}
		seedPhotos(h, alice, "removed", 1, "", h.Clock.Now())
		h.MustExec("UPDATE photos SET decided_at = ? WHERE state = 'removed'", h.Clock.Now().Unix())
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if h.SQLInt("SELECT count(*) FROM photos WHERE state = 'removed' AND credit <> ''") != 0 {
			t.Fatal("the prune left the name of a photo removed before")
		}
	})

	t.Run("SV-COMMENT-19 removing a comment clears the name it was credited with as well as its text; E47 lists it removed; the prune clears a name an earlier version left [REQ-22] [REQ-14]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
		a := rkAccount(h, alice)
		k := acceptedComment(t, h, rv, a, 1)
		if r := h.Do("DELETE", "/v1/comments/"+commentID(1), a.Token, nil); r.Status != 200 {
			t.Fatalf("remove: %d %s", r.Status, r.Raw)
		}
		if h.SQLInt("SELECT count(*) FROM comments WHERE key = ? AND state = 'removed' AND credit = '' AND body = ''", k) != 1 {
			t.Fatal("a removed comment keeps its credit name")
		}
		if l := myComments(t, h, a.Token); len(l) != 1 || l[0].(map[string]any)["state"] != "removed" {
			t.Fatalf("E47 of the removed comment: %v", l)
		}
		seedComments(h, alice, "goldsworthy-13", "removed", 1)
		h.MustExec("UPDATE comments SET decided_at = ? WHERE state = 'removed'", h.Clock.Now().Unix())
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if h.SQLInt("SELECT count(*) FROM comments WHERE state = 'removed' AND credit <> ''") != 0 {
			t.Fatal("the prune left the name of a comment removed before")
		}
	})
}

func TestModeration_ReleasedPlace(t *testing.T) {
	t.Run("SV-PLACE-17 a released place keeps only the place itself: the position as sent is replaced by the final one, the accuracy goes, the method becomes map, the time of agreement goes and the time created is cut to its day, by removal and by account deletion; the published data is the same before and after [REQ-23] [REQ-14]", func(t *testing.T) {
		h, rv := reviewHarness(t, testutil.WithEnv(map[string]string{"PLACES_ENABLED": "1"}), testutil.Unlimited())
		h.Clock.Set(time.UnixMilli(readPlaceFx(t).NowMs).Add(7*time.Hour + 13*time.Minute + 5*time.Second))
		a := rkAccount(h, alice)
		gps := map[string]any{"lat": 54.12345, "lon": -3.23456, "method": "gps", "accuracyM": 12}
		proposed(t, h, a, 1, "pos", gps, "fix", nil)
		proposed(t, h, a, 2, "pos", gps, "fix", nil, "name", "Second plaque")
		decidePlace(t, h, rv, map[string]any{"item": itemOf(t, h, rv, 1, "pending"), "decision": "accept", "lat": 54.124, "lon": -3.235})
		decidePlace(t, h, rv, map[string]any{"item": itemOf(t, h, rv, 2, "pending"), "decision": "accept"})
		before := currentJSON(t, h)

		if r := h.Do("DELETE", "/v1/places/"+placeID(1), a.Token, nil); r.Status != 200 || r.Str("removed") != "released" {
			t.Fatalf("remove: %d %s", r.Status, r.Raw)
		}
		deleteAccountOf(t, h, a)
		const kept = `SELECT count(*) FROM proposals WHERE id = ? AND user_id IS NULL AND lat5 = final_lat5 AND lon5 = final_lon5
			AND acc_m IS NULL AND method = 'map' AND agreed_at = 0 AND created_at % 86400 = 0`
		for _, n := range []int{1, 2} {
			if h.SQLInt(kept, placeID(n)) != 1 {
				t.Fatalf("released place %d keeps more than the place itself", n)
			}
		}
		if h.SQLInt("SELECT lat5 FROM proposals WHERE id = ?", placeID(1)) != 5412400 {
			t.Fatal("the position as sent was kept where the reviewer moved the place")
		}
		if after := currentJSON(t, h); !bytes.Equal(before, after) {
			t.Fatalf("the published data changed:\n%s\n%s", before, after)
		}
		if r := reviewPlaces(t, h, rv, "?state=accepted&limit=100"); strings.Contains(fmt.Sprint(r), "1970-01-01") {
			t.Fatalf("the review list shows a time of agreement that is gone: %v", r)
		}
	})
}

func TestModeration_ReleasedBefore(t *testing.T) {
	t.Run("SV-PLACE-19 the daily prune releases again a place an earlier version released, whatever PLACES_ENABLED says: it then keeps no more than a release now does, and the published data is the same [REQ-23] [REQ-14]", func(t *testing.T) {
		h, rv := reviewHarness(t, testutil.WithEnv(map[string]string{"PLACES_ENABLED": "1"}), testutil.Unlimited())
		h.Clock.Set(time.UnixMilli(readPlaceFx(t).NowMs).Add(7 * time.Hour))
		a := rkAccount(h, alice)
		proposed(t, h, a, 1, "pos", map[string]any{"lat": 54.12345, "lon": -3.23456, "method": "gps", "accuracyM": 12}, "fix", nil)
		decidePlace(t, h, rv, map[string]any{"item": itemOf(t, h, rv, 1, "pending"), "decision": "accept", "lat": 54.124, "lon": -3.235})
		before := currentJSON(t, h)
		// As the release of 0.5.0 and 0.6.0 left it.
		h.MustExec(`UPDATE proposals SET user_id = NULL, note = NULL, fix_lat5 = NULL, fix_lon5 = NULL, fix_acc_m = NULL, nearby = '[]',
			body_hash = x'', flags = 0 WHERE id = ?`, placeID(1))
		h.Cfg.PlacesEnabled = false
		h.Restart()
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if h.SQLInt(`SELECT count(*) FROM proposals WHERE id = ? AND lat5 = final_lat5 AND lon5 = final_lon5 AND acc_m IS NULL
			AND method = 'map' AND agreed_at = 0 AND created_at % 86400 = 0`, placeID(1)) != 1 {
			t.Fatal("a place released before keeps more than the place itself")
		}
		if after := currentJSON(t, h); !bytes.Equal(before, after) {
			t.Fatalf("the published data changed:\n%s\n%s", before, after)
		}
	})
}

// exportOf is E19's document for a device's account.
func exportOf(t *testing.T, h *testutil.Harness, d testutil.Device) map[string]any {
	t.Helper()
	r := h.Do("GET", "/v1/me/export", d.Token, nil)
	if r.Status != 200 {
		t.Fatalf("export: %d %s", r.Status, r.Raw)
	}
	return r.JSON()
}

func TestModeration_DownloadHoldsReports(t *testing.T) {
	note := map[string]any{"reason": "private", "note": "That is my house"}

	t.Run("SV-PHOTO-35 E19 lists the reports of photos made from the account's devices: the photo's key, the reason, the words, the day and the state; nobody else's [REQ-22] [REQ-14]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		a := rkAccount(h, alice)
		k := uploadKey(t, h, a, 1)
		decidePhoto(t, h, rv, k, "accept", "")
		r := reporterIn(h, 11, "r1@example.org")
		flagBy(h, r, k, note)
		flagBy(h, reporterIn(h, 12, ""), k, map[string]any{"reason": "other", "note": "Someone else's words"})
		decidePhoto(t, h, rv, k, "keep", "")
		got, ok := exportOf(t, h, r)["photoReports"].([]any)
		if !ok || len(got) != 1 {
			t.Fatalf("photoReports: %v", exportOf(t, h, r)["photoReports"])
		}
		want := map[string]any{"key": k, "reason": "private", "note": "That is my house", "day": h.Clock.Now().UTC().Format("2006-01-02"), "state": "kept"}
		if fmt.Sprint(got[0]) != fmt.Sprint(want) {
			t.Fatalf("report %v, want %v", got[0], want)
		}
		if _, there := exportOf(t, h, a)["photoReports"].([]any); !there {
			t.Fatal("the key is missing while photos are on")
		}
		if l := exportOf(t, h, a)["photoReports"].([]any); len(l) != 0 {
			t.Fatalf("another's reports in the author's download: %v", l)
		}
		if n, _ := exportOf(t, h, r)["notes"].(string); !strings.Contains(n, "photos and comments you reported") {
			t.Fatalf("notes do not name the reports: %q", n)
		}
	})

	t.Run("SV-COMMENT-18 E19 lists the reports of comments made from the account's devices, by the same rule; with comments off the key is there only when it holds some [REQ-22] [REQ-14]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
		a := rkAccount(h, alice)
		k := acceptedComment(t, h, rv, a, 1)
		r := reporterIn(h, 11, "r1@example.org")
		flagComment(h, r, k, map[string]any{"reason": "spam"})
		got, ok := exportOf(t, h, r)["commentReports"].([]any)
		want := map[string]any{"key": k, "reason": "spam", "note": nil, "day": h.Clock.Now().UTC().Format("2006-01-02"), "state": "open"}
		if !ok || len(got) != 1 || fmt.Sprint(got[0]) != fmt.Sprint(want) {
			t.Fatalf("commentReports: %v", exportOf(t, h, r)["commentReports"])
		}
		switchOff(h, true, true)
		if _, there := exportOf(t, h, r)["commentReports"]; !there {
			t.Fatal("off: held reports left out")
		}
		if _, there := exportOf(t, h, a)["commentReports"]; there {
			t.Fatal("off: the key is there for an account with no reports")
		}
	})
}

func TestModeration_CleanUpWhateverTheSwitches(t *testing.T) {
	t.Run("SV-PHOTO-34 with PHOTOS_ENABLED emptied after use, the routes are 404 but account deletion still deletes the photo files, and the daily prune still expires, deletes removed rows and decided reports, and sweeps orphan files; a server that never had photos neither fails nor warns [REQ-22] [REQ-14]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		a := rkAccount(h, alice)
		b := rkAccount(h, bob)
		ka := uploadKey(t, h, a, 1)
		kPending := uploadKey(t, h, b, 2)
		kKept := uploadKey(t, h, b, 3)
		uploadKey(t, h, b, 4)
		decidePhoto(t, h, rv, kKept, "accept", "")
		flagBy(h, reporterIn(h, 11, ""), kKept, map[string]any{"reason": "other", "note": "Words of a reporter"})
		decidePhoto(t, h, rv, kKept, "keep", "")
		if r := h.Do("DELETE", "/v1/photos/"+photoID(4), b.Token, nil); r.Status != 200 {
			t.Fatalf("remove: %d", r.Status)
		}
		orphan := filepath.Join(photoDir(h), "files", "AAAAAAAAAAAAAAAAAAAAAA-d.jpg")
		if err := os.WriteFile(orphan, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		old := time.Now().Add(-2 * time.Hour)
		os.Chtimes(orphan, old, old)

		switchOff(h, true, false)
		if r := h.Do("GET", "/v1/me/photos", b.Token, nil); r.Status != 404 {
			t.Fatalf("off: E30 %d", r.Status)
		}
		deleteAccountOf(t, h, a)
		if n := filesOf(t, h, ka); n != 0 {
			t.Fatalf("off: %d files of a deleted account's photo left", n)
		}
		h.Clock.Advance(181 * 24 * time.Hour)
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if h.SQLInt("SELECT count(*) FROM photos WHERE key = ? AND state = 'expired'", kPending) != 1 || filesOf(t, h, kPending) != 0 {
			t.Fatal("off: a photo waiting 181 days did not expire, or kept its files")
		}
		if h.SQLInt("SELECT count(*) FROM photos WHERE state = 'removed'") != 0 || h.SQLInt("SELECT count(*) FROM photo_flags") != 0 {
			t.Fatal("off: a removed row or a decided report outlived its time")
		}
		if _, err := os.Stat(orphan); !os.IsNotExist(err) {
			t.Fatal("off: an orphan file was not swept")
		}

		never := testutil.New(t)
		if err := never.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		noWarnings(t, never)
		if _, err := os.Stat(never.Cfg.PhotoDir); !os.IsNotExist(err) {
			t.Fatal("the prune made a photo folder")
		}
	})

	t.Run("SV-COMMENT-17 with COMMENTS_ENABLED emptied after use, the routes are 404 but the daily prune still expires, deletes removed rows and decided reports [REQ-22] [REQ-14]", func(t *testing.T) {
		h, rv := moderationHarness(t)
		h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
		a := rkAccount(h, alice)
		kKept := acceptedComment(t, h, rv, a, 1)
		flagComment(h, reporterIn(h, 11, ""), kKept, map[string]any{"reason": "other", "note": "Words of a reporter"})
		decideComment(t, h, rv, kKept, "keep", "")
		written(t, h, a, 2, "text", "Waiting words", "placeId", "goldsworthy-13")
		written(t, h, a, 3, "text", "Removed words", "placeId", "goldsworthy-14")
		h.Do("DELETE", "/v1/comments/"+commentID(3), a.Token, nil)

		switchOff(h, false, true)
		if r := h.Do("GET", "/v1/me/comments", a.Token, nil); r.Status != 404 {
			t.Fatalf("off: E47 %d", r.Status)
		}
		h.Clock.Advance(181 * 24 * time.Hour)
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if h.SQLInt("SELECT count(*) FROM comments WHERE id = ? AND state = 'expired'", commentID(2)) != 1 ||
			h.SQLInt("SELECT count(*) FROM comments WHERE state = 'removed'") != 0 || h.SQLInt("SELECT count(*) FROM comment_flags") != 0 {
			t.Fatal("off: the comments prune did not run")
		}
		noWarnings(t, h)
	})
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

// currentJSON is places-current's list as JSON: the places the published data holds.
func currentJSON(t *testing.T, h *testutil.Harness) []byte {
	t.Helper()
	b, _ := json.Marshal(currentOf(t, h))
	return b
}
