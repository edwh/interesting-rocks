package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/mail"
	"interestingrocks/internal/testutil"
)

var (
	codeRE       = regexp.MustCompile(`\b(\d{6})\b`)
	deleteLinkRE = regexp.MustCompile(`/account/delete/confirm\?t=([A-Za-z0-9_-]+)`)
)

// deletionMail returns the code and link token of the newest deletion mail.
func deletionMail(t *testing.T, h *testutil.Harness) (code, link string) {
	t.Helper()
	m := h.Mail.Last()
	if m.Kind != mail.KindDeletion {
		t.Fatalf("last mail is %q", m.Kind)
	}
	c, l := codeRE.FindStringSubmatch(m.Text), deleteLinkRE.FindStringSubmatch(m.Text)
	if c == nil || l == nil {
		t.Fatalf("no code or link in %q", m.Text)
	}
	return c[1], l[1]
}

// waitMail polls, with a deadline, until the fake mailer holds n messages (the web form sends from a queue).
func waitMail(t *testing.T, h *testutil.Harness, n int) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for h.Mail.Count() < n {
		if time.Now().After(deadline) {
			t.Fatalf("%d mails, want %d", h.Mail.Count(), n)
		}
		time.Sleep(2 * time.Millisecond)
	}
}

func TestExportAPI(t *testing.T) {
	t.Run("SV-PRIV-30 GET /v1/me/export is an attachment, never cached, holding the account's data; 5 an hour [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, "alice@example.org")
		h.Do("POST", "/v1/suggestions", d.Token, suggestion(sugID(h, 1)))
		r := h.Do("GET", "/v1/me/export", d.Token, nil)
		if r.Status != 200 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if r.Header.Get("Content-Type") != "application/json" || r.Header.Get("Content-Disposition") != `attachment; filename="interesting-rocks-data.json"` || r.Header.Get("Cache-Control") != "no-store" {
			t.Fatalf("%v", r.Header)
		}
		var m map[string]any
		if err := json.Unmarshal(r.Raw, &m); err != nil {
			t.Fatal(err)
		}
		if m["format"] != "interesting-rocks-export-1" || m["account"].(map[string]any)["email"] != "alice@example.org" {
			t.Fatalf("%s", r.Raw)
		}
		if devs := m["devices"].([]any); len(devs) != 1 || devs[0].(map[string]any)["id"] != d.ID {
			t.Fatalf("%s", r.Raw)
		}
		if s := m["suggestions"].([]any); len(s) != 1 {
			t.Fatalf("%s", r.Raw)
		}
		for i := 0; i < 4; i++ {
			h.Do("GET", "/v1/me/export", d.Token, nil)
		}
		if r := h.Do("GET", "/v1/me/export", d.Token, nil); r.Status != 429 || r.Header.Get("Content-Disposition") != "" {
			t.Fatalf("sixth export in an hour: %d %v", r.Status, r.Header)
		}
	})

	t.Run("SV-PRIV-31 TestExport_DeletedAccountGets401or403: an anonymous device is 403, a deleted account's token 401 [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		if r := h.Do("GET", "/v1/me/export", d.Token, nil); r.Status != 403 {
			t.Fatalf("%d", r.Status)
		}
		h.SignIn(d, "alice@example.org")
		h.Do("POST", "/v1/me/deletion", d.Token, nil)
		code, _ := deletionMail(t, h)
		if r := h.Do("POST", "/v1/me/delete", d.Token, map[string]string{"code": code}); r.Status != 200 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if r := h.Do("GET", "/v1/me/export", d.Token, nil); r.Status != 401 || r.Str("error") != "invalid_token" {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
	})
}

func TestDeleteAPI(t *testing.T) {
	t.Run("SV-PRIV-32 TestDelete_RequestNeedsSignIn: asking for and confirming a deletion need a signed-in account [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		for _, p := range []string{"/v1/me/deletion", "/v1/me/delete"} {
			var body any
			if p == "/v1/me/delete" {
				body = map[string]string{"code": "123456"}
			}
			if r := h.Do("POST", p, "", body); r.Status != 401 {
				t.Fatalf("%s no bearer: %d", p, r.Status)
			}
			if r := h.Do("POST", p, d.Token, body); r.Status != 403 || r.Str("error") != "not_signed_in" {
				t.Fatalf("%s anonymous: %d %s", p, r.Status, r.Raw)
			}
		}
		if h.Mail.Count() != 0 {
			t.Fatal("mail sent")
		}
	})

	t.Run("SV-PRIV-33 TestDelete_InAppWithCode and TestDelete_TokensDeadAfterwards: the mailed code deletes, counts are answered, every device of the account is 401 afterwards [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		a1, a2, b := h.NewDevice(), h.NewDevice(), h.NewDevice()
		h.SignIn(a1, "alice@example.org")
		h.SignIn(a2, "alice@example.org")
		h.SignIn(b, "bob@example.org")
		h.Do("POST", "/v1/suggestions", a1.Token, suggestion(sugID(h, 1)))
		r := h.Do("POST", "/v1/me/deletion", a1.Token, nil)
		if r.Status != 200 || r.JSON()["sent"] != true || r.Str("expiresAt") != h.Clock.Now().Add(30*time.Minute).UTC().Format("2006-01-02T15:04:05Z") {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if m := h.Mail.Last(); m.To != "alice@example.org" {
			t.Fatalf("mail to %q", m.To)
		}
		code, _ := deletionMail(t, h)
		wrong := "000000"
		if code == wrong {
			wrong = "111111"
		}
		if r := h.Do("POST", "/v1/me/delete", a2.Token, map[string]string{"code": wrong}); r.Status != 400 || r.Str("error") != "code_invalid" {
			t.Fatalf("wrong code: %d %s", r.Status, r.Raw)
		}
		r = h.Do("POST", "/v1/me/delete", a2.Token, map[string]string{"code": code})
		if r.Status != 200 || r.JSON()["deleted"] != true {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		rm := r.JSON()["removed"].(map[string]any)
		if rm["devices"] != 2.0 || rm["suggestions"] != 1.0 || rm["reports"] != 0.0 || rm["syncRows"] != 0.0 {
			t.Fatalf("%s", r.Raw)
		}
		for _, d := range []testutil.Device{a1, a2} {
			for _, call := range [][2]string{{"GET", "/v1/me"}, {"GET", "/v1/suggestions"}, {"POST", "/v1/me/deletion"}} {
				if r := h.Do(call[0], call[1], d.Token, nil); r.Status != 401 || r.Str("error") != "invalid_token" {
					t.Fatalf("%s %s after deletion: %d", call[0], call[1], r.Status)
				}
			}
		}
		if r := h.Do("GET", "/v1/me", b.Token, nil); r.Status != 200 || r.JSON()["signedIn"] != true {
			t.Fatal("bob was affected")
		}
		if n := h.SQLInt("SELECT count(*) FROM users WHERE email = 'alice@example.org'"); n != 0 {
			t.Fatal("user kept")
		}
	})

	t.Run("SV-PRIV-34 asking for a deletion is 3 an hour per account, logged against the mail ceiling, and 502 mail_failed when the mail cannot go [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, "alice@example.org")
		for i := 0; i < 3; i++ {
			if r := h.Do("POST", "/v1/me/deletion", d.Token, nil); r.Status != 200 {
				t.Fatalf("%d: %d", i, r.Status)
			}
		}
		if r := h.Do("POST", "/v1/me/deletion", d.Token, nil); r.Status != 429 {
			t.Fatalf("fourth: %d", r.Status)
		}
		if n := h.SQLInt("SELECT count(*) FROM mail_log WHERE kind = 'deletion'"); n != 3 {
			t.Fatalf("%d deletion mails logged", n)
		}
		h2 := testutil.New(t)
		d2 := h2.NewDevice()
		h2.SignIn(d2, "alice@example.org")
		h2.Mail.SetError(errors.New("relay down"))
		if r := h2.Do("POST", "/v1/me/deletion", d2.Token, nil); r.Status != 502 || r.Str("error") != "mail_failed" {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-PRIV-36 TestDelete_RecomputesStatus: the community status of a place the person reported is recomputed after the deletion [REQ-14][REQ-08]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, "alice@example.org")
		now := h.Clock.Now().Unix()
		h.MustExec(`INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, body, body_hash, created_at)
			SELECT '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e01', id, 'plaques-1201', 'plaques', '2026-12-08', 'found', 'at', '{}', x'00', ? FROM users`, now)
		h.MustExec(`INSERT INTO place_status(place_id, seq, removed, body, changed_at) VALUES ('plaques-1201', 1, 0, '{"found":{"n":1,"last":"2026-12-08"}}', ?)`, now)
		h.MustExec(`UPDATE counters SET value = 1 WHERE name = 'status'`)
		h.Do("POST", "/v1/me/deletion", d.Token, nil)
		code, _ := deletionMail(t, h)
		if r := h.Do("POST", "/v1/me/delete", d.Token, map[string]string{"code": code}); r.Status != 200 || r.JSON()["removed"].(map[string]any)["reports"] != 1.0 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if h.SQLInt("SELECT removed FROM place_status WHERE place_id = 'plaques-1201'") != 1 || h.SQLInt("SELECT seq FROM place_status WHERE place_id = 'plaques-1201'") <= 1 {
			t.Fatal("the place still counts the deleted person's report")
		}
	})

	t.Run("SV-PRIV-35 a code from another account's mail does not delete this one [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		a, b := h.NewDevice(), h.NewDevice()
		h.SignIn(a, "alice@example.org")
		h.SignIn(b, "bob@example.org")
		h.Do("POST", "/v1/me/deletion", a.Token, nil)
		code, _ := deletionMail(t, h)
		if r := h.Do("POST", "/v1/me/delete", b.Token, map[string]string{"code": code}); r.Status != 400 || r.Str("error") != "code_invalid" {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if h.SQLInt("SELECT count(*) FROM users") != 2 {
			t.Fatal("deleted")
		}
	})
}

func TestPrivacyNoClientAddress(t *testing.T) {
	t.Run("SV-PRIV-40 TestPrivacy_NoClientAddressStored: after a busy session from one address, neither the database file nor its WAL holds that address [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		const addr = "203.0.113.77"
		from := testutil.Remote(addr + ":5000")
		via := []testutil.Mod{testutil.Remote("127.0.0.1:9000"), testutil.Header("X-Forwarded-For", addr), testutil.Header("X-Forwarded-Proto", "https")}
		d := h.NewDeviceFrom(addr + ":5000")
		_, link := h.StartSignIn(d, "alice@example.org")
		h.Do("POST", "/v1/auth/approve", "", map[string]string{"link": link, "code": h.CodeOf(link)}, from)
		h.Do("POST", "/v1/suggestions", d.Token, suggestion(sugID(h, 1)), via...)
		h.Do("GET", "/v1/me/export", d.Token, nil, from)
		h.Do("POST", "/v1/me/deletion", d.Token, nil, via...)
		h.Do("POST", "/account/delete", "", nil, append(via, testutil.Form("email=alice%40example.org"))...)
		waitMail(t, h, 3)
		h.Do("GET", "/privacy", "", nil, from)
		h.Do("GET", "/v1/suggestions", d.Token, nil, from)
		var all strings.Builder
		for _, suffix := range []string{"", "-wal"} {
			b, err := os.ReadFile(h.DB.Path + suffix)
			if err != nil && suffix == "" {
				t.Fatal(err)
			}
			if strings.Contains(string(b), addr) {
				t.Fatalf("the client address is in rocks.db%s", suffix)
			}
			all.Write(b)
		}
		if !strings.Contains(all.String(), "alice@example.org") {
			t.Fatal("the scan does not see what is stored (the account's address should be there), so it proves nothing")
		}
		if h.SQLInt("SELECT count(*) FROM suggestions") != 1 || h.SQLInt("SELECT count(*) FROM deletions") != 2 {
			t.Fatal("the session did not do what it should, so the scan proves nothing")
		}
	})
}

func TestPrivacy_DeletedAccountLeavesNoBytes(t *testing.T) {
	t.Run("SV-PRIV-41 SD-5 after an account is deleted and the daily prune has run, neither the database file nor its WAL holds its address, note, place name or suggestion text [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		const addr = "leftover.person@example.org"
		gone := rkAccount(h, addr)
		stays := rkAccount(h, "stays.here@example.org")
		for i := 0; i < 20; i++ { // enough rows that the account's cells share pages with rows that stay
			r := rkRep(fmt.Sprintf("plaques-%d", 3000+i), "plaques").with("note", fmt.Sprintf("STAYING_NOTE_%02d", i))
			rkPost(t, h, stays, r, 201)
		}
		r := rkRep("plaques-2999", "plaques").with("note", "LEFTOVER_NOTE_7731")
		r["place"].(map[string]any)["name"] = "LEFTOVER_PLACE_7731"
		rkPost(t, h, gone, r, 201)
		s := suggestion(sugID(h, 1))
		s["why"] = "LEFTOVER_WHY_7731"
		if res := h.Do("POST", "/v1/suggestions", gone.Token, s); res.Status != 201 {
			t.Fatalf("suggestion: %d %s", res.Status, res.Raw)
		}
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
			for _, secret := range []string{addr, "LEFTOVER_NOTE_7731", "LEFTOVER_PLACE_7731", "LEFTOVER_WHY_7731"} {
				if n := strings.Count(string(b), secret); n > 0 {
					t.Errorf("rocks.db%s holds %q %d time(s)", suffix, secret, n)
				}
			}
			all.Write(b)
		}
		if !strings.Contains(all.String(), "stays.here@example.org") || !strings.Contains(all.String(), "STAYING_NOTE_19") {
			t.Fatal("the scan does not see what is stored, so it proves nothing")
		}
	})
}

func TestPrivacy_NoticeMatchesWhatReportsKeep(t *testing.T) {
	t.Run("SV-PAGE-55 SD-8 the notice says what a stored report keeps: the day, the app's moment in its id, and the second it arrived [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := rkAccount(h, "alice@example.org")
		r := rkRep("plaques-1", "plaques")
		rkPost(t, h, d, r, 201)
		if got := h.SQLInt("SELECT created_at FROM reports WHERE id = ?", r.id()); got != h.Clock.Now().Unix() {
			t.Fatalf("created_at %d, want the second it arrived %d (if this changes, change the notice too)", got, h.Clock.Now().Unix())
		}
		page := string(h.Do("GET", "/privacy", "", nil).Raw)
		if strings.Contains(page, "not the time") {
			t.Fatal("the notice still claims reports keep no time")
		}
		for _, want := range []string{"which day you were there", "when the app made it", "our server records when it arrives"} {
			if !strings.Contains(page, want) {
				t.Errorf("the notice lacks %q", want)
			}
		}
	})
}

func TestDeletePagesAPI(t *testing.T) {
	t.Run("SV-PAGE-40 TestPages_DeleteWithoutApp: the form mails a link; opening it changes nothing; the button deletes; the link works once [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, "alice@example.org")
		before := h.Mail.Count()
		r := h.Do("POST", "/account/delete", "", nil, testutil.Form("email="+url.QueryEscape(" Alice@Example.org ")))
		if r.Status != 200 || r.Header.Get("X-Robots-Tag") != "noindex" || !strings.Contains(r.Header.Get("Content-Security-Policy"), "default-src 'none'") {
			t.Fatalf("%d %v", r.Status, r.Header)
		}
		waitMail(t, h, before+1)
		_, link := deletionMail(t, h)
		if !strings.Contains(h.Mail.Last().Text, testutil.PublicURL+"/account/delete/confirm?t=") {
			t.Fatalf("%q", h.Mail.Last().Text)
		}
		sum := h.Checksum(map[string][]string{"devices": {"last_seen_day"}})
		for _, m := range []string{"GET", "HEAD"} {
			if r := h.Do(m, "/account/delete/confirm?t="+link, "", nil); r.Status != 200 {
				t.Fatalf("%s: %d", m, r.Status)
			}
		}
		if h.Checksum(map[string][]string{"devices": {"last_seen_day"}}) != sum {
			t.Fatal("opening the link changed the database")
		}
		r = h.Do("POST", "/account/delete/confirm", "", nil, testutil.Form("t="+link))
		if r.Status != 200 || !strings.Contains(string(r.Raw), "deleted") {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if r := h.Do("GET", "/v1/me", d.Token, nil); r.Status != 401 {
			t.Fatalf("token alive: %d", r.Status)
		}
		if r := h.Do("POST", "/account/delete/confirm", "", nil, testutil.Form("t="+link)); r.Status != 400 {
			t.Fatalf("second use: %d", r.Status)
		}
	})

	t.Run("SV-PAGE-41 TestPages_DeleteFormNeutralAnswer: an unknown address gets the same page and no mail; one address gets at most 3 mails an hour [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, "alice@example.org")
		base := h.Mail.Count()
		known := h.Do("POST", "/account/delete", "", nil, testutil.Form("email=alice%40example.org"))
		unknown := h.Do("POST", "/account/delete", "", nil, testutil.Form("email=nobody%40example.org"))
		junk := h.Do("POST", "/account/delete", "", nil, testutil.Form("email=%3Cscript%3E"))
		if known.Status != 200 || string(known.Raw) != string(unknown.Raw) || string(junk.Raw) != string(known.Raw) {
			t.Fatal("answers differ")
		}
		waitMail(t, h, base+1)
		for i := 0; i < 3; i++ {
			h.Do("POST", "/account/delete", "", nil, testutil.Form("email=alice%40example.org"), testutil.Remote("198.51.100."+string(rune('1'+i))+":1"))
		}
		waitMail(t, h, base+3)
		h.Server.MailQueue().Close() // drain: nothing more can arrive
		if h.Mail.Count() != base+3 {
			t.Fatalf("%d mails for one address in an hour", h.Mail.Count()-base)
		}
		for _, m := range h.Mail.All()[base:] {
			if m.To != "alice@example.org" {
				t.Fatalf("mail to %q", m.To)
			}
		}
	})

	t.Run("SV-PAGE-42 the form is 5 an hour per client address [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		for i := 0; i < 5; i++ {
			if r := h.Do("POST", "/account/delete", "", nil, testutil.Form("email=x"+string(rune('a'+i))+"%40example.org")); r.Status != 200 {
				t.Fatalf("%d: %d", i, r.Status)
			}
		}
		if r := h.Do("POST", "/account/delete", "", nil, testutil.Form("email=z%40example.org")); r.Status != 429 {
			t.Fatalf("sixth: %d", r.Status)
		}
	})

	t.Run("SV-PAGE-43 /privacy through the whole server: page headers, the owner's name and contact from the configuration [REQ-14][REQ-17]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(map[string]string{"OWNER_NAME": "Ada Example", "OWNER_CONTACT_EMAIL": "owner@example.org"}))
		r := h.Do("GET", "/privacy", "", nil)
		body := string(r.Raw)
		if r.Status != 200 || !strings.Contains(r.Header.Get("Content-Security-Policy"), "default-src 'none'") || r.Header.Get("X-Frame-Options") != "DENY" {
			t.Fatalf("%d %v", r.Status, r.Header)
		}
		for _, want := range []string{"Ada Example", "owner@example.org", testutil.PublicURL + "/account/delete", "kept for 14 days", "[MAIL_PROVIDER]"} {
			if !strings.Contains(body, want) {
				t.Errorf("lacks %q", want)
			}
		}
		if r := h.Do("GET", "/account/delete", "", nil); r.Status != 200 || !strings.Contains(string(r.Raw), `href="/privacy"`) {
			t.Fatalf("%d", r.Status)
		}
	})

	t.Run("SV-PAGE-44 /privacy names the mail provider from MAIL_PROVIDER in place of the [MAIL_PROVIDER] marker [REQ-14]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(map[string]string{"MAIL_PROVIDER": "Example Mail Ltd"}))
		body := string(h.Do("GET", "/privacy", "", nil).Raw)
		if !strings.Contains(body, "Example Mail Ltd") || strings.Contains(body, "[MAIL_PROVIDER]") {
			t.Fatalf("notice:\n%s", body)
		}
	})
}
