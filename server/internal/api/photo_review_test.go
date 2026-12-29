package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/export"
	"interestingrocks/internal/mail"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/web"
	"interestingrocks/internal/webtext"
)

// The review of photos, build step 3 of docs/app/design/photos.md: E36 and E37, the pages /review/photos and
// /review/flags, mute, the review notice, the prune, account deletion and the download of my data.

// photoReviewHarness is a server with photos on and the owner allow-listed and signed in.
func photoReviewHarness(t *testing.T, env ...map[string]string) (*testutil.Harness, testutil.Device) {
	t.Helper()
	kv := map[string]string{"PHOTOS_ENABLED": "1"}
	for _, e := range env {
		for k, v := range e {
			kv[k] = v
		}
	}
	return reviewHarness(t, testutil.WithEnv(kv))
}

// decidePhoto sends one E37 decision and returns the answer.
func decidePhoto(t *testing.T, h *testutil.Harness, rv testutil.Device, key, decision, reason string) map[string]any {
	t.Helper()
	body := map[string]any{"key": key, "decision": decision}
	if reason != "" {
		body["reason"] = reason
	}
	r := h.Do("POST", "/v1/review/photos/decisions", rv.Token, body)
	if r.Status != 200 {
		t.Fatalf("decision %s %s: %d %s", decision, key, r.Status, r.Raw)
	}
	return r.JSON()
}

func uploadKey(t *testing.T, h *testutil.Harness, d testutil.Device, n int, mods ...func(map[string]any)) string {
	t.Helper()
	file := plainJPEG(t)
	rec := photoRec(n, file)
	for _, m := range mods {
		m(rec)
	}
	return photoOf(t, upload(h, d.Token, rec, file))["key"].(string)
}

func filesOf(t *testing.T, h *testutil.Harness, key string) int {
	t.Helper()
	n := 0
	for _, f := range dirFiles(t, filepath.Join(photoDir(h), "files")) {
		if strings.HasPrefix(f, key+"-") {
			n++
		}
	}
	return n
}

func flagPhoto(h *testutil.Harness, key, device string, at time.Time) {
	h.T.Helper()
	h.MustExec(`INSERT INTO photo_flags(photo_seq, device_id, reason, note, created_at) VALUES ((SELECT seq FROM photos WHERE key = ?), ?, 'offensive', 'Rude words', ?)`,
		key, device, at.Unix())
}

func TestPhotoReview(t *testing.T) {
	t.Run("SV-PHOTO-13 E36 and E37: the queue oldest first with the distance from the pin; accept publishes; reject needs a reason and deletes files and position; undo within 24 hours of an accept only; a non-reviewer is 403 [REQ-22]", func(t *testing.T) {
		h, rv := photoReviewHarness(t)
		a := rkAccount(h, alice)
		r := rkRep("plaques-1201", "plaques")
		rkPost(t, h, a, r, 201)
		k1 := uploadKey(t, h, a, 1, func(m map[string]any) { m["report"] = r.id() })
		h.Clock.Advance(time.Minute)
		k2 := uploadKey(t, h, a, 2)
		k3 := uploadKey(t, h, a, 3)

		for _, c := range [][2]string{{"GET", "/v1/review/photos"}, {"GET", "/v1/review/flags"}, {"POST", "/v1/review/photos/decisions"}} {
			if res := h.Do(c[0], c[1], a.Token, map[string]any{"key": k1, "decision": "accept"}); res.Status != 403 {
				t.Errorf("%s %s as a plain account: %d", c[0], c[1], res.Status)
			}
		}
		if n := h.SQLInt("SELECT count(*) FROM photos WHERE state <> 'pending'"); n != 0 {
			t.Fatal("a plain account decided")
		}

		q := h.Do("GET", "/v1/review/photos?limit=2", rv.Token, nil)
		if q.Status != 200 {
			t.Fatalf("queue %d %s", q.Status, q.Raw)
		}
		items := q.JSON()["photos"].([]any)
		first := items[0].(map[string]any)
		if len(items) != 2 || first["key"] != k1 || items[1].(map[string]any)["key"] != k2 || q.JSON()["pending"] != float64(3) || q.JSON()["next"] == nil {
			t.Fatalf("queue page 1: %s", q.Raw)
		}
		pos := first["pos"].(map[string]any)
		if first["visit"] != "found" || pos["distanceM"] != float64(18) || pos["bearing"] == nil || pos["accuracyM"] != float64(8) ||
			!regexp.MustCompile(`^[0-9a-f]{6}$`).MatchString(first["author"].(string)) || first["credit"] != "Ada L." || first["image"] != "/review/photos/"+k1+"/d" {
			t.Fatalf("queue item: %v", first)
		}
		if strings.Contains(string(q.Raw), alice) {
			t.Fatal("the queue holds the author's address")
		}
		q2 := h.Do("GET", "/v1/review/photos?cursor="+q.JSON()["next"].(string), rv.Token, nil).JSON()
		if l := q2["photos"].([]any); len(l) != 1 || l[0].(map[string]any)["key"] != k3 || l[0].(map[string]any)["visit"] != nil || q2["next"] != nil {
			t.Fatalf("queue page 2: %v", q2)
		}
		if res := h.Do("GET", "/v1/review/photos?cursor=x", rv.Token, nil); res.Status != 400 {
			t.Fatalf("bad cursor %d", res.Status)
		}

		if res := decidePhoto(t, h, rv, k1, "accept", ""); res["state"] != "accepted" {
			t.Fatalf("accept: %v", res)
		}
		if res := h.Do("GET", "/photos/"+k1+"-d.jpg", "", nil); res.Status != 200 {
			t.Fatalf("accepted photo not public: %d", res.Status)
		}
		for _, reason := range []string{"", "nope"} {
			if res := decidePhoto(t, h, rv, k2, "reject", reason); res["error"] != "bad_reason" {
				t.Fatalf("reject with reason %q: %v", reason, res)
			}
		}
		if filesOf(t, h, k2) != 2 {
			t.Fatal("a refused reject deleted files")
		}
		if res := decidePhoto(t, h, rv, k2, "reject", "blurry"); res["state"] != "rejected" || res["reason"] != "blurry" {
			t.Fatalf("reject: %v", res)
		}
		if filesOf(t, h, k2) != 0 || h.SQLInt("SELECT count(*) FROM photos WHERE key = ? AND pos_lat5 IS NULL AND disk_bytes = 0", k2) != 1 {
			t.Fatal("a rejected photo kept its files, position or disk")
		}
		own := h.Do("GET", "/v1/me/photos", a.Token, nil)
		if !strings.Contains(string(own.Raw), `"reason":"blurry"`) {
			t.Fatalf("the author does not see the reason: %s", own.Raw)
		}
		for _, c := range []struct{ key, decision, want string }{
			{k1, "reject", "not_pending"}, {k2, "accept", "not_pending"}, {k2, "undo", "cannot_undo"}, {k3, "undo", "cannot_undo"},
			{k3, "keep", "not_pending"}, {k3, "take_down", "not_pending"}, {k3, "publish", "bad_decision"}, {"AAAAAAAAAAAAAAAAAAAAAA", "accept", "not_found"},
		} {
			if res := decidePhoto(t, h, rv, c.key, c.decision, "rules"); res["error"] != c.want {
				t.Errorf("%s on %s: %v, want %s", c.decision, c.key, res, c.want)
			}
		}
		if res := h.Do("POST", "/v1/review/photos/decisions", rv.Token, map[string]any{"decision": "accept"}); res.Status != 400 {
			t.Fatalf("no key: %d", res.Status)
		}

		h.Clock.Advance(23 * time.Hour)
		if res := decidePhoto(t, h, rv, k1, "undo", ""); res["state"] != "pending" {
			t.Fatalf("undo within 24 hours: %v", res)
		}
		if res := h.Do("GET", "/photos/"+k1+"-d.jpg", "", nil); res.Status != 404 {
			t.Fatalf("undone photo still public: %d", res.Status)
		}
		decidePhoto(t, h, rv, k1, "accept", "")
		h.Clock.Advance(24*time.Hour + time.Second)
		if res := decidePhoto(t, h, rv, k1, "undo", ""); res["error"] != "cannot_undo" {
			t.Fatalf("undo after 24 hours: %v", res)
		}
	})

	t.Run("SV-PHOTO-13 the pages: /review/photos with the checklist above every photo and img-src 'self'; each photo from /review/photos/{key}/d under the session only; decisions by form with CSRF and origin checks; tabs on /review, with how many wait; other pages keep default-src 'none' [REQ-22]", func(t *testing.T) {
		h, _ := photoReviewHarness(t)
		a := rkAccount(h, alice)
		k1 := uploadKey(t, h, a, 1)
		k2 := uploadKey(t, h, a, 2)
		for _, p := range []string{"/review/photos", "/review/flags"} {
			if res := h.Do("GET", p, "", nil); res.Status != 303 || res.Header.Get("Location") != "/review/signin" {
				t.Fatalf("%s without a session: %d", p, res.Status)
			}
		}
		if res := h.Do("POST", "/review/photos/decide", "", nil, testutil.Form("key="+k1+"&decision=accept")); res.Status != 303 || res.Header.Get("Location") != "/review/signin" {
			t.Fatalf("form without a session: %d", res.Status)
		}
		if res := h.Do("GET", "/review/photos/"+k1+"/d", "", nil); res.Status != 404 {
			t.Fatalf("image without a session: %d", res.Status)
		}
		c := reviewSession(t, h, owner)
		main, csrf := pageCSRF(t, h, c)
		for _, want := range []string{`href="/review/photos"`, `href="/review/flags"`, webtext.Get("page.review.photo.to_flags"), `>Photos (2)</a>`} {
			if !strings.Contains(main, want) {
				t.Errorf("/review lacks %q", want)
			}
		}
		res := h.Do("GET", "/review/photos", "", nil, cookie(c))
		page := string(res.Raw)
		if res.Status != 200 || res.Header.Get("Content-Security-Policy") != web.PhotoPageCSP || !strings.Contains(web.PhotoPageCSP, "img-src 'self'") {
			t.Fatalf("photos page %d %q", res.Status, res.Header.Get("Content-Security-Policy"))
		}
		if strings.Count(page, webtext.Get("page.review.photo.check_place")) != 2 || strings.Count(page, "Internet Watch Foundation") != 2 {
			t.Error("the checklist is not above every photo")
		}
		for _, want := range []string{`src="/review/photos/` + k1 + `/d"`, `src="/review/photos/` + k2 + `/d"`, `name="reason"`, `value="blurry"`,
			webtext.Get("page.review.photo.no_visit"), "Credit: Ada L.", "geo:51.50744,-0.12772", "2 photos waiting"} {
			if !strings.Contains(page, want) {
				t.Errorf("photos page lacks %q", want)
			}
		}
		if strings.Contains(page, "<script") || regexp.MustCompile(`(src|href)="https?://`).MatchString(page) || strings.Contains(page, alice) {
			t.Fatal("photos page holds a script, an external resource or an address")
		}
		for _, p := range []string{"/review/suggestions", "/privacy", "/"} {
			if csp := h.Do("GET", p, "", nil, cookie(c)).Header.Get("Content-Security-Policy"); strings.Contains(csp, "img-src") || !strings.HasPrefix(csp, "default-src 'none'") {
				t.Errorf("%s: %q", p, csp)
			}
		}
		img := h.Do("GET", "/review/photos/"+k1+"/d", "", nil, cookie(c))
		if img.Status != 200 || img.Header.Get("Content-Type") != "image/jpeg" || img.Header.Get("Cache-Control") != "private, no-store" || !bytes.HasPrefix(img.Raw, []byte{0xff, 0xd8}) {
			t.Fatalf("image %d %v", img.Status, img.Header)
		}
		if res := h.Do("GET", "/review/photos/"+k1+"/x", "", nil, cookie(c)); res.Status != 404 {
			t.Fatalf("another size %d", res.Status)
		}

		form := "key=" + k1 + "&decision=accept&back=photos"
		if res := h.Do("POST", "/review/photos/decide", "", nil, cookie(c), testutil.Form(form)); res.Status != 403 {
			t.Fatalf("no csrf: %d", res.Status)
		}
		if res := h.Do("POST", "/review/photos/decide", "", nil, cookie(c), testutil.Form(form+"&csrf="+csrf), testutil.Header("Origin", "https://evil.example")); res.Status != 403 {
			t.Fatalf("other origin: %d", res.Status)
		}
		if n := h.SQLInt("SELECT count(*) FROM photos WHERE state <> 'pending'"); n != 0 {
			t.Fatal("a refused form decided")
		}
		res = h.Do("POST", "/review/photos/decide", "", nil, cookie(c), testutil.Form(form+"&csrf="+csrf), testutil.Header("Origin", testutil.PublicURL))
		if res.Status != 303 || res.Header.Get("Location") != "/review/photos?done=saved" {
			t.Fatalf("accept by form: %d %v", res.Status, res.Header.Get("Location"))
		}
		res = h.Do("POST", "/review/photos/decide", "", nil, cookie(c), testutil.Form("key="+k2+"&decision=reject&reason=&back=photos&csrf="+csrf))
		if res.Header.Get("Location") != "/review/photos?done=bad_reason" {
			t.Fatalf("reject without a reason: %v", res.Header.Get("Location"))
		}
		page = string(h.Do("GET", "/review/photos?done=bad_reason", "", nil, cookie(c)).Raw)
		if !strings.Contains(page, "Choose why the photo is not used") || !strings.Contains(page, `value="undo"`) || !strings.Contains(page, "Photo at Blue plaque, Ada Lovelace: accepted") {
			t.Fatalf("the page does not say the result or offer the undo:\n%s", page)
		}
		if res := h.Do("GET", "/review/photos/"+k1+"/t", "", nil, cookie(c)); res.Status != 200 {
			t.Fatalf("thumb of an accepted photo: %d", res.Status)
		}
		h.Do("POST", "/review/photos/decide", "", nil, cookie(c), testutil.Form("key="+k2+"&decision=reject&reason=people&back=photos&csrf="+csrf))
		if res := h.Do("GET", "/review/photos/"+k2+"/d", "", nil, cookie(c)); res.Status != 404 {
			t.Fatalf("image of a rejected photo: %d", res.Status)
		}
		page = string(h.Do("GET", "/review/photos", "", nil, cookie(c)).Raw)
		if !strings.Contains(page, webtext.Get("page.review.photo.empty")) {
			t.Fatal("an empty queue does not say so")
		}
		res = h.Do("POST", "/review/mute", "", nil, cookie(c), testutil.Form("author=000000&back=flags&csrf="+csrf))
		if res.Header.Get("Location") != "/review/flags" {
			t.Fatalf("mute from the reported photos page goes to %v", res.Header.Get("Location"))
		}
	})

	t.Run("SV-PHOTO-13 mute: the queue leaves a muted author out and their accepted photos leave E33 and E35 at once; nothing is told to the author; unmute restores [REQ-22]", func(t *testing.T) {
		h, rv := photoReviewHarness(t)
		m := rkAccount(h, "mallory@example.org")
		b := rkAccount(h, bob)
		km1 := uploadKey(t, h, m, 1)
		km2 := uploadKey(t, h, m, 2)
		kb := uploadKey(t, h, b, 3)
		decidePhoto(t, h, rv, km1, "accept", "")
		handle := ""
		for _, it := range h.Do("GET", "/v1/review/photos", rv.Token, nil).JSON()["photos"].([]any) {
			if it.(map[string]any)["key"] == km2 {
				handle = it.(map[string]any)["author"].(string)
			}
		}
		if res := h.Do("POST", "/v1/review/mute", rv.Token, map[string]any{"author": handle}); res.Status != 200 {
			t.Fatalf("mute %d %s", res.Status, res.Raw)
		}
		q := h.Do("GET", "/v1/review/photos", rv.Token, nil).JSON()
		if l := q["photos"].([]any); len(l) != 1 || l[0].(map[string]any)["key"] != kb || q["pending"] != float64(1) {
			t.Fatalf("muted author in the queue: %v", q)
		}
		if res := h.Do("GET", "/photos/"+km1+"-t.jpg", "", nil); res.Status != 404 {
			t.Fatalf("muted author's photo public: %d", res.Status)
		}
		if res := h.Do("GET", "/v1/me/photos", m.Token, nil); !strings.Contains(string(res.Raw), `"state":"accepted"`) || strings.Contains(string(res.Raw), "mute") {
			t.Fatalf("the author's own view changed: %s", res.Raw)
		}
		h.Do("POST", "/v1/review/unmute", rv.Token, map[string]any{"author": handle})
		if res := h.Do("GET", "/photos/"+km1+"-t.jpg", "", nil); res.Status != 200 {
			t.Fatalf("unmuted: %d", res.Status)
		}
		if q := h.Do("GET", "/v1/review/photos", rv.Token, nil).JSON(); q["pending"] != float64(2) {
			t.Fatalf("unmuted queue %v", q["pending"])
		}
	})

	t.Run("SV-PHOTO-13 the space line, and from 80 per cent of PHOTO_BUDGET_MB the warning on the photo pages and on /review [REQ-22]", func(t *testing.T) {
		h, rv := photoReviewHarness(t, map[string]string{"PHOTO_BUDGET_MB": "1000"})
		a := rkAccount(h, alice)
		k := uploadKey(t, h, a, 1)
		c := reviewSession(t, h, owner)
		low := webtext.Format("page.review.photo.space_low", "budget", "1000")
		page := string(h.Do("GET", "/review/photos", "", nil, cookie(c)).Raw)
		if !strings.Contains(page, webtext.Format("page.review.photo.space", "used", "0", "budget", "1000")) || strings.Contains(page, low) {
			t.Fatalf("space line:\n%s", page)
		}
		h.MustExec("UPDATE photos SET disk_bytes = ? WHERE key = ?", 800<<20, k)
		for _, p := range []string{"/review/photos", "/review/flags", "/review"} {
			if page := string(h.Do("GET", p, "", nil, cookie(c)).Raw); !strings.Contains(page, low) {
				t.Errorf("%s: no warning at 80 per cent", p)
			}
		}
		if s := h.Do("GET", "/v1/review/photos", rv.Token, nil).JSON()["space"].(map[string]any); s["usedMB"] != float64(800) || s["budgetMB"] != float64(1000) {
			t.Fatalf("E36 space %v", s)
		}
	})

	t.Run("SV-PHOTO-16 deleting an account deletes every photo of it, accepted ones too, their files, and the reports of photos its devices made; another account's photos stay [REQ-22, REQ-14]", func(t *testing.T) {
		h, rv := photoReviewHarness(t)
		a := rkAccount(h, alice)
		b := rkAccount(h, bob)
		ka1 := uploadKey(t, h, a, 1)
		ka2 := uploadKey(t, h, a, 2)
		ka3 := uploadKey(t, h, a, 3)
		kb := uploadKey(t, h, b, 4)
		decidePhoto(t, h, rv, ka1, "accept", "")
		decidePhoto(t, h, rv, ka3, "reject", "copy")
		decidePhoto(t, h, rv, kb, "accept", "")
		flagPhoto(h, kb, a.ID, h.Clock.Now())
		flagPhoto(h, ka1, b.ID, h.Clock.Now())
		if res := h.Do("GET", "/photos/"+ka1+"-d.jpg", "", nil); res.Status != 200 {
			t.Fatal("not public before")
		}
		h.Do("POST", "/v1/me/deletion", a.Token, nil)
		code, _ := deletionMail(t, h)
		res := h.Do("POST", "/v1/me/delete", a.Token, map[string]string{"code": code})
		if res.Status != 200 || strings.Contains(string(res.Raw), "photo") {
			t.Fatalf("delete: %d %s", res.Status, res.Raw)
		}
		if n := h.SQLInt("SELECT count(*) FROM photos WHERE key IN (?, ?, ?)", ka1, ka2, ka3); n != 0 {
			t.Fatalf("%d photo rows of the account left", n)
		}
		if filesOf(t, h, ka1)+filesOf(t, h, ka2) != 0 {
			t.Fatal("files of the account's photos left")
		}
		if n := h.SQLInt("SELECT count(*) FROM photo_flags"); n != 0 {
			t.Fatalf("%d reports left: its device's report and the report of its photo must both go", n)
		}
		if res := h.Do("GET", "/photos/"+ka1+"-d.jpg", "", nil); res.Status != 404 {
			t.Fatal("deleted account's photo still public")
		}
		if res := h.Do("GET", "/photos/"+kb+"-d.jpg", "", nil); res.Status != 200 || filesOf(t, h, kb) != 2 {
			t.Fatal("another account's photo was touched")
		}
	})

	t.Run("SV-PHOTO-17 the prune: a photo pending 90 days becomes expired with its files and position gone; orphan files and stale temporary files over an hour old go, younger ones stay [REQ-22]", func(t *testing.T) {
		h, rv := photoReviewHarness(t)
		a := rkAccount(h, alice)
		old := uploadKey(t, h, a, 1)
		h.Clock.Advance(89 * 24 * time.Hour)
		young := uploadKey(t, h, a, 2)
		acc := uploadKey(t, h, a, 3)
		decidePhoto(t, h, rv, acc, "accept", "")
		files := filepath.Join(photoDir(h), "files")
		tmp := filepath.Join(photoDir(h), "tmp")
		past := time.Now().Add(-2 * time.Hour)
		for _, f := range []string{filepath.Join(files, "AAAAAAAAAAAAAAAAAAAAAA-d.jpg"), filepath.Join(files, ".w-123"), filepath.Join(tmp, "up-1")} {
			os.WriteFile(f, []byte("x"), 0o600)
			os.Chtimes(f, past, past)
		}
		fresh := filepath.Join(files, "BBBBBBBBBBBBBBBBBBBBBB-d.jpg")
		os.WriteFile(fresh, []byte("x"), 0o600)
		for _, k := range []string{old, young, acc} {
			p := filepath.Join(files, k+"-d.jpg")
			os.Chtimes(p, past, past)
		}
		h.Clock.Advance(24*time.Hour + time.Minute)
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if n := h.SQLInt("SELECT count(*) FROM photos WHERE key = ? AND state = 'expired' AND pos_lat5 IS NULL AND disk_bytes = 0 AND decided_at IS NOT NULL", old); n != 1 {
			t.Fatal("a photo pending 90 days is not expired with its position cleared")
		}
		if filesOf(t, h, old) != 0 || filesOf(t, h, young) != 2 || filesOf(t, h, acc) != 2 {
			t.Fatalf("files: old %d young %d accepted %d", filesOf(t, h, old), filesOf(t, h, young), filesOf(t, h, acc))
		}
		if h.SQLInt("SELECT count(*) FROM photos WHERE state = 'pending'") != 1 {
			t.Fatal("a younger pending photo was expired")
		}
		left := strings.Join(dirFiles(t, files), " ")
		if strings.Contains(left, "AAAA") || strings.Contains(left, ".w-") || !strings.Contains(left, "BBBB") {
			t.Fatalf("orphans: %s", left)
		}
		if l := dirFiles(t, tmp); len(l) != 0 {
			t.Fatalf("temporary files left: %v", l)
		}
		if res := h.Do("GET", "/v1/me/photos", a.Token, nil); !strings.Contains(string(res.Raw), `"state":"expired"`) {
			t.Fatalf("the author does not see the expiry: %s", res.Raw)
		}
	})

	t.Run("SV-PHOTO-18 E19 lists every own photo with state, reason, position, credit, licence and agreement, and the address of accepted ones; the corrections export is byte-identical with and without photos [REQ-22, REQ-14]", func(t *testing.T) {
		h, rv := photoReviewHarness(t)
		a := rkAccount(h, alice)
		b := rkAccount(h, bob)
		rep := rkRep("plaques-1201", "plaques").with("details", []any{map[string]any{"field": "name", "text": "Ada plaque"}})
		rkPost(t, h, a, rep, 201)
		q := queueOf(t, h, rv, "")
		decide(t, h, rv, dec(rep.id(), q["items"].([]any)[0].(map[string]any)["part"].(string), "accept"))
		h.Clock.Advance(time.Minute)
		exportOf := func() []byte {
			var out bytes.Buffer
			if _, err := export.Run(t.Context(), h.DB, h.Clock.Now(), export.Options{Site: testutil.PublicURL, DryRun: true}, &out); err != nil {
				t.Fatal(err)
			}
			return out.Bytes()
		}
		before := exportOf()

		k1 := uploadKey(t, h, a, 1)
		k2 := uploadKey(t, h, a, 2)
		uploadKey(t, h, b, 3)
		decidePhoto(t, h, rv, k1, "accept", "")
		decidePhoto(t, h, rv, k2, "reject", "people")
		if after := exportOf(); !bytes.Equal(before, after) || len(before) == 0 {
			t.Fatalf("the corrections export changed with photos:\n%s\n%s", before, after)
		}

		res := h.Do("GET", "/v1/me/export", a.Token, nil)
		var m map[string]any
		if res.Status != 200 || json.Unmarshal(res.Raw, &m) != nil {
			t.Fatalf("export %d", res.Status)
		}
		photos, _ := m["photos"].([]any)
		if len(photos) != 2 {
			t.Fatalf("%d photos in the export", len(photos))
		}
		p1, p2 := photos[0].(map[string]any), photos[1].(map[string]any)
		ag := p1["agreement"].(map[string]any)
		if p1["key"] != k1 || p1["state"] != "accepted" || p1["url"] != testutil.PublicURL+"/photos/"+k1+"-d.jpg" || p1["credit"] != "Ada L." ||
			p1["licence"] != "CC-BY-SA-4.0" || ag["version"] != float64(1) || ag["at"] == "" || p1["pos"].(map[string]any)["accuracyM"] != float64(8) {
			t.Fatalf("accepted photo: %v", p1)
		}
		if p2["state"] != "rejected" || p2["reason"] != "people" || p2["pos"] != nil || p2["url"] != nil {
			t.Fatalf("rejected photo: %v", p2)
		}
		if strings.Contains(string(res.Raw), fmt.Sprint(photoID(3))) {
			t.Fatal("another account's photo in the export")
		}
		// An account with no photo still has the key while photos are on.
		if res := h.Do("GET", "/v1/me/export", rv.Token, nil); !strings.Contains(string(res.Raw), `"photos":[]`) {
			t.Fatalf("no photos key: %s", res.Raw)
		}
	})
}

// noticeIntro is the paragraph of a notice that holds the counts, in the catalogue's words.
func noticeIntro(c mail.NoticeCounts) string {
	return strings.Split(mail.ReviewNotice("x@example.org", "https://x.example/review", c).Text, "\n\n")[2]
}

func TestPhotoReviewNotice(t *testing.T) {
	t.Run("SV-PHOTO-15 the review notice counts new photos and newly reported photos as two kinds of their own, once, never as a reminder; a muted author's photo brings none [REQ-22][REQ-10]", func(t *testing.T) {
		h, rv := noticeHarness(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1"}))
		a := rkAccount(h, alice)
		check(t, h)
		wantNotices(t, h, 0, "nothing waits")
		k1 := uploadKey(t, h, a, 1)
		check(t, h)
		got := notices(h)
		wantNotices(t, h, 2, "a new photo")
		if got[0].Subject != webtext.Plural("mail.notice.subject", 1) || !strings.Contains(got[0].Text, noticeIntro(mail.NoticeCounts{NewPhotos: 1, Photos: 1})) ||
			!strings.Contains(got[0].Text, webtext.Plural("mail.notice.photos", 1)) {
			t.Fatalf("a photo:\n%s\n%s", got[0].Subject, got[0].Text)
		}
		h.Clock.Advance(10 * time.Minute)
		k2 := uploadKey(t, h, a, 2)
		check(t, h)
		wantNotices(t, h, 2, "within the hour")
		h.Clock.Advance(time.Hour)
		check(t, h)
		wantNotices(t, h, 4, "an hour later")
		if !strings.Contains(notices(h)[3].Text, noticeIntro(mail.NoticeCounts{NewPhotos: 1, Photos: 2})) {
			t.Fatalf("second photo:\n%s", notices(h)[3].Text)
		}

		decidePhoto(t, h, rv, k1, "accept", "")
		decidePhoto(t, h, rv, k2, "accept", "")
		for i := 0; i < 3; i++ {
			h.Clock.Advance(2 * time.Hour)
			check(t, h)
		}
		wantNotices(t, h, 4, "decisions bring no notice, and nothing new is no reminder")

		flagPhoto(h, k1, "dev-1", h.Clock.Now())
		flagPhoto(h, k1, "dev-2", h.Clock.Now())
		check(t, h)
		wantNotices(t, h, 6, "a reported photo")
		if !strings.Contains(notices(h)[5].Text, noticeIntro(mail.NoticeCounts{NewFlags: 1, Flags: 1})) {
			t.Fatalf("reported photo:\n%s", notices(h)[5].Text)
		}

		// Three kinds new at once are listed by mail.notice.list; the photo of a muted author is not counted.
		m := rkAccount(h, "mallory@example.org")
		km := uploadKey(t, h, m, 9)
		handle := ""
		for _, it := range h.Do("GET", "/v1/review/photos", rv.Token, nil).JSON()["photos"].([]any) {
			if it.(map[string]any)["key"] == km {
				handle = it.(map[string]any)["author"].(string)
			}
		}
		h.Do("POST", "/v1/review/mute", rv.Token, map[string]any{"author": handle})
		h.Clock.Advance(time.Hour)
		check(t, h)
		wantNotices(t, h, 6, "a muted author's photo")
		rkPost(t, h, a, noteRep("plaques-1202"), 201)
		uploadKey(t, h, a, 3)
		flagPhoto(h, k2, "dev-3", h.Clock.Now())
		check(t, h)
		wantNotices(t, h, 8, "three kinds")
		want := webtext.Format("mail.notice.list", "items", webtext.Plural("mail.notice.items", 1)+", "+webtext.Plural("mail.notice.photos", 1),
			"last", webtext.Plural("mail.notice.flags", 1))
		last := strings.Join(strings.Fields(notices(h)[7].Text), " ")
		if notices(h)[7].Subject != webtext.Plural("mail.notice.subject", 3) || !strings.Contains(last, want) ||
			!strings.Contains(last, webtext.Plural("mail.notice.flags", 2)) {
			t.Fatalf("three kinds:\n%s\n%s", notices(h)[7].Subject, notices(h)[7].Text)
		}
		for _, k := range []string{"review_notice_photo_seq", "review_notice_flag_seq"} {
			if h.SQLInt("SELECT count(*) FROM meta WHERE key = ?", k) != 1 {
				t.Errorf("no meta row %s", k)
			}
		}
		for _, m := range notices(h) {
			if strings.Contains(m.Text, "Ada L.") || strings.Contains(m.Text, "Rude words") || strings.Contains(m.Text, k1) {
				t.Fatal("a notice holds a credit, a report's words or a key")
			}
		}
	})
}

// flagBy sends E34 from a device.
func flagBy(h *testutil.Harness, d testutil.Device, key string, body map[string]any) *testutil.Response {
	h.T.Helper()
	return h.Do("POST", "/v1/photos/"+key+"/flags", d.Token, body)
}

func TestPhotoFlags(t *testing.T) {
	t.Run("SV-PHOTO-14 E34: any device reports an accepted photo once; devices of three accounts hide it until decided; keep shows it again and undo reopens; take down deletes its files; the rules of the body; 10 an hour per device [REQ-22]", func(t *testing.T) {
		h, rv := photoReviewHarness(t)
		a := rkAccount(h, alice)
		k := uploadKey(t, h, a, 1)
		pending := uploadKey(t, h, a, 2)
		decidePhoto(t, h, rv, k, "accept", "")
		var d []testutil.Device
		for i := 1; i <= 5; i++ {
			d = append(d, h.NewDeviceFrom(fmt.Sprintf("192.0.2.%d:1234", i)))
		}
		// d[0] and d[1] are signed in to accounts of their own: with the author's they make the three accounts that
		// hide a photo (package hiding).
		h.SignIn(d[0], "r1@example.org")
		h.SignIn(d[1], "r2@example.org")
		offensive := map[string]any{"reason": "offensive", "note": "  Rude words on the sign.  "}

		if res := h.Do("POST", "/v1/photos/"+k+"/flags", "", offensive); res.Status != 401 {
			t.Fatalf("no device: %d", res.Status)
		}
		for name, key := range map[string]string{"pending": pending, "unknown": "AAAAAAAAAAAAAAAAAAAAAA", "malformed": "x"} {
			if res := flagBy(h, d[0], key, offensive); res.Status != 404 {
				t.Errorf("%s: %d", name, res.Status)
			}
		}
		for _, c := range []struct {
			body   map[string]any
			status int
			field  string
		}{
			{map[string]any{}, 400, "reason"}, {map[string]any{"reason": "ugly"}, 422, "reason"},
			{map[string]any{"reason": "other", "note": strings.Repeat("é", 301)}, 422, "note"},
			{map[string]any{"reason": "other", "note": "a\u202eb"}, 422, "note"},
		} {
			if res := flagBy(h, d[0], k, c.body); res.Status != c.status || res.Str("field") != c.field {
				t.Errorf("%v: %d %s", c.body, res.Status, res.Raw)
			}
		}
		if res := flagBy(h, d[0], k, offensive); res.Status != 200 || res.JSON()["ok"] != true {
			t.Fatalf("report: %d %s", res.Status, res.Raw)
		}
		if res := flagBy(h, d[0], k, map[string]any{"reason": "copy"}); res.Status != 200 {
			t.Fatalf("repeat: %d", res.Status)
		}
		if n := h.SQLInt("SELECT count(*) FROM photo_flags WHERE reason = 'offensive' AND note = 'Rude words on the sign.'"); n != 1 ||
			h.SQLInt("SELECT count(*) FROM photo_flags") != 1 {
			t.Fatal("a repeat changed the report, or the note was not kept trimmed")
		}
		flagBy(h, a, k, map[string]any{"reason": "wrong_place"}) // a signed-in device, the author's own included
		if res := h.Do("GET", "/photos/"+k+"-t.jpg", "", nil); res.Status != 200 {
			t.Fatal("hidden after two devices")
		}
		flagBy(h, d[1], k, map[string]any{"reason": "person"})
		if res := h.Do("GET", "/photos/"+k+"-t.jpg", "", nil); res.Status != 404 {
			t.Fatal("not hidden after three devices")
		}
		if res := h.Do("GET", "/v1/places/plaques-1201/photos", d[4].Token, nil); strings.Contains(string(res.Raw), k) {
			t.Fatal("a hidden photo is listed on its place")
		}
		fl := h.Do("GET", "/v1/review/flags", rv.Token, nil).JSON()["flags"].([]any)
		if len(fl) != 1 {
			t.Fatalf("%d flagged photos", len(fl))
		}
		f := fl[0].(map[string]any)
		if f["key"] != k || f["devices"] != float64(3) || f["hidden"] != true || fmt.Sprint(f["reasons"]) != "[person offensive wrong_place]" ||
			fmt.Sprint(f["notes"]) != "[Rude words on the sign.]" {
			t.Fatalf("flags: %v", f)
		}
		c := reviewSession(t, h, owner)
		page := string(h.Do("GET", "/review/flags", "", nil, cookie(c)).Raw)
		for _, want := range []string{`src="/review/photos/` + k + `/d"`, `value="keep"`, `value="take_down"`, webtext.Get("page.review.photo.hidden"),
			"Reported by 3 phones", "Note with a report: Rude words on the sign.", "1 reported photo waiting for a decision."} {
			if !strings.Contains(page, want) {
				t.Errorf("flags page lacks %q", want)
			}
		}

		if res := decidePhoto(t, h, rv, k, "keep", ""); res["state"] != "accepted" || res["hidden"] != false {
			t.Fatalf("keep: %v", res)
		}
		if res := h.Do("GET", "/photos/"+k+"-t.jpg", "", nil); res.Status != 200 {
			t.Fatal("kept photo not shown again")
		}
		if l := h.Do("GET", "/v1/review/flags", rv.Token, nil).JSON()["flags"].([]any); len(l) != 0 {
			t.Fatal("kept reports still open")
		}
		flagBy(h, d[2], k, map[string]any{"reason": "other"})
		if res := h.Do("GET", "/photos/"+k+"-t.jpg", "", nil); res.Status != 200 {
			t.Fatal("hidden by one new report after a keep")
		}
		if res := decidePhoto(t, h, rv, k, "undo", ""); res["state"] != "accepted" || res["hidden"] != true {
			t.Fatalf("undo of the keep: %v", res)
		}
		if n := h.SQLInt("SELECT count(*) FROM photo_flags WHERE state = 'open'"); n != 4 {
			t.Fatalf("%d open reports after the undo", n)
		}
		if res := decidePhoto(t, h, rv, k, "take_down", ""); res["state"] != "taken_down" {
			t.Fatalf("take down: %v", res)
		}
		if filesOf(t, h, k) != 0 || h.SQLInt("SELECT count(*) FROM photo_flags WHERE state = 'taken_down'") != 4 ||
			h.SQLInt("SELECT count(*) FROM photos WHERE key = ? AND pos_lat5 IS NULL AND disk_bytes = 0", k) != 1 {
			t.Fatal("take down kept files, position or open reports")
		}
		if res := decidePhoto(t, h, rv, k, "undo", ""); res["error"] != "cannot_undo" {
			t.Fatalf("undo of a take-down: %v", res)
		}
		if res := h.Do("GET", "/v1/me/photos", a.Token, nil); !strings.Contains(string(res.Raw), `"state":"taken_down"`) {
			t.Fatalf("the author does not see the take-down: %s", res.Raw)
		}
		if res := flagBy(h, d[3], k, offensive); res.Status != 404 {
			t.Fatalf("report of a taken-down photo: %d", res.Status)
		}

		// flag_device: 10 an hour per device (a repeat counts), then 429; another device is not held back.
		k2 := uploadKey(t, h, a, 3)
		decidePhoto(t, h, rv, k2, "accept", "")
		for i := 0; i < 9; i++ { // d[3]'s report above was its first
			if res := flagBy(h, d[3], k2, offensive); res.Status != 200 {
				t.Fatalf("report %d: %d", i+2, res.Status)
			}
		}
		if res := flagBy(h, d[3], k2, offensive); res.Status != 429 || res.Header.Get("Retry-After") == "" {
			t.Fatalf("eleventh: %d", res.Status)
		}
		if res := flagBy(h, d[4], k2, offensive); res.Status != 200 {
			t.Fatalf("another device: %d", res.Status)
		}
	})

	t.Run("SV-PHOTO-14 the prune deletes reports of photos 180 days after they were decided, and keeps open ones [REQ-22]", func(t *testing.T) {
		h, rv := photoReviewHarness(t)
		a := rkAccount(h, alice)
		k := uploadKey(t, h, a, 1)
		k2 := uploadKey(t, h, a, 2)
		decidePhoto(t, h, rv, k, "accept", "")
		decidePhoto(t, h, rv, k2, "accept", "")
		flagPhoto(h, k, "dev-1", h.Clock.Now())
		decidePhoto(t, h, rv, k, "keep", "")
		flagPhoto(h, k2, "dev-1", h.Clock.Now())
		h.Clock.Advance(181 * 24 * time.Hour)
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		if h.SQLInt("SELECT count(*) FROM photo_flags WHERE state = 'kept'") != 0 || h.SQLInt("SELECT count(*) FROM photo_flags WHERE state = 'open'") != 1 {
			t.Fatal("the prune of reports")
		}
	})

	t.Run("SV-PHOTO-14 /rules: the rules for photos for anybody, with the owner's contact, under the pages' headers; 404 while photos are off [REQ-22]", func(t *testing.T) {
		h, _ := photoReviewHarness(t, map[string]string{"OWNER_CONTACT_EMAIL": "rocks@example.org"})
		res := h.Do("GET", "/rules", "", nil)
		page := string(res.Raw)
		if res.Status != 200 || !strings.HasPrefix(res.Header.Get("Content-Security-Policy"), "default-src 'none'") {
			t.Fatalf("rules %d %v", res.Status, res.Header)
		}
		for _, k := range []string{"title", "own", "place", "people", "private", "content", "name", "enforce"} {
			if !strings.Contains(page, html.EscapeString(webtext.Get("page.rules."+k))) {
				t.Errorf("rules page lacks page.rules.%s", k)
			}
		}
		if !strings.Contains(page, html.EscapeString(webtext.Format("page.rules.report", "contact", "rocks@example.org"))) {
			t.Error("rules page lacks the contact")
		}
		off := testutil.New(t)
		if res := off.Do("GET", "/rules", "", nil); res.Status != 404 {
			t.Fatalf("off: /rules %d", res.Status)
		}
	})
}

func TestPhotoReviewOff(t *testing.T) {
	t.Run("SV-PHOTO-03 with PHOTOS_ENABLED empty the review of photos does not exist: its routes are 404, /review has no photo tabs, the notice counts no photos and writes no photo state, the export adds nothing new, the prune still keeps the notice's promises and makes no folder [REQ-22]", func(t *testing.T) {
		h, rv := noticeHarness(t)
		a := rkAccount(h, alice)
		for _, c := range [][2]string{{"GET", "/v1/review/photos"}, {"GET", "/v1/review/flags"}, {"POST", "/v1/review/photos/decisions"},
			{"GET", "/review/photos"}, {"GET", "/review/flags"}, {"POST", "/review/photos/decide"}, {"GET", "/review/photos/AAAAAAAAAAAAAAAAAAAAAA/d"},
			{"POST", "/v1/photos/AAAAAAAAAAAAAAAAAAAAAA/flags"}, {"GET", "/rules"}} {
			if res := h.Do(c[0], c[1], rv.Token, map[string]any{}); res.Status != 404 {
				t.Errorf("off: %s %s %d", c[0], c[1], res.Status)
			}
		}
		c := reviewSession(t, h, owner)
		page, _ := pageCSRF(t, h, c)
		if strings.Contains(page, "/review/photos") || strings.Contains(page, "/review/flags") || strings.Contains(page, webtext.Get("page.review.photo.to_flags")) {
			t.Fatal("off: /review shows photo tabs")
		}
		if !strings.Contains(page, `<p><a href="/review/suggestions">`+webtext.Get("page.review.to_suggestions")+"</a></p>\n") {
			t.Fatal("off: the line of links on /review changed")
		}

		// Rows left from a time photos were on (a pending one 100 days old, in the queue's terms new) count for nothing.
		seedPhotos(h, alice, "pending", 1, "", h.Clock.Now().Add(-100*24*time.Hour))
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		check(t, h)
		got := notices(h)
		if len(got) != 2 || !strings.Contains(got[0].Text, noticeIntro(mail.NoticeCounts{NewItems: 1, Items: 1})) {
			t.Fatalf("off: the notice %v", got)
		}
		if n := h.SQLInt("SELECT count(*) FROM meta WHERE key IN ('review_notice_photo_seq', 'review_notice_flag_seq')"); n != 0 {
			t.Fatal("off: the notice wrote photo state")
		}
		if err := h.Server.Prune(context.Background()); err != nil {
			t.Fatal(err)
		}
		// The prune runs whatever the switch says (finding P6 of the review of 10 December 2026): a row left from a time
		// photos were on expires as the notice promises, and no folder is made for it.
		if n := h.SQLInt("SELECT count(*) FROM photos WHERE state = 'expired'"); n != 1 {
			t.Fatal("off: the prune did not expire a photo waiting 100 days")
		}
		if _, err := os.Stat(h.Cfg.PhotoDir); !os.IsNotExist(err) {
			t.Fatal("off: the prune made the photo folder")
		}
		// The download has no photos key for an account without photos, and lists held rows for one with them.
		if res := h.Do("GET", "/v1/me/export", rv.Token, nil); strings.Contains(string(res.Raw), `"photos"`) {
			t.Fatalf("off: export of an account without photos: %s", res.Raw)
		}
		if res := h.Do("GET", "/v1/me/export", a.Token, nil); !strings.Contains(string(res.Raw), `"photos":[{`) {
			t.Fatalf("off: held photos left out of the export: %s", res.Raw)
		}
	})
}
