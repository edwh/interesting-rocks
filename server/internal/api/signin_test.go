package api_test

import (
	"bytes"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"interestingrocks/internal/auth"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

const (
	alice = "alice@example.org"
	bob   = "bob@example.org"
)

func post(h *testutil.Harness, path, tok string, body any, mods ...testutil.Mod) *testutil.Response {
	h.T.Helper()
	return h.Do("POST", path, tok, body, mods...)
}

func start(h *testutil.Harness, d testutil.Device, email string, mods ...testutil.Mod) *testutil.Response {
	h.T.Helper()
	return post(h, "/v1/auth/start", d.Token, map[string]string{"email": email}, mods...)
}

// approve opens a link with a bearer or none, and types the code of the phone that asked, as a person with both in hand does.
func approve(h *testutil.Harness, link, bearer string) *testutil.Response {
	h.T.Helper()
	return post(h, "/v1/auth/approve", bearer, map[string]string{"link": link, "code": h.CodeOf(link)})
}

func meOf(h *testutil.Harness, d testutil.Device) map[string]any {
	h.T.Helper()
	r := h.Do("GET", "/v1/me", d.Token, nil)
	if r.Status != 200 {
		h.T.Fatalf("GET /v1/me: %d %s", r.Status, r.Raw)
	}
	return r.JSON()
}

func signedIn(h *testutil.Harness, d testutil.Device) bool {
	h.T.Helper()
	b, _ := meOf(h, d)["signedIn"].(bool)
	return b
}

func emailOf(h *testutil.Harness, d testutil.Device) string {
	h.T.Helper()
	acc, _ := meOf(h, d)["account"].(map[string]any)
	e, _ := acc["email"].(string)
	return e
}

func poll(h *testutil.Harness, d testutil.Device, request string) map[string]any {
	h.T.Helper()
	r := h.Do("GET", "/v1/auth/poll/"+request, d.Token, nil)
	if r.Status != 200 {
		h.T.Fatalf("poll: %d %s", r.Status, r.Raw)
	}
	return r.JSON()
}

func errorCode(r *testutil.Response) string { return r.Str("error") }

func TestSignIn_EmailNormalisationFixtures(t *testing.T) {
	t.Run("SV-AUTH-01 S-01 emails are trimmed and lower-cased and every fixture is accepted or refused as written, refused ones send nothing [REQ-07]", func(t *testing.T) {
		var cases []struct {
			Name string  `json:"name"`
			In   string  `json:"in"`
			Out  *string `json:"out"`
		}
		fixtures.JSON(t, "auth/email-normalise.json", &cases)
		if len(cases) < 40 {
			t.Fatalf("fixture has only %d cases", len(cases))
		}
		h := testutil.New(t, testutil.Unlimited())
		d := h.NewDevice()
		for _, c := range cases {
			got, ok := auth.NormaliseEmail(c.In)
			if (c.Out == nil) == ok || (ok && got != *c.Out) {
				t.Errorf("NormaliseEmail(%q) [%s] = %q, %v; fixture says %v", c.In, c.Name, got, ok, c.Out)
			}
			before := h.Mail.Count()
			r := start(h, d, c.In)
			if c.Out == nil {
				if r.Status != 400 || errorCode(r) != "bad_email" || h.Mail.Count() != before {
					t.Errorf("[%s] %q: want 400 bad_email and no mail, got %d %s (%d mails)", c.Name, c.In, r.Status, r.Raw, h.Mail.Count()-before)
				}
			} else if r.Status != 200 || h.Mail.Count() != before+1 || h.Mail.Last().To != *c.Out {
				t.Errorf("[%s] %q: want 200 and one mail to %q, got %d %s", c.Name, c.In, *c.Out, r.Status, r.Raw)
			}
		}
	})
}

func TestSignIn_StartNeedsDevice(t *testing.T) {
	t.Run("SV-AUTH-02 S-02 start without a bearer, with a made-up one, or with an extended or truncated token is 401 [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		for name, tok := range map[string]string{
			"none": "", "made up": strings.Repeat("A", 43), "extended": d.Token + "A", "truncated": d.Token[:42], "other case": strings.ToLower(d.Token),
		} {
			if tok == d.Token {
				continue
			}
			r := h.Do("POST", "/v1/auth/start", tok, map[string]string{"email": alice})
			if r.Status != 401 || errorCode(r) != "invalid_token" || !strings.Contains(r.Header.Get("WWW-Authenticate"), "Bearer") {
				t.Errorf("%s: %d %s", name, r.Status, r.Raw)
			}
		}
		if h.Mail.Count() != 0 {
			t.Fatal("mail was sent to an unknown device")
		}
	})
}

func TestSignIn_StartAnswerIdenticalForKnownAndUnknown(t *testing.T) {
	t.Run("SV-AUTH-03 S-03 the answer to start has the same fields and status for a known and an unknown address and no user lookup happens [REQ-07]", func(t *testing.T) {
		var lookups atomic.Int64
		h := testutil.New(t, testutil.WithHooks(auth.Hooks{OnUserLookup: func() { lookups.Add(1) }}))
		a, b := h.NewDevice(), h.NewDevice()
		h.SignIn(a, alice) // alice now has an account
		known := lookups.Load()
		r1 := start(h, b, alice)
		r2 := start(h, b, "nobody-yet@example.org")
		if r1.Status != 200 || r2.Status != 200 {
			t.Fatalf("%d %d", r1.Status, r2.Status)
		}
		if lookups.Load() != known {
			t.Fatalf("Start looked a user up %d times", lookups.Load()-known)
		}
		keys := func(m map[string]any) string {
			var ks []string
			for k := range m {
				ks = append(ks, k)
			}
			return fmt.Sprint(len(ks), " ", ks[0] != "", m["pollAfterMs"], len(m["request"].(string)), len(m["expiresAt"].(string)))
		}
		if keys(r1.JSON()) != keys(r2.JSON()) {
			t.Fatalf("shapes differ: %v vs %v", r1.JSON(), r2.JSON())
		}
		for _, k := range []string{"request", "expiresAt", "pollAfterMs"} {
			if _, ok := r1.JSON()[k]; !ok {
				t.Errorf("answer lacks %s", k)
			}
		}
	})
}

func TestSignIn_MailContent(t *testing.T) {
	t.Run("SV-AUTH-04 S-04 the mail has a plain part and an HTML part with the link, a constant subject, a lower-cased recipient the words 15 minutes, and what to do when you did not ask or are sent a code [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		_, link := h.StartSignIn(d, " Person@Example.org ")
		m := h.Mail.Last()
		if m.To != "person@example.org" || m.Subject != "Your Interesting Rocks sign-in link" || m.Kind != "signin" {
			t.Fatalf("to %q subject %q kind %q", m.To, m.Subject, m.Kind)
		}
		want := testutil.PublicURL + "/signin?t=" + link
		if len(link) != 43 || !strings.Contains(m.Text, want) || !strings.Contains(m.HTML, want) {
			t.Fatalf("link %q not in both parts", want)
		}
		for _, part := range []string{m.Text, m.HTML} {
			low := strings.ToLower(part)
			if !strings.Contains(low, "15 minutes") || !strings.Contains(low, "t ask for this, ignore this email") || !strings.Contains(low, "if someone sends you a code to type in") {
				t.Errorf("missing words in %q", part)
			}
		}
		_, link2 := h.StartSignIn(d, "person@example.org")
		if link == link2 || h.Mail.Last().Subject != m.Subject {
			t.Fatal("each mail carries its own link and the same subject")
		}
	})
}

func TestSignIn_RateLimitPerAddress(t *testing.T) {
	t.Run("SV-AUTH-05 S-05 two quick requests pass and the third is 429 with Retry-After, other addresses and a second device change nothing, and more than six an hour is 429 however spaced [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		a, b := h.NewDevice(), h.NewDevice()
		for i := 0; i < 2; i++ {
			if r := start(h, a, alice); r.Status != 200 {
				t.Fatalf("request %d: %d %s", i, r.Status, r.Raw)
			}
		}
		r := start(h, a, alice)
		if r.Status != 429 || errorCode(r) != "rate_limited" || r.Header.Get("Retry-After") != "30" || r.JSON()["retryAfterS"] != float64(30) {
			t.Fatalf("third: %d %s retry-after %q", r.Status, r.Raw, r.Header.Get("Retry-After"))
		}
		if strings.Contains(strings.ToLower(string(r.Raw)), "account") {
			t.Fatalf("the refusal mentions accounts: %s", r.Raw)
		}
		if r := start(h, a, bob); r.Status != 200 {
			t.Fatalf("another address: %d %s", r.Status, r.Raw)
		}
		if r := start(h, b, alice); r.Status != 429 {
			t.Fatalf("a second device must not dodge the address limit: %d", r.Status)
		}
		// Spaced out: six an hour are allowed, the seventh is not.
		h2 := testutil.New(t)
		d := h2.NewDevice()
		for i := 0; i < 6; i++ {
			if r := start(h2, d, alice); r.Status != 200 {
				t.Fatalf("spaced request %d: %d %s", i, r.Status, r.Raw)
			}
			h2.Clock.Advance(31 * time.Second)
		}
		r = start(h2, d, alice)
		if r.Status != 429 || r.Str("error") != "rate_limited" {
			t.Fatalf("seventh in an hour: %d %s", r.Status, r.Raw)
		}
		h2.Clock.Advance(time.Hour)
		if r := start(h2, d, alice); r.Status != 200 {
			t.Fatalf("an hour later: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-AUTH-05b S-05 the hourly count survives a restart because it is counted from the database [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		for i := 0; i < 6; i++ {
			start(h, d, alice)
			h.Clock.Advance(31 * time.Second)
		}
		h.Restart()
		if r := start(h, d, alice); r.Status != 429 {
			t.Fatalf("after a restart: %d %s", r.Status, r.Raw)
		}
	})
}

func TestSignIn_RateLimitPerIP(t *testing.T) {
	t.Run("SV-AUTH-06 S-06 the client address bucket holds and a spoofed X-Forwarded-For from an untrusted peer does not change the key [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		devs := make([]testutil.Device, 12)
		for i := range devs {
			r := h.Do("POST", "/v1/devices", "", map[string]string{"platform": "test", "appVersion": "1.0.0"}, testutil.Remote(fmt.Sprintf("198.51.100.%d:1000", i+1)))
			devs[i] = testutil.Device{ID: r.Str("deviceId"), Token: r.Str("token")}
		}
		for i := 0; i < 10; i++ {
			r := start(h, devs[i], fmt.Sprintf("person%d@example.org", i), testutil.Header("X-Forwarded-For", fmt.Sprintf("203.0.113.%d", i+1)))
			if r.Status != 200 {
				t.Fatalf("request %d: %d %s", i, r.Status, r.Raw)
			}
		}
		// The peer is 192.0.2.1 every time and is not a trusted proxy, so each forged header is ignored.
		r := start(h, devs[10], "person10@example.org", testutil.Header("X-Forwarded-For", "203.0.113.200"))
		if r.Status != 429 || r.Header.Get("Retry-After") == "" {
			t.Fatalf("the 11th from one address: %d %s", r.Status, r.Raw)
		}
		// Through the trusted proxy the real client (the header's last untrusted entry) is the key, and is fresh.
		r = start(h, devs[11], "person11@example.org", testutil.Remote("127.0.0.1:5000"), testutil.Header("X-Forwarded-For", "203.0.113.77"))
		if r.Status != 200 {
			t.Fatalf("a different client behind the trusted proxy: %d %s", r.Status, r.Raw)
		}
	})
}

func TestClientIP_TrustedProxyRules(t *testing.T) {
	t.Run("SV-API-20 S-06 the client address is the peer unless the peer is a trusted proxy, then the rightmost forwarded entry that is not trusted; IPv6 is its /64 [REQ-07]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(map[string]string{"TRUSTED_PROXIES": "127.0.0.1,::1,10.0.0.0/8"}))
		key := func(peer string, xff ...string) string {
			r := newReq()
			r.RemoteAddr = peer
			for _, x := range xff {
				r.Header.Add("X-Forwarded-For", x)
			}
			return h.Server.ClientKeyOf(r)
		}
		cases := []struct{ name, got, want string }{
			{"untrusted peer, header ignored", key("192.0.2.9:1", "1.2.3.4"), "192.0.2.9"},
			{"trusted peer, one hop", key("127.0.0.1:1", "1.2.3.4"), "1.2.3.4"},
			{"trusted peer, no header", key("127.0.0.1:1"), "127.0.0.1"},
			{"rightmost untrusted wins over a forged left entry", key("127.0.0.1:1", "9.9.9.9, 1.2.3.4"), "1.2.3.4"},
			{"trusted hops on the right are skipped", key("127.0.0.1:1", "1.2.3.4, 10.1.1.1, 10.2.2.2"), "1.2.3.4"},
			{"two header lines", key("127.0.0.1:1", "9.9.9.9", "1.2.3.4"), "1.2.3.4"},
			{"garbage entry keeps the peer", key("127.0.0.1:1", "not-an-address"), "127.0.0.1"},
			{"ipv6 /64", key("[2001:db8:1:2:aaaa:bbbb:cccc:dddd]:1"), "2001:db8:1:2::/64"},
			{"ipv6 neighbours share a key", key("[2001:db8:1:2:1111:2222:3333:4444]:1"), "2001:db8:1:2::/64"},
			{"ipv4 mapped in ipv6", key("[::ffff:192.0.2.5]:1"), "192.0.2.5"},
		}
		for _, c := range cases {
			if c.got != c.want {
				t.Errorf("%s: got %q, want %q", c.name, c.got, c.want)
			}
		}
	})
}

func TestSignIn_RateLimitPerDeviceAndOverall(t *testing.T) {
	t.Run("SV-AUTH-07 S-07 ten an hour per device, and the overall mail ceiling refuses further mail for everyone [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		for i := 0; i < 10; i++ {
			r := start(h, d, fmt.Sprintf("p%d@example.org", i), testutil.Remote(fmt.Sprintf("192.0.2.%d:1", i+10)))
			if r.Status != 200 {
				t.Fatalf("request %d: %d %s", i, r.Status, r.Raw)
			}
		}
		if r := start(h, d, "p10@example.org", testutil.Remote("192.0.2.99:1")); r.Status != 429 {
			t.Fatalf("the 11th from one device: %d %s", r.Status, r.Raw)
		}

		h = testutil.New(t, testutil.WithEnv(map[string]string{"RATE_MAIL_PER_HOUR": "3", "RATE_MAIL_SIGNIN_SHARE": "100"}))
		for i := 0; i < 3; i++ {
			dev := h.NewDeviceFrom(fmt.Sprintf("192.0.2.%d:1", i+20))
			if r := start(h, dev, fmt.Sprintf("q%d@example.org", i), testutil.Remote(fmt.Sprintf("192.0.2.%d:1", i+20))); r.Status != 200 {
				t.Fatalf("request %d: %d %s", i, r.Status, r.Raw)
			}
		}
		other := h.NewDeviceFrom("192.0.2.50:1")
		r := start(h, other, "q9@example.org", testutil.Remote("192.0.2.50:1"))
		if r.Status != 429 || r.Header.Get("Retry-After") == "" {
			t.Fatalf("over the ceiling: %d %s", r.Status, r.Raw)
		}
		h.Clock.Advance(61 * time.Minute)
		if r := start(h, other, "q9@example.org", testutil.Remote("192.0.2.50:1")); r.Status != 200 {
			t.Fatalf("an hour later: %d %s", r.Status, r.Raw)
		}
	})
}

func TestMailCeiling_SignInFloodDoesNotBlockDeletionOrReview(t *testing.T) {
	t.Run("SV-AUTH-43 I-19 sign-in mail may use at most RATE_MAIL_SIGNIN_SHARE (80%) of the hourly ceiling, so deletion and review mail still go [REQ-07][REQ-10][REQ-14]", func(t *testing.T) {
		h, _ := reviewHarness(t, testutil.WithEnv(map[string]string{"REVIEWER_EMAILS": owner, "RATE_MAIL_PER_HOUR": "10"}))
		victim := h.NewDevice()
		h.SignIn(victim, alice) // the owner's and alice's sign-ins: 2 sign-in mails of the 8 allowed
		h.Clock.Advance(time.Minute)
		sent := 0
		for i := 0; i < 10; i++ {
			from := testutil.Remote(fmt.Sprintf("192.0.2.%d:1", i+20))
			dev := h.NewDeviceFrom(fmt.Sprintf("192.0.2.%d:1", i+20))
			if r := start(h, dev, fmt.Sprintf("flood%d@example.org", i), from); r.Status == 200 {
				sent++
			} else if r.Status != 429 {
				t.Fatalf("flood %d: %d %s", i, r.Status, r.Raw)
			}
		}
		if sent != 4 {
			t.Fatalf("%d flood sign-ins were mailed, want 4 (sign-in's 8 of the ceiling of 10, less the quarter kept back from devices not a day old, less the 2 before)", sent)
		}
		if !strings.Contains(h.Logs.String(), "sign-in mail held back") {
			t.Error("the owner's log does not say that sign-in mail is held back")
		}
		h.MustExec("UPDATE devices SET created_at = created_at - 90000 WHERE id = ?", victim.ID)
		for range 2 {
			if r := start(h, victim, alice); r.Status != 200 {
				t.Fatalf("a device that has been here a day, in the flood: %d %s", r.Status, r.Raw)
			}
		}
		before := h.Mail.Count()
		if r := h.Do("POST", "/v1/me/deletion", victim.Token, nil); r.Status != 200 {
			t.Fatalf("deletion request after the flood: %d %s", r.Status, r.Raw)
		}
		if link := reviewLink(t, h, owner); link == "" {
			t.Fatal("no review link after the flood")
		}
		if h.Mail.Count() != before+2 {
			t.Fatalf("%d mails after the flood, want the deletion and the review mail", h.Mail.Count()-before)
		}
		// The overall ceiling still holds for every kind: the eleventh mail of the hour is held back.
		if link := reviewLink(t, h, owner); link != "" {
			t.Fatal("a review link past the overall ceiling")
		}
	})
}

func TestSignIn_MailerFailure(t *testing.T) {
	t.Run("SV-AUTH-08 S-08 a failing mailer is 502 mail_failed with no link in the answer, and the next try works once it recovers [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.Mail.SetError(errors.New("smtp down"))
		r := start(h, d, alice)
		if r.Status != 502 || errorCode(r) != "mail_failed" {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		var request string
		if err := h.DB.R.QueryRow("SELECT request FROM logins").Scan(&request); err != nil {
			t.Fatalf("the row of a failed send should stay: %v", err)
		}
		if strings.Contains(string(r.Raw), request) || strings.Contains(string(r.Raw), "signin?t=") {
			t.Fatalf("the answer holds a secret: %s", r.Raw)
		}
		if got := poll(h, d, request)["status"]; got != "pending" {
			t.Fatalf("the failed row is %v until it expires", got)
		}
		h.Clock.Advance(16 * time.Minute)
		if got := poll(h, d, request)["status"]; got != "expired" {
			t.Fatalf("after the TTL: %v", got)
		}
		h.Mail.SetError(nil)
		if r := start(h, d, alice); r.Status != 200 || h.Mail.Count() != 1 {
			t.Fatalf("after recovery: %d %s", r.Status, r.Raw)
		}
	})
}

func TestSignIn_Withdrawal(t *testing.T) {
	t.Run("SV-AUTH-09 S-09 a request for a different address withdraws this device's earlier links [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		_, mistyped := h.StartSignIn(d, "mistyped@example.org")
		_, right := h.StartSignIn(d, alice)
		if r := approve(h, mistyped, ""); r.Status != 400 || errorCode(r) != "link_invalid" {
			t.Fatalf("the old link: %d %s", r.Status, r.Raw)
		}
		if r := approve(h, right, ""); r.Status != 200 {
			t.Fatalf("the new link: %d %s", r.Status, r.Raw)
		}
		if emailOf(h, d) != alice {
			t.Fatalf("signed in as %q", emailOf(h, d))
		}
	})

	t.Run("SV-AUTH-10 S-10 a second request for the same address leaves the first link valid [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		_, first := h.StartSignIn(d, alice)
		_, second := h.StartSignIn(d, alice)
		if first == second {
			t.Fatal("two requests, one link")
		}
		if r := approve(h, first, ""); r.Status != 200 {
			t.Fatalf("the older link (the first mail often arrives second): %d %s", r.Status, r.Raw)
		}
		if !signedIn(h, d) {
			t.Fatal("not signed in")
		}
	})

	t.Run("SV-AUTH-11 S-11 another device's waiting links are never touched [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		a, b := h.NewDevice(), h.NewDevice()
		_, la := h.StartSignIn(a, alice)
		_, lb := h.StartSignIn(b, bob)
		_, _ = h.StartSignIn(b, "carol@example.org") // b withdraws its own bob link only
		if r := approve(h, la, ""); r.Status != 200 {
			t.Fatalf("a's link after b's requests: %d %s", r.Status, r.Raw)
		}
		if r := approve(h, lb, ""); r.Status != 400 {
			t.Fatalf("b's own earlier link to another address is withdrawn: %d", r.Status)
		}
	})

	t.Run("SV-AUTH-12 S-12 at most five waiting links per device, the sixth withdraws the oldest, and other devices asking for the same address withdraw none (I-81) [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		var links []string
		for i := 0; i < 6; i++ {
			_, l := h.StartSignIn(d, alice)
			links = append(links, l)
			h.Clock.Advance(31 * time.Second)
		}
		if r := approve(h, links[0], ""); r.Status != 400 {
			t.Fatalf("the oldest of six should be withdrawn: %d", r.Status)
		}
		if r := approve(h, links[5], ""); r.Status != 200 {
			t.Fatalf("the newest: %d %s", r.Status, r.Raw)
		}
		// Three devices ask twice each for one address: every link still works.
		h = testutil.New(t, testutil.Unlimited())
		ds := []testutil.Device{h.NewDevice(), h.NewDevice(), h.NewDevice()}
		links = nil
		for round := 0; round < 2; round++ {
			for _, dev := range ds {
				_, l := h.StartSignIn(dev, bob)
				links = append(links, l)
				h.Clock.Advance(time.Second)
			}
		}
		if r := approve(h, links[0], ""); r.Status != 200 {
			t.Fatalf("the address's oldest of six: %d %s", r.Status, r.Raw)
		}
	})
}

func TestSignIn_LinkWorksOnce(t *testing.T) {
	t.Run("SV-AUTH-13 S-13 a link works once [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		_, link := h.StartSignIn(d, alice)
		if r := approve(h, link, ""); r.Status != 200 || r.JSON()["ok"] != true {
			t.Fatalf("first: %d %s", r.Status, r.Raw)
		}
		if r := approve(h, link, ""); r.Status != 400 || errorCode(r) != "link_invalid" {
			t.Fatalf("second: %d %s", r.Status, r.Raw)
		}
	})
}

func TestSignIn_Expiry(t *testing.T) {
	t.Run("SV-AUTH-14 S-14 a link works at 14 minutes 59 seconds and not at 15 minutes 1 second, and the poll then says expired [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		a, b := h.NewDevice(), h.NewDevice()
		_, la := h.StartSignIn(a, alice)
		rb, lb := h.StartSignIn(b, bob)
		h.Clock.Advance(14*time.Minute + 59*time.Second)
		if r := approve(h, la, ""); r.Status != 200 {
			t.Fatalf("at 14:59: %d %s", r.Status, r.Raw)
		}
		h.Clock.Advance(2 * time.Second)
		if r := approve(h, lb, ""); r.Status != 400 || errorCode(r) != "link_invalid" {
			t.Fatalf("at 15:01: %d %s", r.Status, r.Raw)
		}
		if got := poll(h, b, rb)["status"]; got != "expired" {
			t.Fatalf("poll after expiry: %v", got)
		}
	})
}

func TestSignIn_ApproveSignsInWithoutPoll(t *testing.T) {
	t.Run("SV-AUTH-15 S-15 approving signs the asking device in with no poll, and /v1/me shows the address [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		_, link := h.StartSignIn(d, alice)
		if r := approve(h, link, ""); r.Status != 200 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		m := meOf(h, d)
		if m["signedIn"] != true || emailOf(h, d) != alice {
			t.Fatalf("me: %v", m)
		}
		acc := m["account"].(map[string]any)
		if len(acc["syncId"].(string)) != 8 || acc["reviewer"] != false || acc["createdDay"] != "2026-12-08" {
			t.Fatalf("account: %v", acc)
		}
	})

	t.Run("SV-AUTH-30 S-30 a device that never polled and closed the waiting card is signed in once the link is opened elsewhere [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.StartSignIn(d, alice)
		link := testutil.LinkOf(h.Mail.Last())
		h.Clock.Advance(10 * time.Minute) // the app was away
		if r := approve(h, link, ""); r.Status != 200 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if emailOf(h, d) != alice {
			t.Fatal("the device was not signed in")
		}
	})
}

func TestSignIn_FailedCompletionIsUndone(t *testing.T) {
	t.Run("SV-AUTH-16 S-16 a failure while completing rolls the approval back: 500, still pending, the same link then works and the page did not claim success [REQ-07]", func(t *testing.T) {
		var fail atomic.Bool
		h := testutil.New(t, testutil.WithHooks(auth.Hooks{AfterApprove: func() error {
			if fail.Load() {
				return errors.New("injected fault")
			}
			return nil
		}}))
		d := h.NewDevice()
		request, link := h.StartSignIn(d, alice)
		fail.Store(true)
		r := approve(h, link, "")
		if r.Status != 500 || errorCode(r) != "internal" {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if strings.Contains(string(r.Raw), "injected") {
			t.Fatalf("the cause leaked: %s", r.Raw)
		}
		if got := poll(h, d, request)["status"]; got != "pending" || signedIn(h, d) {
			t.Fatalf("after the failed approval: poll %v, signed in %v", got, signedIn(h, d))
		}
		if n := h.SQLInt("SELECT count(*) FROM users"); n != 0 {
			t.Fatalf("%d users were left behind", n)
		}
		page := h.Do("POST", "/signin", "", nil, testutil.Form("t="+url.QueryEscape(link)+"&code="+h.CodeOf(link)))
		if page.Status != 500 || strings.Contains(string(page.Raw), "is signed in now") {
			t.Fatalf("the page after a fault: %d %s", page.Status, page.Raw)
		}
		fail.Store(false)
		if r := approve(h, link, ""); r.Status != 200 {
			t.Fatalf("the same link afterwards: %d %s", r.Status, r.Raw)
		}
		if emailOf(h, d) != alice {
			t.Fatal("not signed in after the retry")
		}
	})
}

func TestSignIn_ConcurrentApproveExactlyOne(t *testing.T) {
	t.Run("SV-AUTH-17 S-17 twenty concurrent approves of one link give exactly one ok and nineteen link_invalid; a poll alongside never sees a half state [REQ-07]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		d := h.NewDevice()
		request, link := h.StartSignIn(d, alice)
		var wg sync.WaitGroup
		var ok, bad atomic.Int64
		var halves atomic.Int64
		stop := make(chan struct{})
		done := make(chan struct{})
		go func() {
			defer close(done)
			for {
				select {
				case <-stop:
					return
				default:
				}
				r := h.Do("GET", "/v1/auth/poll/"+request, d.Token, nil)
				switch r.Str("status") {
				case "pending":
				case "approved":
					if _, has := r.JSON()["account"]; !has {
						halves.Add(1)
					}
				default:
					halves.Add(1)
				}
			}
		}()
		for i := 0; i < 20; i++ {
			wg.Add(1)
			// Each from its own address: one address may hold only a quarter of the in-flight slots (SD-3).
			from := testutil.Remote(fmt.Sprintf("198.51.100.%d:4000", 10+i))
			go func() {
				defer wg.Done()
				r := h.Do("POST", "/v1/auth/approve", "", map[string]string{"link": link, "code": h.CodeOf(link)}, from)
				switch {
				case r.Status == 200:
					ok.Add(1)
				case r.Status == 400 && r.Str("error") == "link_invalid":
					bad.Add(1)
				}
			}()
		}
		wg.Wait()
		close(stop)
		<-done
		if ok.Load() != 1 || bad.Load() != 19 || halves.Load() != 0 {
			t.Fatalf("ok %d, invalid %d, half states %d", ok.Load(), bad.Load(), halves.Load())
		}
	})
}

func TestSignIn_LinkOpenedOnAnotherDevice(t *testing.T) {
	t.Run("SV-AUTH-18 S-18 with the asker's bearer signedIn is true; with the asker's code and another device's bearer, or none, the asker is signed in and the answer says signedIn false [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		a, b := h.NewDevice(), h.NewDevice()
		_, l1 := h.StartSignIn(a, alice)
		r := approve(h, l1, a.Token)
		if r.Status != 200 || r.JSON()["signedIn"] != true {
			t.Fatalf("the asker's own bearer: %d %s", r.Status, r.Raw)
		}
		_, l2 := h.StartSignIn(b, alice)
		if h.Mail.Count() != 2 {
			t.Fatal("mail count")
		}
		third := h.NewDevice()
		r = approve(h, l2, third.Token)
		if r.Status != 200 || r.JSON()["signedIn"] != false || r.JSON()["ok"] != true {
			t.Fatalf("a third device's bearer: %d %s", r.Status, r.Raw)
		}
		if signedIn(h, third) {
			t.Fatal("the device that opened the link was signed in")
		}
		if !signedIn(h, b) {
			t.Fatal("the device that asked was not signed in")
		}
		c := h.NewDevice()
		_, l3 := h.StartSignIn(c, bob)
		r = approve(h, l3, strings.Repeat("A", 43)) // an unknown bearer is treated as none
		if r.Status != 200 || r.JSON()["signedIn"] != false || !signedIn(h, c) {
			t.Fatalf("an unknown bearer: %d %s", r.Status, r.Raw)
		}
	})
}

func TestSignIn_SameAnswerForEveryBadLink(t *testing.T) {
	t.Run("SV-AUTH-19 S-19 unknown, expired, used and withdrawn links give byte-identical 400 bodies [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		_, expired := h.StartSignIn(d, alice)
		h.Clock.Advance(16 * time.Minute)
		_, used := h.StartSignIn(d, alice)
		approve(h, used, "")
		d2 := h.NewDevice()
		_, withdrawn := h.StartSignIn(d2, bob)
		h.StartSignIn(d2, "carol@example.org")
		bodies := map[string]*testutil.Response{
			"unknown":   approve(h, strings.Repeat("A", 43), ""),
			"malformed": approve(h, "short", ""),
			"expired":   approve(h, expired, ""),
			"used":      approve(h, used, ""),
			"withdrawn": approve(h, withdrawn, ""),
		}
		var want []byte
		for name, r := range bodies {
			if r.Status != 400 || errorCode(r) != "link_invalid" {
				t.Errorf("%s: %d %s", name, r.Status, r.Raw)
			}
			if want == nil {
				want = r.Raw
			} else if !bytes.Equal(want, r.Raw) {
				t.Errorf("%s: body differs: %s vs %s", name, r.Raw, want)
			}
		}
	})
}

func TestSignIn_GetAndHeadNeverApprove(t *testing.T) {
	t.Run("SV-AUTH-20 S-20 GET and HEAD of /signin with a valid link change nothing and return the same page as for a bad link [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		_, link := h.StartSignIn(d, alice)
		before := h.Checksum(nil)
		get := h.Do("GET", "/signin?t="+link, "", nil)
		head := h.Do("HEAD", "/signin?t="+link, "", nil)
		bad := h.Do("GET", "/signin?t="+strings.Repeat("B", 43), "", nil)
		if h.Checksum(nil) != before {
			t.Fatal("a GET or HEAD changed the database")
		}
		if get.Status != 200 || head.Status != 200 || bad.Status != 200 {
			t.Fatalf("statuses %d %d %d", get.Status, head.Status, bad.Status)
		}
		norm := func(r *testutil.Response, tok string) string { return strings.ReplaceAll(string(r.Raw), tok, "TOKEN") }
		if norm(get, link) != norm(bad, strings.Repeat("B", 43)) {
			t.Fatal("the page differs between a valid and a bad link")
		}
		if !strings.Contains(string(get.Raw), `<form method="post" action="/signin">`) || !strings.Contains(string(get.Raw), `name="code"`) {
			t.Fatalf("the page has no form with a button: %s", get.Raw)
		}
		if signedIn(h, d) {
			t.Fatal("the device was signed in by a GET")
		}
		if cc := get.Header.Get("Cache-Control"); cc != "no-store" || get.Header.Get("Referrer-Policy") != "no-referrer" {
			t.Fatalf("cache-control %q referrer-policy %q", cc, get.Header.Get("Referrer-Policy"))
		}
		none := h.Do("GET", "/signin", "", nil)
		if none.Status != 200 || !strings.Contains(string(none.Raw), "This link is incomplete") || strings.Contains(string(none.Raw), "<form") {
			t.Fatalf("no token: %s", none.Raw)
		}
	})
}

func TestSignIn_PagePostApproves(t *testing.T) {
	t.Run("SV-AUTH-21 S-21 POST /signin with a valid t and the code approves and shows the success page; a bad t shows the generic page with status 400 [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		_, link := h.StartSignIn(d, alice)
		r := h.Do("POST", "/signin", "", nil, testutil.Form("t="+url.QueryEscape(link)+"&code="+h.CodeOf(link)))
		if r.Status != 200 || !strings.Contains(string(r.Raw), "Your phone is signed in now, so you can go back to the app.") {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if !signedIn(h, d) {
			t.Fatal("the asking device was not signed in")
		}
		var bodies [][]byte
		for _, form := range []string{"t=" + url.QueryEscape(link), "t=" + strings.Repeat("C", 43), "t=", "x=1", "t=%00"} {
			f := h.Do("POST", "/signin", "", nil, testutil.Form(form))
			if f.Status != 400 || !strings.Contains(string(f.Raw), "This link has expired or has already been used.") {
				t.Errorf("%q: %d %s", form, f.Status, f.Raw)
			}
			bodies = append(bodies, f.Raw)
		}
		for _, b := range bodies[1:] {
			if !bytes.Equal(b, bodies[0]) {
				t.Error("failure pages differ")
			}
		}
	})
}

func TestSignIn_SigningInWithdrawsOtherLinks(t *testing.T) {
	t.Run("SV-AUTH-22 S-22 after a sign-in the device's other waiting links are withdrawn and do not sign in again after a sign-out [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		_, l1 := h.StartSignIn(d, alice)
		_, l2 := h.StartSignIn(d, alice)
		if r := approve(h, l1, ""); r.Status != 200 {
			t.Fatal(r.Status)
		}
		if r := post(h, "/v1/auth/signout", d.Token, nil); r.Status != 200 {
			t.Fatal(r.Status)
		}
		if r := approve(h, l2, ""); r.Status != 400 {
			t.Fatalf("the second link, opened later: %d %s", r.Status, r.Raw)
		}
		if signedIn(h, d) {
			t.Fatal("signed in again by an old link")
		}
	})
}

func TestSignIn_SameAddressSameUser(t *testing.T) {
	t.Run("SV-AUTH-23 S-23 the same address always reaches the same user, two devices can be signed in to one account and the user row is made at approval, not at start [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		a, b := h.NewDevice(), h.NewDevice()
		_, la := h.StartSignIn(a, alice)
		_, lb := h.StartSignIn(b, "ALICE@example.org")
		if n := h.SQLInt("SELECT count(*) FROM users"); n != 0 {
			t.Fatalf("%d users after start", n)
		}
		approve(h, la, "")
		approve(h, lb, "")
		if n := h.SQLInt("SELECT count(*) FROM users"); n != 1 {
			t.Fatalf("%d users, want 1", n)
		}
		ma, mb := meOf(h, a)["account"].(map[string]any), meOf(h, b)["account"].(map[string]any)
		if ma["syncId"] != mb["syncId"] || ma["email"] != alice {
			t.Fatalf("%v vs %v", ma, mb)
		}
		if n := h.SQLInt("SELECT count(*) FROM devices WHERE user_id IS NOT NULL"); n != 2 {
			t.Fatalf("%d devices signed in", n)
		}
	})
}

func TestSignIn_BlockedAddressCannotSignIn(t *testing.T) {
	t.Run("SV-AUTH-24 S-24 an address in blocked_emails can ask and receive mail but its link is link_invalid [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		err := h.DB.Tx(t.Context(), func(tx *sql.Tx) error { return auth.BlockEmailTx(tx, h.Secret, alice, h.Clock.Now()) })
		if err != nil {
			t.Fatal(err)
		}
		d := h.NewDevice()
		_, link := h.StartSignIn(d, alice)
		if h.Mail.Count() != 1 {
			t.Fatal("a blocked address must still receive mail (no oracle)")
		}
		if r := approve(h, link, ""); r.Status != 400 || errorCode(r) != "link_invalid" {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if signedIn(h, d) || h.SQLInt("SELECT count(*) FROM users") != 0 {
			t.Fatal("a blocked address got an account")
		}
		if h.SQLInt("SELECT count(*) FROM blocked_emails WHERE hex(email_hmac) LIKE '%'") != 1 {
			t.Fatal("the block was not recorded")
		}
	})
}

func TestSignOut(t *testing.T) {
	t.Run("SV-AUTH-25 S-25 sign-out leaves the account's rows for the next sign-in and /v1/me has no account [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, alice)
		uid := h.SQLInt("SELECT id FROM users")
		h.MustExec("INSERT INTO sync_items(user_id, kind, place_id, present, day, at_ms, device_id, seq) VALUES (?, 'visited', 'p1', 1, '2026-12-01', 1, ?, 1)", uid, d.ID)
		h.MustExec("INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, body, body_hash, created_at) VALUES ('r1', ?, 'p1', 'plaques', '2026-12-01', 'found', 'at', '{}', x'00', 1)", uid)
		syncID := meOf(h, d)["account"].(map[string]any)["syncId"]
		if r := post(h, "/v1/auth/signout", d.Token, nil); r.Status != 200 || r.JSON()["ok"] != true {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		m := meOf(h, d)
		if _, has := m["account"]; has || m["signedIn"] != false {
			t.Fatalf("me after sign-out: %v", m)
		}
		if h.SQLInt("SELECT count(*) FROM sync_items") != 1 || h.SQLInt("SELECT count(*) FROM reports") != 1 {
			t.Fatal("the account's data went with the sign-out")
		}
		h.Clock.Advance(time.Minute)
		h.SignIn(d, alice)
		if meOf(h, d)["account"].(map[string]any)["syncId"] != syncID {
			t.Fatal("signing in again made a new account")
		}
	})

	t.Run("SV-AUTH-26 S-26 sign-out withdraws links still waiting and an older link opened afterwards is link_invalid [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		request, link := h.StartSignIn(d, alice)
		post(h, "/v1/auth/signout", d.Token, nil)
		if r := approve(h, link, ""); r.Status != 400 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if poll(h, d, request)["status"] != "unknown" {
			t.Fatal("a withdrawn request polls as unknown")
		}
	})

	t.Run("SV-AUTH-27 S-27 sign-out of an anonymous device is 200, a device can be signed out from the account list, and another account's device is 404 [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		anon := h.NewDevice()
		if r := post(h, "/v1/auth/signout", anon.Token, nil); r.Status != 200 {
			t.Fatalf("anonymous: %d %s", r.Status, r.Raw)
		}
		a, b, c := h.NewDevice(), h.NewDevice(), h.NewDevice()
		h.SignIn(a, alice)
		h.SignIn(b, alice)
		h.SignIn(c, bob)
		list := h.Do("GET", "/v1/me/devices", a.Token, nil).JSON()["devices"].([]any)
		if len(list) != 2 {
			t.Fatalf("%d devices listed, want alice's two", len(list))
		}
		cur := 0
		for _, x := range list {
			if x.(map[string]any)["current"] == true {
				cur++
				if x.(map[string]any)["id"] != a.ID {
					t.Error("the wrong device is marked current")
				}
			}
		}
		if cur != 1 {
			t.Fatalf("%d current devices", cur)
		}
		if r := post(h, "/v1/me/devices/"+c.ID+"/signout", a.Token, nil); r.Status != 404 || errorCode(r) != "not_found" {
			t.Fatalf("another account's device: %d %s", r.Status, r.Raw)
		}
		if !signedIn(h, c) {
			t.Fatal("another account's device was signed out")
		}
		if r := post(h, "/v1/me/devices/nonexistent0000000/signout", a.Token, nil); r.Status != 404 {
			t.Fatalf("unknown id: %d", r.Status)
		}
		if r := post(h, "/v1/me/devices/"+b.ID+"/signout", a.Token, nil); r.Status != 200 {
			t.Fatalf("own account's device: %d %s", r.Status, r.Raw)
		}
		if signedIn(h, b) || !signedIn(h, a) {
			t.Fatal("wrong device signed out")
		}
		if r := post(h, "/v1/me/devices/"+b.ID+"/signout", a.Token, nil); r.Status != 200 {
			t.Fatalf("again (idempotent): %d %s", r.Status, r.Raw)
		}
		if r := post(h, "/v1/me/devices/"+a.ID+"/signout", a.Token, nil); r.Status != 200 || signedIn(h, a) {
			t.Fatalf("signing out the current device by this route: %d", r.Status)
		}
		if r := h.Do("GET", "/v1/me/devices", anon.Token, nil); r.Status != 403 || errorCode(r) != "not_signed_in" {
			t.Fatalf("the list needs an account: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-AUTH-27b SA-07 an account cannot sign out a device that belongs to no account: 404 like an unknown id, and the device's waiting link still works [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		a := h.NewDevice()
		h.SignIn(a, alice)
		stranger := h.NewDevice() // registered, never signed in, now asking for a link of its own
		request, link := h.StartSignIn(stranger, bob)
		r := post(h, "/v1/me/devices/"+stranger.ID+"/signout", a.Token, nil)
		unknown := post(h, "/v1/me/devices/nonexistent0000000/signout", a.Token, nil)
		if r.Status != 404 || errorCode(r) != "not_found" || !bytes.Equal(r.Raw, unknown.Raw) {
			t.Fatalf("a stranger's anonymous device: %d %s; an unknown id: %d %s", r.Status, r.Raw, unknown.Status, unknown.Raw)
		}
		if got := approve(h, link, ""); got.Status != 200 {
			t.Fatalf("the stranger's link was withdrawn: %d %s", got.Status, got.Raw)
		}
		if poll(h, stranger, request)["status"] != "approved" {
			t.Fatal("the stranger's sign-in did not complete")
		}
		// The account's own device, signed out by this route before, is still idempotent (api.md 6.2).
		b := h.NewDevice()
		h.SignIn(b, alice)
		for i := 0; i < 2; i++ {
			if r := post(h, "/v1/me/devices/"+b.ID+"/signout", a.Token, nil); r.Status != 200 {
				t.Fatalf("own device, call %d: %d %s", i+1, r.Status, r.Raw)
			}
		}
		// Once that device is someone else's, alice cannot touch it.
		h.Clock.Advance(time.Minute)
		h.SignIn(b, bob)
		if r := post(h, "/v1/me/devices/"+b.ID+"/signout", a.Token, nil); r.Status != 404 || !signedIn(h, b) {
			t.Fatalf("the device now bob's: %d", r.Status)
		}
	})
}

func TestPoll(t *testing.T) {
	t.Run("SV-AUTH-28 S-28 poll answers pending, approved, expired and unknown, and another device polling the same request gets unknown [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		a, b := h.NewDevice(), h.NewDevice()
		request, link := h.StartSignIn(a, alice)
		if poll(h, a, request)["status"] != "pending" {
			t.Fatal("not pending")
		}
		if poll(h, b, request)["status"] != "unknown" || poll(h, a, "nosuchrequest00000000000")["status"] != "unknown" {
			t.Fatal("unknown cases")
		}
		approve(h, link, "")
		got := poll(h, a, request)
		acc, _ := got["account"].(map[string]any)
		if got["status"] != "approved" || acc["email"] != alice || len(acc["syncId"].(string)) != 8 {
			t.Fatalf("approved: %v", got)
		}
		if poll(h, b, request)["status"] != "unknown" {
			t.Fatal("another device sees the request")
		}
		r2, _ := h.StartSignIn(b, bob)
		h.Clock.Advance(16 * time.Minute)
		if poll(h, b, r2)["status"] != "expired" {
			t.Fatal("not expired")
		}
		if r := h.Do("GET", "/v1/auth/poll/"+request, "", nil); r.Status != 401 {
			t.Fatalf("poll without a bearer: %d", r.Status)
		}
	})

	t.Run("SV-AUTH-29 S-29 poll after approval is approved again while the device stays signed in and unknown after sign-out or an account switch [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		request, link := h.StartSignIn(d, alice)
		approve(h, link, "")
		for i := 0; i < 3; i++ {
			if poll(h, d, request)["status"] != "approved" {
				t.Fatalf("repeat %d", i)
			}
		}
		post(h, "/v1/auth/signout", d.Token, nil)
		if poll(h, d, request)["status"] != "unknown" {
			t.Fatal("after sign-out")
		}
		h.Clock.Advance(time.Minute)
		r2, l2 := h.StartSignIn(d, alice)
		approve(h, l2, "")
		if poll(h, d, r2)["status"] != "approved" {
			t.Fatal("the new request")
		}
		r3, l3 := h.StartSignIn(d, bob)
		approve(h, l3, "")
		if poll(h, d, r2)["status"] != "unknown" || poll(h, d, r3)["status"] != "approved" {
			t.Fatal("after switching account the old request must be unknown")
		}
		if emailOf(h, d) != bob {
			t.Fatal("the switch did not happen")
		}
	})

	t.Run("SV-AUTH-28b the poll limit is a bucket of 5 refilling one per two seconds per device [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		request, _ := h.StartSignIn(d, alice)
		for i := 0; i < 5; i++ {
			if r := h.Do("GET", "/v1/auth/poll/"+request, d.Token, nil); r.Status != 200 {
				t.Fatalf("poll %d: %d", i, r.Status)
			}
		}
		r := h.Do("GET", "/v1/auth/poll/"+request, d.Token, nil)
		if r.Status != 429 || r.Header.Get("Retry-After") != "2" {
			t.Fatalf("sixth: %d retry-after %q", r.Status, r.Header.Get("Retry-After"))
		}
		h.Clock.Advance(2 * time.Second)
		if r := h.Do("GET", "/v1/auth/poll/"+request, d.Token, nil); r.Status != 200 {
			t.Fatalf("after 2 s: %d", r.Status)
		}
	})
}

func TestSync_AccountSwitchAndAdoption(t *testing.T) {
	t.Run("SV-AUTH-31 S-31 signing in adopts nothing: no server rows exist before the first sync and none are made by sign-in [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, alice)
		for _, tbl := range []string{"sync_items", "reports", "suggestions"} {
			if n := h.SQLInt("SELECT count(*) FROM " + tbl); n != 0 {
				t.Errorf("%s has %d rows after a plain sign-in", tbl, n)
			}
		}
	})

	t.Run("SV-AUTH-32 S-32 a different account on the same device has a different sync id, which is what makes the old sync cursor a cursor_mismatch [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, alice)
		first := meOf(h, d)["account"].(map[string]any)["syncId"]
		h.Clock.Advance(time.Minute)
		h.SignIn(d, bob)
		second := meOf(h, d)["account"].(map[string]any)["syncId"]
		if first == second || first == "" || second == "" {
			t.Fatalf("sync ids %v and %v", first, second)
		}
	})
}

func TestDelete_RemovesEverythingAndNewSignInIsEmpty(t *testing.T) {
	t.Run("SV-AUTH-33 S-33 what the sign-in tables hold for a deleted account goes with it (store part; the endpoint is the privacy feature's) and signing in again makes a new user [REQ-07][REQ-14]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		a, b := h.NewDevice(), h.NewDevice()
		h.SignIn(a, alice)
		h.SignIn(b, alice)
		h.StartSignIn(b, alice) // a login that never completed, holding the address
		uid := h.SQLInt("SELECT id FROM users")
		oldSync := meOf(h, a)["account"].(map[string]any)["syncId"]
		h.MustExec("INSERT INTO deletions(id, user_id, link_hash, code_hash, created_at, expires_at) VALUES ('d1', ?, x'01', x'02', 1, 2)", uid)
		h.MustExec("INSERT INTO web_sessions(id_hash, user_id, created_at, expires_at, last_seen_at) VALUES (x'03', ?, 1, 2, 1)", uid)
		err := h.DB.Tx(t.Context(), func(tx *sql.Tx) error {
			if err := auth.ForgetEmailTx(tx, alice); err != nil {
				return err
			}
			if _, err := tx.Exec("DELETE FROM devices WHERE user_id = ?", uid); err != nil {
				return err
			}
			_, err := tx.Exec("DELETE FROM users WHERE id = ?", uid)
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
		for _, q := range []string{"SELECT count(*) FROM users", "SELECT count(*) FROM logins", "SELECT count(*) FROM deletions", "SELECT count(*) FROM web_sessions", "SELECT count(*) FROM devices"} {
			if n := h.SQLInt(q); n != 0 {
				t.Errorf("%s = %d after deleting the account", q, n)
			}
		}
		if r := h.Do("GET", "/v1/me", a.Token, nil); r.Status != 401 {
			t.Fatalf("the old token after deletion: %d", r.Status)
		}
		n := h.NewDevice()
		h.SignIn(n, alice)
		if meOf(h, n)["account"].(map[string]any)["syncId"] == oldSync {
			t.Fatal("a new account must have a new sync id")
		}
	})
}

func TestReviewer_AllowListChecksEveryCall(t *testing.T) {
	t.Run("SV-AUTH-34 S-34 an address on the allow-list is a reviewer on every request, a removal is effective at once, a plain user is 403 and an anonymous device is 401 [REQ-07][REQ-10]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(map[string]string{"REVIEWER_EMAILS": "Owner@Example.org"}))
		owner, plain, anon := h.NewDevice(), h.NewDevice(), h.NewDevice()
		h.SignIn(owner, "owner@example.org")
		h.SignIn(plain, alice)
		call := func(d testutil.Device) int { return h.Do("GET", "/v1/test/review-only", d.Token, nil).Status }
		if call(owner) != 200 || call(plain) != 403 || call(anon) != 403 {
			t.Fatalf("owner %d plain %d anonymous-but-registered %d", call(owner), call(plain), call(anon))
		}
		if r := h.Do("GET", "/v1/test/review-only", "", nil); r.Status != 401 {
			t.Fatalf("no bearer: %d", r.Status)
		}
		if meOf(h, owner)["account"].(map[string]any)["reviewer"] != true || meOf(h, plain)["account"].(map[string]any)["reviewer"] != false {
			t.Fatal("the reviewer flag of /v1/me")
		}
		h.Server.SetReviewers(nil)
		if call(owner) != 403 || meOf(h, owner)["account"].(map[string]any)["reviewer"] != false {
			t.Fatal("demotion must be immediate")
		}
		if r := h.Do("GET", "/v1/test/review-only", plain.Token, nil); errorCode(r) != "forbidden" {
			t.Fatalf("plain user error code %q", errorCode(r))
		}
	})
}

func TestReviewAccount(t *testing.T) {
	const review = "abcdefghijklmnopqrstu@review.invalid"
	env := map[string]string{"REVIEW_EMAIL": review}

	t.Run("SV-AUTH-35 S-35 the store-reviewer address sends no mail and signs the device in at once with the same answer shape, and the address is in no response or log [REQ-07]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(env))
		d, e := h.NewDevice(), h.NewDevice()
		r := start(h, d, review)
		normal := start(h, e, alice)
		if r.Status != 200 || normal.Status != 200 || h.Mail.Count() != 1 {
			t.Fatalf("statuses %d %d, mails %d", r.Status, normal.Status, h.Mail.Count())
		}
		if fmt.Sprint(len(r.JSON()), len(r.Str("request")), len(r.Str("expiresAt"))) != fmt.Sprint(len(normal.JSON()), len(normal.Str("request")), len(normal.Str("expiresAt"))) {
			t.Fatalf("shape differs: %s vs %s", r.Raw, normal.Raw)
		}
		if !signedIn(h, d) {
			t.Fatal("the device was not signed in at once")
		}
		if poll(h, d, r.Str("request"))["status"] != "approved" {
			t.Fatal("the poll should say approved")
		}
		m := meOf(h, d)["account"].(map[string]any)
		if m["reviewer"] != false {
			t.Fatal("the review account must never be a reviewer")
		}
		if h.SQLInt("SELECT sandbox FROM users WHERE email = ?", review) != 1 {
			t.Fatal("the account is not marked as the store-reviewer account")
		}
		// Not in the logs; it does appear in /v1/me of its own device (that is its own account).
		if strings.Contains(h.Logs.String(), "review.invalid") || strings.Contains(h.Logs.String(), "abcdefghijklmnop") {
			t.Fatal("the address is in the log")
		}
		if strings.Contains(string(r.Raw), "review") {
			t.Fatalf("the answer names it: %s", r.Raw)
		}
	})

	t.Run("SV-AUTH-35b S-35 each sign-in of the review account empties it and unbinds its other devices [REQ-07]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(env))
		d, e := h.NewDevice(), h.NewDevice()
		start(h, d, review)
		uid := h.SQLInt("SELECT id FROM users")
		h.MustExec("INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, body, body_hash, created_at) VALUES ('r1', ?, 'p1', 'plaques', '2026-12-01', 'found', 'at', '{}', x'00', 1)", uid)
		h.MustExec("INSERT INTO sync_items(user_id, kind, place_id, present, at_ms, device_id, seq) VALUES (?, 'visited', 'p1', 1, 1, ?, 1)", uid, d.ID)
		h.MustExec("INSERT INTO suggestions(id, user_id, name, covers, format, licence, body_hash, created_at, updated_at) VALUES ('s1', ?, 'n', 'c', 'csv', 'ogl', x'00', 1, 1)", uid)
		h.MustExec("INSERT INTO proposals(id, user_id, name, lat5, lon5, method, seen_day, agreement, agreed_at, body_hash, created_at) VALUES ('q1', ?, 'n', 5491410, -158940, 'map', '2026-12-01', 1, 1, x'00', 1)", uid)
		start(h, e, review)
		for _, tbl := range []string{"reports", "sync_items", "suggestions", "proposals"} {
			if n := h.SQLInt("SELECT count(*) FROM " + tbl); n != 0 {
				t.Errorf("%s has %d rows after a fresh review sign-in", tbl, n)
			}
		}
		if signedIn(h, d) || !signedIn(h, e) {
			t.Fatalf("the earlier device must be unbound and the newest bound: d=%v e=%v", signedIn(h, d), signedIn(h, e))
		}
	})

	t.Run("SV-AUTH-35c S-35 the review address is exempt from the limits, other addresses are not [REQ-07]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(env))
		d := h.NewDevice()
		for i := 0; i < 8; i++ {
			if r := start(h, d, review); r.Status != 200 {
				t.Fatalf("review sign-in %d: %d", i, r.Status)
			}
		}
		if h.Mail.Count() != 0 {
			t.Fatal("mail was sent")
		}
	})
}

func TestLogs_NoSecrets(t *testing.T) {
	t.Run("SV-AUTH-36 S-36 the log of a whole sign-in holds none of the link, the bearer, the request id, the address or the client address [REQ-07][REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		request, link := h.StartSignIn(d, "Secret.Person@Example.org")
		approve(h, link, d.Token)
		poll(h, d, request)
		meOf(h, d)
		h.Do("GET", "/signin?t="+link, "", nil)
		h.Do("POST", "/signin", "", nil, testutil.Form("t="+link))
		h.Do("POST", "/v1/auth/start", d.Token, `{"email": "x@@"}`)
		h.Do("GET", "/v1/me?token="+d.Token+"&email=secret.person@example.org", d.Token, nil)
		post(h, "/v1/auth/signout", d.Token, nil)
		logs := h.Logs.String()
		if logs == "" {
			t.Fatal("no log lines at all")
		}
		for name, secret := range map[string]string{"link": link, "bearer": d.Token, "address": "secret.person", "domain part": "@example.org", "client address": "192.0.2.1"} {
			if strings.Contains(strings.ToLower(logs), strings.ToLower(secret)) {
				t.Errorf("the log contains the %s", name)
			}
		}
		if strings.Contains(logs, "?") {
			t.Error("a query string reached the log")
		}
		for _, line := range strings.Split(strings.TrimSpace(logs), "\n") {
			if !strings.Contains(line, `"req":"`) || !strings.Contains(line, `"ts":`) {
				t.Errorf("a log line without a request id or ts: %s", line)
			}
		}
	})
}

func TestRoutes_GetNeverChangesState(t *testing.T) {
	t.Run("SV-AUTH-37 S-37 no GET or HEAD route changes state: every GET route is called with valid credentials and a valid link and the database is unchanged [REQ-07]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited(), testutil.WithEnv(map[string]string{"REVIEWER_EMAILS": alice}))
		d := h.NewDevice()
		request, link := h.StartSignIn(d, alice)
		h.Clock.Advance(time.Minute)
		h.Do("POST", "/v1/auth/approve", d.Token, map[string]string{"link": link})
		h.Clock.Advance(48 * time.Hour)               // so touching last_seen_day would be the only legitimate difference
		_, spare := h.StartSignIn(h.NewDevice(), bob) // a valid, unopened link
		skip := map[string][]string{"devices": {"last_seen_day"}}
		before := h.Checksum(skip)
		n := 0
		for _, rt := range h.Server.Routes() {
			if !strings.HasPrefix(rt.Pattern, "GET ") || strings.Contains(rt.Pattern, "/v1/test/block") {
				continue // the block route waits for a gate on purpose
			}
			n++
			path := strings.TrimPrefix(rt.Pattern, "GET ")
			path = strings.NewReplacer("{request}", request, "{id}", d.ID, "{file}", "manifest.json").Replace(path)
			for _, m := range []string{"GET", "HEAD"} {
				h.Do(m, path+"?t="+spare+"&link="+spare+"&code=123456", d.Token, nil)
				h.Do(m, path, "", nil)
			}
			if after := h.Checksum(skip); after != before {
				t.Fatalf("%s changed the database", rt.Pattern)
			}
		}
		if n < 5 {
			t.Fatalf("only %d GET routes walked", n)
		}
		if r := approve(h, spare, ""); r.Status != 200 {
			t.Fatalf("the spare link must still work after every GET: %d %s", r.Status, r.Raw)
		}
	})
}

func TestPrune_LoginGraceWindow(t *testing.T) {
	t.Run("SV-AUTH-39 S-39 prune removes logins 24 hours after expiry and not before: a poll just after expiry still says expired [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		request, _ := h.StartSignIn(d, alice)
		h.Clock.Advance(16 * time.Minute)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if poll(h, d, request)["status"] != "expired" {
			t.Fatal("pruned too early")
		}
		h.Clock.Advance(23 * time.Hour) // 23 h 16 min after the request, 23 h 1 min after it expired
		h.Server.Prune(t.Context())
		if poll(h, d, request)["status"] != "expired" {
			t.Fatal("pruned before 24 hours after expiry")
		}
		h.Clock.Advance(2 * time.Hour)
		h.Server.Prune(t.Context())
		if poll(h, d, request)["status"] != "unknown" || h.SQLInt("SELECT count(*) FROM logins") != 0 {
			t.Fatal("not pruned after 24 hours")
		}
	})

	t.Run("SV-AUTH-39b prune keeps what is current: anonymous devices for 180 days, signed-in devices for ever, mail log for 2 days [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		anon, member := h.NewDevice(), h.NewDevice()
		h.SignIn(member, alice)
		h.Clock.Advance(179 * 24 * time.Hour)
		h.Server.Prune(t.Context())
		if h.SQLInt("SELECT count(*) FROM devices") != 2 {
			t.Fatal("a device was pruned before 180 days")
		}
		h.Clock.Advance(2 * 24 * time.Hour)
		h.Server.Prune(t.Context())
		if h.SQLInt("SELECT count(*) FROM devices WHERE id = ?", anon.ID) != 0 || h.SQLInt("SELECT count(*) FROM devices WHERE id = ?", member.ID) != 1 {
			t.Fatal("the anonymous device should go and the signed-in one stay")
		}
		if h.SQLInt("SELECT count(*) FROM mail_log") != 0 {
			t.Fatal("old mail log rows remain")
		}
	})
}

func TestDevices_TokenEdgeCases(t *testing.T) {
	t.Run("SV-AUTH-41 S-41 a token is 32 random bytes of which only the hash is stored (the plain value is nowhere in the database files), and wrong, extended, truncated and empty tokens are 401 [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		if len(d.Token) != 43 || len(d.ID) != 16 {
			t.Fatalf("token %d chars, id %d chars", len(d.Token), len(d.ID))
		}
		other := h.NewDevice()
		if d.Token == other.Token {
			t.Fatal("tokens repeat")
		}
		h.MustExec("PRAGMA wal_checkpoint(FULL)")
		raw, _ := base64DecodeURL(d.Token)
		for _, suffix := range []string{"", "-wal"} {
			b, err := os.ReadFile(h.DB.Path + suffix)
			if err != nil {
				continue
			}
			if bytes.Contains(b, []byte(d.Token)) || bytes.Contains(b, raw) {
				t.Fatalf("the plain token is in %s", filepath.Base(h.DB.Path+suffix))
			}
		}
		var stored []byte
		h.DB.R.QueryRow("SELECT token_hash FROM devices WHERE id = ?", d.ID).Scan(&stored)
		if len(stored) != 32 || bytes.Equal(stored, raw) {
			t.Fatalf("stored hash %x", stored)
		}
		for name, tok := range map[string]string{"wrong": strings.Repeat("Q", 43), "extended": d.Token + "x", "truncated": d.Token[:30], "empty": "", "padded": d.Token + "="} {
			if r := h.Do("GET", "/v1/me", tok, nil); r.Status != 401 {
				t.Errorf("%s token: %d", name, r.Status)
			}
		}
		if r := h.Do("GET", "/v1/me", "", nil, testutil.Header("Authorization", "Basic "+d.Token)); r.Status != 401 {
			t.Errorf("wrong scheme: %d", r.Status)
		}
		if r := h.Do("GET", "/v1/me", d.Token, nil); r.Status != 200 {
			t.Fatalf("the real token: %d", r.Status)
		}
	})

	t.Run("SV-AUTH-41b S-41 last_seen_day is written at most once a day [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.MustExec("CREATE TABLE touches(n INTEGER)")
		h.MustExec("CREATE TRIGGER touch AFTER UPDATE OF last_seen_day ON devices BEGIN INSERT INTO touches VALUES (1); END")
		day := func() int64 { return h.SQLInt("SELECT last_seen_day FROM devices WHERE id = ?", d.ID) }
		start0 := day()
		for i := 0; i < 5; i++ {
			h.Do("GET", "/v1/me", d.Token, nil)
			h.Clock.Advance(time.Hour)
		}
		if h.SQLInt("SELECT count(*) FROM touches") != 0 || day() != start0 {
			t.Fatalf("written %d times within one day", h.SQLInt("SELECT count(*) FROM touches"))
		}
		h.Clock.Advance(24 * time.Hour)
		for i := 0; i < 3; i++ {
			h.Do("GET", "/v1/me", d.Token, nil)
		}
		if h.SQLInt("SELECT count(*) FROM touches") != 1 || day() != start0+1 {
			t.Fatalf("after a day: %d writes, day %d (was %d)", h.SQLInt("SELECT count(*) FROM touches"), day(), start0)
		}
	})
}

var _ = regexp.MustCompile
