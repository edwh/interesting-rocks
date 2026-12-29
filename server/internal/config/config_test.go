package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func env(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

// production is the smallest environment a production start accepts.
func production() map[string]string {
	return map[string]string{
		"ROCKS_ENV":           "production",
		"PUBLIC_URL":          "https://rocks.example.org",
		"OWNER_NAME":          "A. Owner",
		"OWNER_CONTACT_EMAIL": "owner@example.org",
	}
}

func TestLoad(t *testing.T) {
	t.Run("SV-CONFIG-01 defaults in production are those of the design [REQ-07]", func(t *testing.T) {
		c, err := Load(env(production()))
		if err != nil {
			t.Fatal(err)
		}
		if c.Env != "production" || c.Listen != "127.0.0.1:8480" || c.StateDir != "/var/lib/interesting-rocks" {
			t.Fatalf("env=%q listen=%q state=%q", c.Env, c.Listen, c.StateDir)
		}
		if c.DBPath != "/var/lib/interesting-rocks/rocks.db" || c.DataDir != "/var/lib/interesting-rocks/data" ||
			c.ExportDir != "/var/lib/interesting-rocks/exports" || c.SecretFile != "/var/lib/interesting-rocks/secret.key" {
			t.Fatalf("derived paths wrong: %+v", c)
		}
		if c.MaxInflight != 32 || c.MaxDownloads != 16 || c.MinFreeMB != 1024 || c.StatusAtOnce || c.RateMailPerHour != 300 || c.RateDevicesPerHour != 1000 ||
			c.PruneHour != 3 || c.BackupKeep != 14 || c.LogLevel != "info" {
			t.Fatalf("numeric defaults wrong: %+v", c)
		}
		if got := strings.Join(c.CORSOrigins, ","); got != "https://localhost,capacitor://localhost,http://localhost" {
			t.Fatalf("CORS_ORIGINS default %q", got)
		}
		if c.AppID != "io.github.edwh.interestingrocks" || c.PublicURL != "https://rocks.example.org" {
			t.Fatalf("app id %q public url %q", c.AppID, c.PublicURL)
		}
		if len(c.TrustedProxies) != 2 {
			t.Fatalf("trusted proxies %v", c.TrustedProxies)
		}
	})

	t.Run("SV-CONFIG-02 development and test default the public address and listen on a port of this project [REQ-07]", func(t *testing.T) {
		c, err := Load(env(map[string]string{"ROCKS_ENV": "test"}))
		if err != nil {
			t.Fatal(err)
		}
		if c.Listen != "127.0.0.1:7411" || c.PublicURL != "http://127.0.0.1:7411" {
			t.Fatalf("listen %q public %q", c.Listen, c.PublicURL)
		}
		c, err = Load(env(map[string]string{"ROCKS_ENV": "development", "LISTEN": "127.0.0.1:7440"}))
		if err != nil {
			t.Fatal(err)
		}
		if c.PublicURL != "http://127.0.0.1:7440" {
			t.Fatalf("public %q", c.PublicURL)
		}
	})

	t.Run("SV-CONFIG-03 every start-up refusal is reported [REQ-07]", func(t *testing.T) {
		cases := []struct {
			name string
			set  map[string]string
			del  []string
			want string
		}{
			{"missing PUBLIC_URL in production", nil, []string{"PUBLIC_URL"}, "PUBLIC_URL"},
			{"non-https PUBLIC_URL in production", map[string]string{"PUBLIC_URL": "http://rocks.example.org"}, nil, "https"},
			{"missing owner name in production", nil, []string{"OWNER_NAME"}, "OWNER_NAME"},
			{"unknown environment", map[string]string{"ROCKS_ENV": "staging"}, nil, "ROCKS_ENV"},
			{"public listen without the flag", map[string]string{"LISTEN": "0.0.0.0:8480"}, nil, "ALLOW_PUBLIC_LISTEN"},
			{"hostname listen without the flag", map[string]string{"LISTEN": "example.org:8480"}, nil, "ALLOW_PUBLIC_LISTEN"},
			{"smtp tls none to a remote host", map[string]string{"SMTP_ADDR": "mail.example.org:25", "SMTP_TLS": "none", "MAIL_FROM": "Rocks <r@example.org>"}, nil, "SMTP_TLS"},
			{"smtp without MAIL_FROM", map[string]string{"SMTP_ADDR": "mail.example.org:587"}, nil, "MAIL_FROM"},
			{"smtp user over a connection with no tls", map[string]string{"SMTP_ADDR": "127.0.0.1:25", "SMTP_USER": "u", "SMTP_TLS": "none", "MAIL_FROM": "r@example.org"}, nil, "SMTP_USER"},
			{"file mailer in production", map[string]string{"MAIL_OUTBOX_DIR": "/tmp/outbox"}, nil, "MAIL_OUTBOX_DIR"},
			{"test clock outside test", map[string]string{"ROCKS_TEST_CLOCK_FILE": "/tmp/clock"}, nil, "ROCKS_TEST_CLOCK_FILE"},
			{"rate limits off outside test", map[string]string{"ROCKS_TEST_UNLIMITED": "1"}, nil, "ROCKS_TEST_UNLIMITED"},
			{"review address not on the reserved domain", map[string]string{"REVIEW_EMAIL": "abcdefghijklmnopqrstu@example.org"}, nil, "REVIEW_EMAIL"},
			{"review address with a short local part", map[string]string{"REVIEW_EMAIL": "short@review.invalid"}, nil, "REVIEW_EMAIL"},
			{"review address also a reviewer", map[string]string{"REVIEW_EMAIL": "abcdefghijklmnopqrstu@review.invalid", "REVIEWER_EMAILS": "x@example.org,abcdefghijklmnopqrstu@review.invalid"}, nil, "REVIEW_EMAIL"},
			{"bad number", map[string]string{"MAX_INFLIGHT": "many"}, nil, "MAX_INFLIGHT"},
			{"bad proxy", map[string]string{"TRUSTED_PROXIES": "not-an-address"}, nil, "TRUSTED_PROXIES"},
			{"injection in the mail display name", map[string]string{"SMTP_ADDR": "mail.example.org:587", "MAIL_FROM": "Rocks\r\nBcc: x@example.org <r@example.org>"}, nil, "MAIL_FROM"},
		}
		for _, tc := range cases {
			m := production()
			for k, v := range tc.set {
				m[k] = v
			}
			for _, k := range tc.del {
				delete(m, k)
			}
			_, err := Load(env(m))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("%s: want a refusal naming %s, got %v", tc.name, tc.want, err)
			}
		}
	})

	t.Run("SV-CONFIG-04 the review address is accepted when it follows the rules and is never printed [REQ-07]", func(t *testing.T) {
		m := production()
		m["REVIEW_EMAIL"] = "abcdefghijklmnopqrstu@review.invalid"
		m["REVIEWER_EMAILS"] = "Owner@Example.org, other@example.org"
		c, err := Load(env(m))
		if err != nil {
			t.Fatal(err)
		}
		if c.ReviewEmail != "abcdefghijklmnopqrstu@review.invalid" || len(c.ReviewerEmails) != 2 || c.ReviewerEmails[0] != "owner@example.org" {
			t.Fatalf("review %q reviewers %v", c.ReviewEmail, c.ReviewerEmails)
		}
		out := c.Redacted()
		if strings.Contains(out, "review.invalid") || strings.Contains(out, "owner@example.org") {
			t.Fatalf("redacted output shows an address:\n%s", out)
		}
		if !strings.Contains(out, "REVIEW_EMAIL=<set>") {
			t.Fatalf("redacted output should say the review address is set:\n%s", out)
		}
	})

	t.Run("SV-CONFIG-05 Redacted hides the password file and the test clock is accepted in test [REQ-07]", func(t *testing.T) {
		m := production()
		m["SMTP_ADDR"] = "mail.example.org:587"
		m["MAIL_FROM"] = "Interesting Rocks <rocks@example.org>"
		m["SMTP_USER"] = "mailuser"
		m["SMTP_PASSWORD_FILE"] = "/run/secrets/smtp"
		c, err := Load(env(m))
		if err != nil {
			t.Fatal(err)
		}
		out := c.Redacted()
		if strings.Contains(out, "mailuser") || strings.Contains(out, "/run/secrets/smtp") {
			t.Fatalf("secrets shown:\n%s", out)
		}
		if _, err := Load(env(map[string]string{"ROCKS_ENV": "test", "ROCKS_TEST_CLOCK_FILE": "/tmp/clock"})); err != nil {
			t.Fatalf("test clock in test: %v", err)
		}
		if c, err := Load(env(map[string]string{"ROCKS_ENV": "test", "ROCKS_TEST_UNLIMITED": "1"})); err != nil || !c.TestUnlimited {
			t.Fatalf("rate limits off in test: %v", err)
		}
	})

	t.Run("SV-CONFIG-06 optional features that are not set give one warning and no failure [REQ-07]", func(t *testing.T) {
		c, err := Load(env(production()))
		if err != nil {
			t.Fatal(err)
		}
		w := strings.Join(c.Warnings(), "\n")
		for _, want := range []string{"SMTP_ADDR", "ASSETLINKS_FINGERPRINTS", "APPLE_TEAM_ID", "REVIEWER_EMAILS", "MAIL_PROVIDER"} {
			if !strings.Contains(w, want) {
				t.Errorf("no warning about %s in:\n%s", want, w)
			}
		}
	})

	t.Run("SV-CONFIG-11 APPLE_TEAM_ID is the ten letters and digits of an Apple team: read trimmed, refused in any other shape, no warning once set [REQ-07]", func(t *testing.T) {
		e := production()
		e["APPLE_TEAM_ID"] = " ABCDE12345 "
		c, err := Load(env(e))
		if err != nil {
			t.Fatal(err)
		}
		if c.AppleTeamID != "ABCDE12345" {
			t.Fatalf("%q", c.AppleTeamID)
		}
		if strings.Contains(strings.Join(c.Warnings(), "\n"), "APPLE_TEAM_ID") {
			t.Fatalf("a warning although it is set: %v", c.Warnings())
		}
		for _, bad := range []string{"abcde12345", "ABCDE1234", "ABCDE123456", "ABCDE-2345", "ABCDE12345.io.example"} {
			e["APPLE_TEAM_ID"] = bad
			if _, err := Load(env(e)); err == nil || !strings.Contains(err.Error(), "APPLE_TEAM_ID") {
				t.Errorf("%q accepted: %v", bad, err)
			}
		}
	})

	t.Run("SV-CONFIG-09 MAIL_PROVIDER names the mail provider for the privacy notice: read trimmed, printed by check-config, no warning once set [REQ-14]", func(t *testing.T) {
		e := production()
		e["MAIL_PROVIDER"] = "  Example Mail Ltd (UK)  "
		c, err := Load(env(e))
		if err != nil {
			t.Fatal(err)
		}
		if c.MailProvider != "Example Mail Ltd (UK)" {
			t.Fatalf("MailProvider %q", c.MailProvider)
		}
		if !strings.Contains(c.Redacted(), "MAIL_PROVIDER=Example Mail Ltd (UK)") {
			t.Fatalf("check-config lacks it:\n%s", c.Redacted())
		}
		if strings.Contains(strings.Join(c.Warnings(), "\n"), "MAIL_PROVIDER") {
			t.Fatal("warned although set")
		}
	})

	t.Run("SV-CONFIG-12 I-40 REVIEW_NOTICE_MINUTES: 60 when unset, 0 switches the notices off, more than 60 is allowed, 1 to 59 is refused naming the setting, printed by check-config [REQ-10]", func(t *testing.T) {
		c, err := Load(env(production()))
		if err != nil {
			t.Fatal(err)
		}
		if c.ReviewNoticeMinutes != 60 || !strings.Contains(c.Redacted(), "REVIEW_NOTICE_MINUTES=60\n") {
			t.Fatalf("default %d\n%s", c.ReviewNoticeMinutes, c.Redacted())
		}
		for v, want := range map[string]int{"0": 0, "60": 60, "90": 90, " 120 ": 120} {
			e := production()
			e["REVIEW_NOTICE_MINUTES"] = v
			c, err := Load(env(e))
			if err != nil || c.ReviewNoticeMinutes != want {
				t.Fatalf("%q: %v %+v", v, err, c)
			}
		}
		for _, bad := range []string{"1", "30", "59", "x", "-60"} {
			e := production()
			e["REVIEW_NOTICE_MINUTES"] = bad
			_, err := Load(env(e))
			if err == nil || !strings.Contains(err.Error(), "REVIEW_NOTICE_MINUTES") {
				t.Fatalf("%q accepted: %v", bad, err)
			}
			if bad == "30" && !strings.Contains(err.Error(), "once an hour") {
				t.Fatalf("the refusal does not say why: %v", err)
			}
		}
	})

	t.Run("SV-CONFIG-13 I-40 notices on with no reviewer address or no way to send mail give a warning naming REVIEW_NOTICE_MINUTES, and the server still starts; off, or with both, no such warning [REQ-10]", func(t *testing.T) {
		warned := func(e map[string]string) bool {
			c, err := Load(env(e))
			if err != nil {
				t.Fatalf("a warning case must not be a refusal: %v", err)
			}
			return strings.Contains(strings.Join(c.Warnings(), "\n"), "REVIEW_NOTICE_MINUTES")
		}
		e := production()
		e["SMTP_ADDR"], e["MAIL_FROM"] = "mail.example.org:587", "Rocks <rocks@example.org>"
		if !warned(e) {
			t.Error("no reviewer address: no warning")
		}
		e["REVIEWER_EMAILS"] = "owner@example.org"
		if warned(e) {
			t.Error("a warning although there are reviewers and SMTP")
		}
		delete(e, "SMTP_ADDR")
		delete(e, "MAIL_FROM")
		if !warned(e) {
			t.Error("no way to send mail: no warning")
		}
		e["REVIEW_NOTICE_MINUTES"] = "0"
		if warned(e) {
			t.Error("a warning although the notices are off")
		}
		dev := map[string]string{"ROCKS_ENV": "development", "REVIEWER_EMAILS": "owner@example.org", "MAIL_OUTBOX_DIR": "/tmp/outbox"}
		if warned(dev) {
			t.Error("the file mailer is a way to send mail in development")
		}
	})

	t.Run("SV-CONFIG-10 I-19 RATE_MAIL_SIGNIN_SHARE is a percentage from 1 to 100, 80 when unset, printed by check-config [REQ-07]", func(t *testing.T) {
		for _, bad := range []string{"0", "101", "x", "-5"} {
			e := production()
			e["RATE_MAIL_SIGNIN_SHARE"] = bad
			if _, err := Load(env(e)); err == nil || !strings.Contains(err.Error(), "RATE_MAIL_SIGNIN_SHARE") {
				t.Fatalf("%q accepted: %v", bad, err)
			}
		}
		c, err := Load(env(production()))
		if err != nil {
			t.Fatal(err)
		}
		if c.RateMailSignInShare != 80 || !strings.Contains(c.Redacted(), "RATE_MAIL_SIGNIN_SHARE=80") {
			t.Fatalf("default %d\n%s", c.RateMailSignInShare, c.Redacted())
		}
	})

	t.Run("SV-PHOTO-03 the photo settings: off by default with the design's defaults (agreement 2, taking 1 too: decision I-92), printed by check-config; an agreement or an upload count under 1 is refused [REQ-22]", func(t *testing.T) {
		c, err := Load(env(production()))
		if err != nil {
			t.Fatal(err)
		}
		if c.PhotosEnabled || c.PhotoDir != "/var/lib/interesting-rocks/photos" || c.PhotoBudgetMB != 2000 || c.PhotoMinFreeMB != 2048 ||
			c.PhotoAgreement != 2 || c.PhotoAgreementMin != 1 || c.MaxPhotoUploads != 2 {
			t.Fatalf("defaults %+v", c)
		}
		for _, w := range c.Warnings() {
			if strings.Contains(w, "PHOTO") {
				t.Errorf("a photo warning with photos off: %s", w)
			}
		}
		e := production()
		e["PHOTOS_ENABLED"], e["PHOTO_DIR"], e["PHOTO_BUDGET_MB"], e["PHOTO_MIN_FREE_MB"], e["PHOTO_AGREEMENT"], e["MAX_PHOTO_UPLOADS"] =
			"1", "/srv/photos", "500", "100", "3", "4"
		c, err = Load(env(e))
		if err != nil {
			t.Fatal(err)
		}
		red := c.Redacted()
		for _, want := range []string{"PHOTOS_ENABLED=true", "PHOTO_DIR=/srv/photos", "PHOTO_BUDGET_MB=500", "PHOTO_MIN_FREE_MB=100", "PHOTO_AGREEMENT=3", "MAX_PHOTO_UPLOADS=4"} {
			if !strings.Contains(red, want+"\n") {
				t.Errorf("check-config lacks %s", want)
			}
		}
		if ws := strings.Join(c.Warnings(), "\n"); !strings.Contains(ws, "PHOTOS_ENABLED is on but REVIEWER_EMAILS is empty") {
			t.Errorf("no warning of photos with nobody to review them: %s", ws)
		}
		e["PHOTO_AGREEMENT"], e["MAX_PHOTO_UPLOADS"], e["PHOTO_BUDGET_MB"] = "0", "0", "lots"
		_, err = Load(env(e))
		for _, name := range []string{"PHOTO_AGREEMENT", "MAX_PHOTO_UPLOADS", "PHOTO_BUDGET_MB"} {
			if err == nil || !strings.Contains(err.Error(), name+":") {
				t.Errorf("%s not refused: %v", name, err)
			}
		}
	})

	t.Run("SV-GEO-04 GEOGRAPH_KEY is off by default and takes a domain name only, so that the key Geograph gave is never sent by a page [REQ-13]", func(t *testing.T) {
		e := production()
		if c, err := Load(env(e)); err != nil || c.GeographKey != "" {
			t.Fatalf("default: %v", err)
		}
		e["GEOGRAPH_KEY"] = "rocks.example.org"
		if c, err := Load(env(e)); err != nil || c.GeographKey != "rocks.example.org" || !strings.Contains(c.Redacted(), "GEOGRAPH_KEY=rocks.example.org\n") {
			t.Fatalf("a domain name: %v", err)
		}
		for _, bad := range []string{"0123456789", "https://rocks.example.org", "rocks.example.org/x"} {
			e["GEOGRAPH_KEY"] = bad
			if _, err := Load(env(e)); err == nil || !strings.Contains(err.Error(), "GEOGRAPH_KEY:") {
				t.Errorf("%q: %v", bad, err)
			}
		}
	})
	t.Run("SV-PLPAGE-41 PLACE_PAGES_DB is off by default and printed by check-config, a path that is not full is refused, and a file that cannot be opened is one warning [REQ-03]", func(t *testing.T) {
		c, err := Load(env(production()))
		if err != nil || c.PlacePagesDB != "" || strings.Contains(strings.Join(c.Warnings(), " "), "PLACE_PAGES_DB") {
			t.Fatalf("default: %q %v", c.PlacePagesDB, err)
		}
		e := production()
		e["PLACE_PAGES_DB"] = "places.db"
		if _, err := Load(env(e)); err == nil || !strings.Contains(err.Error(), "PLACE_PAGES_DB:") {
			t.Errorf("a short path: %v", err)
		}
		e["PLACE_PAGES_DB"] = filepath.Join(t.TempDir(), "places.db")
		if c, err = Load(env(e)); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(c.Redacted(), "PLACE_PAGES_DB="+c.PlacePagesDB+"\n") || strings.Count(strings.Join(c.Warnings(), "\n"), "PLACE_PAGES_DB") != 1 {
			t.Errorf("no file: %v", c.Warnings())
		}
		if err := os.WriteFile(c.PlacePagesDB, nil, 0o600); err != nil {
			t.Fatal(err)
		}
		if strings.Contains(strings.Join(c.Warnings(), " "), "PLACE_PAGES_DB") {
			t.Error("a warning with the file there")
		}
	})

	t.Run("SV-PLACE-02 the place settings: off by default, agreement 3 (post-review, decision I-92) with 1 still taken, printed by check-config; an agreement under 1, or an oldest one under 1 or over the one in force, is refused [REQ-23]", func(t *testing.T) {
		c, err := Load(env(production()))
		if err != nil {
			t.Fatal(err)
		}
		if c.PlacesEnabled || c.PlaceAgreement != 3 || c.PlaceAgreementMin != 1 {
			t.Fatalf("defaults %+v", c)
		}
		for _, w := range c.Warnings() {
			if strings.Contains(w, "PLACE") {
				t.Errorf("a place warning with places off: %s", w)
			}
		}
		e := production()
		e["PLACES_ENABLED"], e["PLACE_AGREEMENT"] = "1", "3"
		c, err = Load(env(e))
		if err != nil {
			t.Fatal(err)
		}
		red := c.Redacted()
		for _, want := range []string{"PLACES_ENABLED=true", "PLACE_AGREEMENT=3", "PLACE_AGREEMENT_MIN=1"} {
			if !strings.Contains(red, want+"\n") {
				t.Errorf("check-config lacks %s", want)
			}
		}
		if ws := strings.Join(c.Warnings(), "\n"); !strings.Contains(ws, "PLACES_ENABLED is on but REVIEWER_EMAILS is empty") {
			t.Errorf("no warning of places with nobody to review them: %s", ws)
		}
		e["PLACE_AGREEMENT"] = "0"
		if _, err = Load(env(e)); err == nil || !strings.Contains(err.Error(), "PLACE_AGREEMENT:") {
			t.Errorf("PLACE_AGREEMENT 0 not refused: %v", err)
		}
		e["PLACE_AGREEMENT"], e["PLACE_AGREEMENT_MIN"] = "2", "2"
		if c, err = Load(env(e)); err != nil || c.PlaceAgreementMin != 2 {
			t.Errorf("an oldest agreement equal to the one in force: %v", err)
		}
		for _, bad := range []string{"0", "3"} {
			e["PLACE_AGREEMENT_MIN"] = bad
			if _, err = Load(env(e)); err == nil || !strings.Contains(err.Error(), "PLACE_AGREEMENT_MIN:") {
				t.Errorf("PLACE_AGREEMENT_MIN %s with PLACE_AGREEMENT 2 not refused: %v", bad, err)
			}
		}
	})

	t.Run("SV-COMMENT-02 the comment settings: off by default, agreement 2 taking 1 too (decision I-92), printed by check-config; an agreement under 1 is refused [REQ-22]", func(t *testing.T) {
		c, err := Load(env(production()))
		if err != nil {
			t.Fatal(err)
		}
		if c.CommentsEnabled || c.CommentAgreement != 2 || c.CommentAgreementMin != 1 {
			t.Fatalf("defaults %+v", c)
		}
		for _, w := range c.Warnings() {
			if strings.Contains(w, "COMMENT") {
				t.Errorf("a comment warning with comments off: %s", w)
			}
		}
		e := production()
		e["COMMENTS_ENABLED"], e["COMMENT_AGREEMENT"] = "1", "2"
		c, err = Load(env(e))
		if err != nil {
			t.Fatal(err)
		}
		red := c.Redacted()
		for _, want := range []string{"COMMENTS_ENABLED=true", "COMMENT_AGREEMENT=2"} {
			if !strings.Contains(red, want+"\n") {
				t.Errorf("check-config lacks %s", want)
			}
		}
		if ws := strings.Join(c.Warnings(), "\n"); !strings.Contains(ws, "COMMENTS_ENABLED is on but REVIEWER_EMAILS is empty") {
			t.Errorf("no warning of comments with nobody to review them: %s", ws)
		}
		e["COMMENT_AGREEMENT"] = "0"
		if _, err = Load(env(e)); err == nil || !strings.Contains(err.Error(), "COMMENT_AGREEMENT:") {
			t.Errorf("COMMENT_AGREEMENT 0 not refused: %v", err)
		}
	})
}

func TestPrepare(t *testing.T) {
	t.Run("SV-CONFIG-07 a missing secret file is created with mode 0600 and a short one is refused [REQ-07]", func(t *testing.T) {
		dir := t.TempDir()
		c := &Config{StateDir: dir, SecretFile: filepath.Join(dir, "secret.key"), DataDir: filepath.Join(dir, "data"), ExportDir: filepath.Join(dir, "exports")}
		secret, err := c.Prepare()
		if err != nil {
			t.Fatal(err)
		}
		if len(secret) != 32 {
			t.Fatalf("secret length %d", len(secret))
		}
		fi, err := os.Stat(c.SecretFile)
		if err != nil || fi.Mode().Perm() != 0o600 {
			t.Fatalf("secret file: %v %v", fi, err)
		}
		again, err := c.Prepare()
		if err != nil || string(again) != string(secret) {
			t.Fatalf("second prepare must read the same secret: %v", err)
		}
		if err := os.WriteFile(c.SecretFile, []byte("short"), 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := c.Prepare(); err == nil || !strings.Contains(err.Error(), "SECRET_FILE") {
			t.Fatalf("a short secret must be refused, got %v", err)
		}
	})

	t.Run("SV-CONFIG-08 an unwritable state folder is refused [REQ-07]", func(t *testing.T) {
		dir := t.TempDir()
		file := filepath.Join(dir, "afile")
		if err := os.WriteFile(file, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		c := &Config{StateDir: filepath.Join(file, "inside"), SecretFile: filepath.Join(dir, "s")}
		if _, err := c.Prepare(); err == nil || !strings.Contains(err.Error(), "STATE_DIR") {
			t.Fatalf("want a STATE_DIR refusal, got %v", err)
		}
	})
}
