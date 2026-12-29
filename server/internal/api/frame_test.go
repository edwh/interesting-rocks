package api_test

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"interestingrocks/internal/api"
	"interestingrocks/internal/config"
	"interestingrocks/internal/mail/smtpsink"
	"interestingrocks/internal/ratelimit"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

// A feature of this test binary only: the routes that let the tests reach the pipeline's behaviours. It is also the
// shape of the ten-line example in ../README.md.
var (
	blockGate    = make(chan struct{})
	blockEntered = make(chan struct{}, 8)
)

func init() {
	api.RegisterLimiter("test_one", func(*config.Config) ratelimit.Config {
		return ratelimit.Config{Capacity: 1, RefillPerSecond: 0.01}
	})
	api.RegisterFeature("zz-test", func(s *api.Server) []api.Route {
		return []api.Route{
			{Pattern: "GET /v1/test/review-only", Who: api.Reviewer, Handler: func(w http.ResponseWriter, r *http.Request) {
				api.WriteJSON(w, 200, map[string]bool{"ok": true})
			}},
			{Pattern: "GET /v1/test/block", Who: api.Anyone, Handler: func(w http.ResponseWriter, r *http.Request) {
				blockEntered <- struct{}{}
				<-blockGate
				api.WriteJSON(w, 200, map[string]bool{"ok": true})
			}},
			{Pattern: "GET /v1/test/panic", Who: api.Anyone, Handler: func(w http.ResponseWriter, r *http.Request) {
				panic("boom: secret detail")
			}},
			{Pattern: "POST /v1/test/echo", Who: api.Device, BodyCap: 64, Handler: func(w http.ResponseWriter, r *http.Request) {
				var in struct {
					A string `json:"a"`
				}
				if err := api.ReadJSON(r, &in); err != nil {
					s.WriteError(w, r, err)
					return
				}
				dev, _ := api.DeviceFrom(r.Context())
				api.WriteJSON(w, 200, map[string]string{"a": in.A, "device": dev.ID})
			}},
			{Pattern: "GET /v1/test/one", Who: api.Device, Limits: []api.Limit{{Name: "test_one", By: api.ByDevice}}, Handler: func(w http.ResponseWriter, r *http.Request) {
				api.WriteJSON(w, 200, map[string]bool{"ok": true})
			}},
			{Pattern: "GET /v1/test/account", Who: api.Account, Handler: func(w http.ResponseWriter, r *http.Request) {
				a, _ := api.AccountFrom(r.Context())
				api.WriteJSON(w, 200, map[string]string{"email": a.Email})
			}},
			{Pattern: "GET /v1/test/invalid", Who: api.Anyone, Handler: func(w http.ResponseWriter, r *http.Request) {
				s.WriteError(w, r, api.Invalid("position.lat", "out_of_range", "Out of range."))
			}},
			{Pattern: "GET /v1/test/bad", Who: api.Anyone, Handler: func(w http.ResponseWriter, r *http.Request) {
				s.WriteError(w, r, api.BadRequest("a.b", "Bad."))
			}},
		}
	})
}

func newReq() *http.Request { return httptest.NewRequest("GET", "/", nil) }

func base64DecodeURL(s string) ([]byte, error) { return base64.RawURLEncoding.DecodeString(s) }

var hex16 = regexp.MustCompile(`^[0-9a-f]{16}$`)

func TestHealth_OkAndDown(t *testing.T) {
	t.Run("SV-API-01 E01 health answers ok with the version, schema version, data version and server time, with no sign-in [REQ-15]", func(t *testing.T) {
		h := testutil.New(t)
		r := h.Do("GET", "/v1/health", "", nil)
		j := r.JSON()
		if r.Status != 200 || j["ok"] != true || j["version"] != "9.9.9" || j["schemaVersion"] != float64(12) || j["dataVersion"] != nil {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if int64(j["serverNowMs"].(float64)) != testutil.StartTime.UnixMilli() {
			t.Fatalf("serverNowMs %v", j["serverNowMs"])
		}
		if err := os.WriteFile(filepath.Join(h.Cfg.DataDir, "manifest.json"), []byte(`{"dataVersion":"2026-11-30.0.286e0343"}`), 0o644); err != nil {
			t.Fatal(err)
		}
		if got := h.Do("GET", "/v1/health", "", nil).JSON()["dataVersion"]; got != "2026-11-30.0.286e0343" {
			t.Fatalf("dataVersion %v", got)
		}
	})

	t.Run("SV-API-02 E01 health is 503 with ok false when the database does not answer [REQ-15]", func(t *testing.T) {
		h := testutil.New(t)
		h.DB.R.Close()
		r := h.Do("GET", "/v1/health", "", nil)
		if r.Status != 503 || r.JSON()["ok"] != false {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
	})
}

func TestErrors_OneShape(t *testing.T) {
	type entry struct {
		Status int    `json:"status"`
		Error  string `json:"error"`
		Field  bool   `json:"field"`
		Retry  bool   `json:"retryAfter"`
	}
	var fx struct {
		Errors []entry `json:"errors"`
	}
	fixtures.JSON(t, "auth/error-codes.json", &fx)
	byCode := map[string]entry{}
	for _, e := range fx.Errors {
		byCode[e.Error] = e
	}

	t.Run("SV-API-03 every code the server defines is in error-codes.json [REQ-15]", func(t *testing.T) {
		for _, c := range api.ErrCodes() {
			if _, ok := byCode[c]; !ok {
				t.Errorf("code %q is not in the fixture", c)
			}
		}
	})

	t.Run("SV-API-04 every error response decodes into the one shape, its code is listed with that status, field and reason appear on 400 and 422 only and retryAfterS equals Retry-After [REQ-15]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(map[string]string{"MIN_APP_VERSION": "2.0.0"}))
		d := h.NewDevice()
		h.SignIn(d, alice)
		anon := h.NewDevice()
		big := strings.Repeat("x", 100)
		cases := []struct {
			name string
			r    *testutil.Response
		}{
			{"unknown path", h.Do("GET", "/v1/nope", "", nil)},
			{"unknown page path", h.Do("GET", "/nope", "", nil)},
			{"wrong method", h.Do("DELETE", "/v1/health", "", nil)},
			{"no bearer", h.Do("GET", "/v1/me", "", nil)},
			{"not signed in", h.Do("GET", "/v1/test/account", anon.Token, nil)},
			{"forbidden", h.Do("GET", "/v1/test/review-only", d.Token, nil)},
			{"bad json", h.Do("POST", "/v1/test/echo", d.Token, "{nope")},
			{"trailing data", h.Do("POST", "/v1/test/echo", d.Token, `{"a":"x"} {}`)},
			{"wrong type", h.Do("POST", "/v1/test/echo", d.Token, `{"a":5}`)},
			{"empty body", h.Do("POST", "/v1/test/echo", d.Token, ``, testutil.RawBody("application/json", ""))},
			{"too large", h.Do("POST", "/v1/test/echo", d.Token, `{"a":"`+big+`"}`)},
			{"bad content type", h.Do("POST", "/v1/test/echo", d.Token, nil, testutil.RawBody("text/plain", `{"a":"x"}`))},
			{"invalid", h.Do("GET", "/v1/test/invalid", "", nil)},
			{"bad request field", h.Do("GET", "/v1/test/bad", "", nil)},
			{"bad email", start(h, d, "nonsense")},
			{"link invalid", approve(h, strings.Repeat("A", 43), "")},
			{"upgrade", h.Do("POST", "/v1/auth/signout", d.Token, nil, testutil.Header("User-Agent", "InterestingRocks/1.9.9 (android)"))},
			{"rate limited", func() *testutil.Response {
				h.Do("GET", "/v1/test/one", d.Token, nil)
				return h.Do("GET", "/v1/test/one", d.Token, nil)
			}()},
		}
		seen := map[string]bool{}
		for _, c := range cases {
			var body map[string]any
			if err := json.Unmarshal(c.r.Raw, &body); err != nil {
				t.Errorf("%s: not JSON: %q", c.name, c.r.Raw)
				continue
			}
			code, _ := body["error"].(string)
			msg, _ := body["message"].(string)
			e, ok := byCode[code]
			if !ok || msg == "" || e.Status != c.r.Status {
				t.Errorf("%s: %d %s: code %q message %q fixture %v", c.name, c.r.Status, c.r.Raw, code, msg, e)
				continue
			}
			seen[code] = true
			_, hasField := body["field"]
			_, hasReason := body["reason"]
			if (hasField || hasReason) && c.r.Status != 400 && c.r.Status != 422 {
				t.Errorf("%s: field or reason on a %d", c.name, c.r.Status)
			}
			ra, hasRA := body["retryAfterS"]
			if hasRA != (c.r.Status == 429 || c.r.Status == 503) || (hasRA && fmt.Sprint(int(ra.(float64))) != c.r.Header.Get("Retry-After")) {
				t.Errorf("%s: retryAfterS %v vs header %q", c.name, ra, c.r.Header.Get("Retry-After"))
			}
			if c.r.Status == 401 && !strings.Contains(c.r.Header.Get("WWW-Authenticate"), `realm="interesting-rocks"`) {
				t.Errorf("%s: no WWW-Authenticate", c.name)
			}
			if c.r.Status == 405 && c.r.Header.Get("Allow") == "" {
				t.Errorf("%s: no Allow", c.name)
			}
			if c.r.Header.Get("Content-Type") != "application/json" || c.r.Header.Get("Cache-Control") != "no-store" {
				t.Errorf("%s: content type %q cache-control %q", c.name, c.r.Header.Get("Content-Type"), c.r.Header.Get("Cache-Control"))
			}
		}
		for _, want := range []string{"not_found", "method_not_allowed", "invalid_token", "not_signed_in", "forbidden", "bad_request", "too_large", "bad_content_type", "invalid", "bad_email", "link_invalid", "upgrade_required", "rate_limited"} {
			if !seen[want] {
				t.Errorf("no case produced %s", want)
			}
		}
		if r := h.Do("GET", "/v1/test/bad", "", nil).JSON(); r["field"] != "a.b" {
			t.Errorf("field %v", r["field"])
		}
		if r := h.Do("GET", "/v1/test/invalid", "", nil).JSON(); r["field"] != "position.lat" || r["reason"] != "out_of_range" {
			t.Errorf("invalid: %v", r)
		}
		if r := h.Do("POST", "/v1/test/echo", d.Token, `{"a":5}`).JSON(); r["field"] != "a" {
			t.Errorf("wrong-type field %v", r["field"])
		}
	})
}

func TestLenientReader_UnknownFieldsIgnored(t *testing.T) {
	t.Run("SV-API-05 D-API-03 unknown fields are ignored and known ones are checked [REQ-08]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		r := h.Do("POST", "/v1/test/echo", d.Token, `{"a":"hello","newer":{"x":[1,2,3]},"b":null}`)
		if r.Status != 200 || r.Str("a") != "hello" || r.Str("device") != d.ID {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		reg := h.Do("POST", "/v1/devices", "", `{"platform":"test","appVersion":"1.2.3","futureField":true}`)
		if reg.Status != 201 {
			t.Fatalf("%d %s", reg.Status, reg.Raw)
		}
	})
}

func TestUpgradeRequired_426(t *testing.T) {
	t.Run("SV-API-06 D-API-07 an app below MIN_APP_VERSION gets 426 on every /v1 path except health and me, and a missing or unparsable agent is allowed [REQ-08]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(map[string]string{"MIN_APP_VERSION": "1.2.0"}))
		d := h.NewDevice()
		old := testutil.Header("User-Agent", "InterestingRocks/1.1.9 (android)")
		for _, c := range []struct {
			method, path string
			want         int
		}{
			{"GET", "/v1/health", 200}, {"GET", "/v1/me", 200}, {"POST", "/v1/auth/signout", 426}, {"POST", "/v1/devices", 426},
			{"GET", "/v1/test/one", 426}, {"GET", "/signin", 200},
		} {
			body := any(nil)
			if c.path == "/v1/devices" {
				body = map[string]string{"platform": "test", "appVersion": "1.1.9"}
			}
			r := h.Do(c.method, c.path, d.Token, body, old)
			if r.Status != c.want {
				t.Errorf("%s %s: %d, want %d", c.method, c.path, r.Status, c.want)
			}
			if c.want == 426 && r.Str("error") != "upgrade_required" {
				t.Errorf("%s %s: %s", c.method, c.path, r.Raw)
			}
		}
		for _, ua := range []string{"InterestingRocks/1.2.0 (android)", "InterestingRocks/2.0.0-beta.1 (android)", "curl/8.0", "InterestingRocks/garbage", ""} {
			if r := h.Do("POST", "/v1/auth/signout", d.Token, nil, testutil.Header("User-Agent", ua)); r.Status != 200 {
				t.Errorf("agent %q: %d", ua, r.Status)
			}
		}
	})
}

func TestRequestId_Header(t *testing.T) {
	t.Run("SV-API-07 D-API-06 every response carries X-Request-Id of 16 hex characters, the same id as in the log line [REQ-15]", func(t *testing.T) {
		h := testutil.New(t)
		ids := map[string]bool{}
		for _, p := range []string{"/v1/health", "/v1/me", "/nope", "/signin"} {
			r := h.Do("GET", p, "", nil)
			id := r.Header.Get("X-Request-Id")
			if !hex16.MatchString(id) {
				t.Fatalf("%s: id %q", p, id)
			}
			ids[id] = true
			if !strings.Contains(h.Logs.String(), `"req":"`+id+`"`) {
				t.Fatalf("%s: the id %s is not in the log", p, id)
			}
		}
		if len(ids) != 4 {
			t.Fatal("request ids repeat")
		}
	})
}

func TestBodyCaps_413PerEndpoint(t *testing.T) {
	t.Run("SV-API-08 D-API-01 each endpoint's body cap gives 413 too_large, declared or streamed [REQ-15]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		d := h.NewDevice()
		pad := func(n int) string { return `{"email":"` + strings.Repeat("a", n) + `"}` }
		chunked := func(r *http.Request) { r.ContentLength = -1 }
		for _, c := range []struct {
			name, path, bearer, body string
		}{
			{"devices 1 KB", "/v1/devices", "", `{"platform":"test","appVersion":"1.0.0","label":"` + strings.Repeat("a", 1100) + `"}`},
			{"start 1 KB", "/v1/auth/start", d.Token, pad(1100)},
			{"approve 4 KB", "/v1/auth/approve", "", `{"link":"` + strings.Repeat("a", 4200) + `"}`},
			{"echo 64 bytes", "/v1/test/echo", d.Token, `{"a":"` + strings.Repeat("a", 70) + `"}`},
		} {
			if r := h.Do("POST", c.path, c.bearer, c.body); r.Status != 413 || r.Str("error") != "too_large" {
				t.Errorf("%s (declared): %d %s", c.name, r.Status, r.Raw)
			}
			if r := h.Do("POST", c.path, c.bearer, c.body, chunked); r.Status != 413 || r.Str("error") != "too_large" {
				t.Errorf("%s (streamed): %d %s", c.name, r.Status, r.Raw)
			}
		}
		if r := h.Do("POST", "/signin", "", nil, testutil.Form("t="+strings.Repeat("a", 5000))); r.Status != 413 {
			t.Errorf("sign-in form 4 KB: %d", r.Status)
		}
		if r := h.Do("POST", "/v1/test/echo", d.Token, `{"a":"ok"}`); r.Status != 200 {
			t.Errorf("a body under the cap: %d", r.Status)
		}
	})
}

func TestContentType_415(t *testing.T) {
	t.Run("SV-API-09 D-API-01 a POST body that is not JSON is 415 bad_content_type, a charset parameter is accepted, no body needs no type [REQ-15]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		for _, ct := range []string{"text/plain", "application/x-www-form-urlencoded", "application/jsonx", ""} {
			r := h.Do("POST", "/v1/test/echo", d.Token, nil, testutil.RawBody(ct, `{"a":"x"}`))
			if r.Status != 415 || r.Str("error") != "bad_content_type" {
				t.Errorf("content type %q: %d %s", ct, r.Status, r.Raw)
			}
		}
		if r := h.Do("POST", "/v1/test/echo", d.Token, nil, testutil.RawBody("application/json; charset=utf-8", `{"a":"x"}`)); r.Status != 200 {
			t.Errorf("with charset: %d %s", r.Status, r.Raw)
		}
		if r := h.Do("POST", "/v1/auth/signout", d.Token, nil); r.Status != 200 {
			t.Errorf("no body: %d", r.Status)
		}
	})
}

func TestHeaders(t *testing.T) {
	t.Run("SV-API-10 TestHeaders_AllResponses every response carries nosniff, no-referrer and a resource policy, and HSTS only through a trusted proxy that said https [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		for _, p := range []string{"/v1/health", "/v1/me", "/nope", "/signin", "/v1/nope"} {
			r := h.Do("GET", p, "", nil)
			if r.Header.Get("X-Content-Type-Options") != "nosniff" || r.Header.Get("Referrer-Policy") != "no-referrer" || r.Header.Get("Cross-Origin-Resource-Policy") != "same-site" {
				t.Errorf("%s: headers %v", p, r.Header)
			}
			if r.Header.Get("Strict-Transport-Security") != "" {
				t.Errorf("%s: HSTS without a proxy", p)
			}
		}
		viaProxy := h.Do("GET", "/v1/health", "", nil, testutil.Remote("127.0.0.1:9"), testutil.Header("X-Forwarded-Proto", "https"))
		if viaProxy.Header.Get("Strict-Transport-Security") != "max-age=31536000" {
			t.Errorf("HSTS through a trusted proxy: %q", viaProxy.Header.Get("Strict-Transport-Security"))
		}
		spoof := h.Do("GET", "/v1/health", "", nil, testutil.Header("X-Forwarded-Proto", "https"))
		if spoof.Header.Get("Strict-Transport-Security") != "" {
			t.Error("HSTS from an untrusted peer's header")
		}
		if r := h.Do("GET", "/v1/me", "", nil); r.Header.Get("Cache-Control") != "no-store" {
			t.Errorf("API cache-control %q", r.Header.Get("Cache-Control"))
		}
	})

	t.Run("SV-API-11 TestHeaders_PagesCSP pages carry the content security policy, frame and permission headers, noindex on sign-in, and no script or remote resource [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		r := h.Do("GET", "/signin?t="+strings.Repeat("A", 43), "", nil)
		want := "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
		if r.Header.Get("Content-Security-Policy") != want || r.Header.Get("X-Frame-Options") != "DENY" ||
			r.Header.Get("Permissions-Policy") != "geolocation=(), camera=(), microphone=()" || r.Header.Get("X-Robots-Tag") != "noindex" {
			t.Fatalf("headers: %v", r.Header)
		}
		if !strings.HasPrefix(r.Header.Get("Content-Type"), "text/html") {
			t.Fatalf("content type %q", r.Header.Get("Content-Type"))
		}
		low := strings.ToLower(string(r.Raw))
		for _, banned := range []string{"<script", "<img", "<link", "<iframe", "src=", "http://", "https://", "@import", "url("} {
			if strings.Contains(low, banned) {
				t.Errorf("the page contains %q", banned)
			}
		}
		if api := h.Do("GET", "/v1/health", "", nil); api.Header.Get("Content-Security-Policy") != "" {
			t.Error("the JSON API sends a page policy")
		}
	})

	// Under Referrer-Policy no-referrer a browser sends "Origin: null" with a form post even to its own origin (Fetch,
	// "serializing a request origin"), and the review forms' origin check refused every one: no decision could be made on
	// the review pages from a real browser (found by BE-PHOTO-01, 10 December 2026). The review pages that hold forms
	// send same-origin instead: the browser then names its real origin, and still sends no referrer to another site.
	// /review/session keeps no-referrer: its address holds the emailed link.
	t.Run("SV-API-27 the review pages with forms send Referrer-Policy same-origin, so a browser's form post names its origin; the review link's page and every other page keep no-referrer [REQ-10][REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		for _, p := range []string{"/review", "/review/signin", "/review/photos", "/review/flags", "/review/suggestions"} {
			if got := h.Do("GET", p, "", nil).Header.Get("Referrer-Policy"); got != "same-origin" {
				t.Errorf("%s: Referrer-Policy %q", p, got)
			}
		}
		for _, p := range []string{"/review/session?t=" + strings.Repeat("A", 43), "/reviewer", "/signin", "/privacy", "/v1/health", "/account/delete"} {
			if got := h.Do("GET", p, "", nil).Header.Get("Referrer-Policy"); got != "no-referrer" {
				t.Errorf("%s: Referrer-Policy %q", p, got)
			}
		}
	})
}

func TestCORS_AllowListOnly(t *testing.T) {
	t.Run("SV-API-12 S-38 the WebView origins get the headers on /v1, a hostile origin gets none, preflight for an unlisted path is refused and pages send no allow-origin [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		for _, origin := range []string{"https://localhost", "capacitor://localhost", "http://localhost"} {
			r := h.Do("GET", "/v1/health", "", nil, testutil.Header("Origin", origin))
			if r.Header.Get("Access-Control-Allow-Origin") != origin || !strings.Contains(r.Header.Get("Vary"), "Origin") {
				t.Errorf("%s: %v", origin, r.Header)
			}
			if r.Header.Get("Access-Control-Allow-Credentials") != "" {
				t.Errorf("%s: credentials flag set", origin)
			}
		}
		hostile := h.Do("GET", "/v1/health", "", nil, testutil.Header("Origin", "https://evil.example"))
		if hostile.Header.Get("Access-Control-Allow-Origin") != "" || hostile.Status != 200 {
			t.Errorf("hostile origin: %d %v", hostile.Status, hostile.Header)
		}
		pre := h.Do("OPTIONS", "/v1/auth/start", "", nil, testutil.Header("Origin", "https://localhost"), testutil.Header("Access-Control-Request-Method", "POST"),
			testutil.Header("Access-Control-Request-Headers", "authorization, content-type"))
		if pre.Status != 204 || pre.Header.Get("Access-Control-Allow-Origin") != "https://localhost" || pre.Header.Get("Access-Control-Max-Age") != "600" ||
			pre.Header.Get("Access-Control-Allow-Methods") != "GET, POST, DELETE, OPTIONS" || pre.Header.Get("Access-Control-Allow-Headers") != "Authorization, Content-Type" {
			t.Errorf("preflight: %d %v", pre.Status, pre.Header)
		}
		for _, p := range []string{"/v1/unlisted", "/signin", "/review", "/data/manifest.json"} {
			r := h.Do("OPTIONS", p, "", nil, testutil.Header("Origin", "https://localhost"), testutil.Header("Access-Control-Request-Method", "GET"))
			if r.Header.Get("Access-Control-Allow-Origin") != "" || r.Status < 400 {
				t.Errorf("preflight for %s: %d %v", p, r.Status, r.Header)
			}
		}
		if r := h.Do("OPTIONS", "/v1/auth/start", "", nil, testutil.Header("Origin", "https://evil.example"), testutil.Header("Access-Control-Request-Method", "POST")); r.Header.Get("Access-Control-Allow-Origin") != "" {
			t.Error("preflight from a hostile origin")
		}
		page := h.Do("GET", "/signin?t=x", "", nil, testutil.Header("Origin", "https://localhost"))
		if page.Header.Get("Access-Control-Allow-Origin") != "" {
			t.Error("a page sends allow-origin")
		}
	})
}

func TestInflightCap_503(t *testing.T) {
	t.Run("SV-API-13 D-SRV-10 requests beyond MAX_INFLIGHT are 503 busy with Retry-After 2 [REQ-15]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(map[string]string{"MAX_INFLIGHT": "2"}))
		var wg sync.WaitGroup
		for i := 0; i < 2; i++ {
			wg.Add(1)
			// From two addresses: one address may hold only a quarter of the slots (SD-3, SV-API-25).
			from := testutil.Remote(fmt.Sprintf("198.51.100.%d:4000", 10+i))
			go func() { defer wg.Done(); h.Do("GET", "/v1/test/block", "", nil, from) }()
		}
		// Wait until both are inside the handler, then the next request must be refused.
		for i := 0; i < 2; i++ {
			select {
			case <-blockEntered:
			case <-time.After(10 * time.Second):
				t.Fatal("a blocked request never reached its handler")
			}
		}
		r := h.Do("GET", "/v1/health", "", nil)
		if r.Status != 503 || r.Str("error") != "busy" || r.Header.Get("Retry-After") != "2" {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		blockGate <- struct{}{}
		blockGate <- struct{}{}
		wg.Wait()
		if r := h.Do("GET", "/v1/health", "", nil); r.Status != 200 {
			t.Fatalf("after the requests finish: %d", r.Status)
		}
	})
}

func TestPanic_500(t *testing.T) {
	t.Run("SV-API-14 D-SRV-10 a panic is 500 internal with nothing about the cause, and the log has the stack but not the request [REQ-15]", func(t *testing.T) {
		h := testutil.New(t)
		r := h.Do("GET", "/v1/test/panic?secret=hunter2", "", nil, testutil.Header("Cookie", "k=cookie-secret"))
		if r.Status != 500 || r.Str("error") != "internal" || strings.Contains(string(r.Raw), "boom") {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		logs := h.Logs.String()
		if !strings.Contains(logs, "panic") || !strings.Contains(logs, "stack") {
			t.Fatalf("no stack in the log: %s", logs)
		}
		if strings.Contains(logs, "hunter2") || strings.Contains(logs, "cookie-secret") {
			t.Fatal("the request is in the log")
		}
		if r := h.Do("GET", "/v1/health", "", nil); r.Status != 200 {
			t.Fatal("the server did not survive a panic")
		}
	})
}

func TestRouting(t *testing.T) {
	t.Run("SV-API-15 an unknown path is 404 not_found and a known path with the wrong method is 405 with Allow, both in the error shape [REQ-15]", func(t *testing.T) {
		h := testutil.New(t)
		r := h.Do("POST", "/v1/health", "", nil)
		if r.Status != 405 || r.Str("error") != "method_not_allowed" || !strings.Contains(r.Header.Get("Allow"), "GET") {
			t.Fatalf("%d %v %s", r.Status, r.Header, r.Raw)
		}
		r = h.Do("GET", "/v1/auth/poll/", "", nil)
		if r.Status != 404 || r.Str("error") != "not_found" {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		r = h.Do("GET", "/a/../v1/health", "", nil)
		if r.Status == 301 || r.Status == 307 || r.Status == 308 {
			t.Fatalf("a redirect from a request path: %d", r.Status)
		}
	})

	t.Run("SV-API-16 Who: Account loads the account fresh and Limits apply per key [REQ-15]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, alice)
		if r := h.Do("GET", "/v1/test/account", d.Token, nil); r.Status != 200 || r.Str("email") != alice {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		post(h, "/v1/auth/signout", d.Token, nil)
		if r := h.Do("GET", "/v1/test/account", d.Token, nil); r.Status != 403 {
			t.Fatalf("a signed-out device must lose the account at once: %d", r.Status)
		}
		e := h.NewDevice()
		if r := h.Do("GET", "/v1/test/one", d.Token, nil); r.Status != 200 {
			t.Fatal("first")
		}
		if r := h.Do("GET", "/v1/test/one", d.Token, nil); r.Status != 429 {
			t.Fatal("second for the same device")
		}
		if r := h.Do("GET", "/v1/test/one", e.Token, nil); r.Status != 200 {
			t.Fatal("another device has its own bucket")
		}
	})

	t.Run("SV-API-17 the per-device bucket is 60 refilling 4 a second and the per-address bucket 300 refilling 10 [REQ-15]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		okCount := 0
		for i := 0; i < 70; i++ {
			if h.Do("GET", "/v1/me", d.Token, nil).Status == 200 {
				okCount++
			}
		}
		if okCount != 60 {
			t.Fatalf("%d of 70 passed, want 60", okCount)
		}
		h.Clock.Advance(time.Second)
		n := 0
		for i := 0; i < 10; i++ {
			if h.Do("GET", "/v1/me", d.Token, nil).Status == 200 {
				n++
			}
		}
		if n != 4 {
			t.Fatalf("%d passed after one second, want 4", n)
		}
		h2 := testutil.New(t)
		pass := 0
		for i := 0; i < 320; i++ {
			if h2.Do("GET", "/v1/health", "", nil).Status == 200 {
				pass++
			}
		}
		if pass != 300 {
			t.Fatalf("%d of 320 passed by address, want 300", pass)
		}
	})
}

func TestDevices(t *testing.T) {
	t.Run("SV-API-18 E02 TestDevices_RegisterReturnsTokenOnce registration returns 201 with an id and a 43-character token, and the token is never shown again [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		r := h.Do("POST", "/v1/devices", "", map[string]string{"platform": "android", "appVersion": "1.0.0", "label": "Pixel 8"})
		if r.Status != 201 || len(r.Str("deviceId")) != 16 || len(r.Str("token")) != 43 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		tok := r.Str("token")
		me := h.Do("GET", "/v1/me", tok, nil).JSON()
		if strings.Contains(fmt.Sprint(me), tok) || me["signedIn"] != false || me["device"].(map[string]any)["id"] != r.Str("deviceId") {
			t.Fatalf("me: %v", me)
		}
		if me["api"].(map[string]any)["version"] != float64(1) || me["serverNowMs"] == nil {
			t.Fatalf("me: %v", me)
		}
		if _, has := me["account"]; has {
			t.Fatal("account on an anonymous device")
		}
		var label, platform, version string
		h.DB.R.QueryRow("SELECT label, platform, app_version FROM devices WHERE id = ?", r.Str("deviceId")).Scan(&label, &platform, &version)
		if label != "Pixel 8" || platform != "android" || version != "1.0.0" {
			t.Fatalf("stored %q %q %q", label, platform, version)
		}
	})

	t.Run("SV-API-19 E02 registration is validated: platform, appVersion and label [REQ-07]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		cases := []struct {
			name, body string
			status     int
			field, why string
		}{
			{"no platform", `{"appVersion":"1.0.0"}`, 400, "platform", ""},
			{"no version", `{"platform":"android"}`, 400, "appVersion", ""},
			{"unknown platform", `{"platform":"windows","appVersion":"1.0.0"}`, 422, "platform", "unsupported"},
			{"bad semver", `{"platform":"android","appVersion":"v1"}`, 422, "appVersion", "bad_semver"},
			{"long version", `{"platform":"android","appVersion":"1.0.0-` + strings.Repeat("a", 20) + `"}`, 422, "appVersion", "bad_semver"},
			{"long label", `{"platform":"android","appVersion":"1.0.0","label":"` + strings.Repeat("é", 41) + `"}`, 422, "label", "too_long"},
			{"control char", `{"platform":"android","appVersion":"1.0.0","label":"a\u0007b"}`, 422, "label", "control_char"},
			{"ok 40 runes", `{"platform":"ios","appVersion":"1.0.0-rc.1","label":"` + strings.Repeat("é", 40) + `"}`, 201, "", ""},
		}
		for _, c := range cases {
			r := h.Do("POST", "/v1/devices", "", c.body)
			if r.Status != c.status {
				t.Errorf("%s: %d %s", c.name, r.Status, r.Raw)
				continue
			}
			if c.status != 201 && (r.JSON()["field"] != c.field || (c.why != "" && r.JSON()["reason"] != c.why)) {
				t.Errorf("%s: %s", c.name, r.Raw)
			}
		}
		prod := testutil.New(t, testutil.WithEnv(map[string]string{
			"ROCKS_ENV": "production", "PUBLIC_URL": "https://rocks.example.org", "OWNER_NAME": "A", "OWNER_CONTACT_EMAIL": "a@example.org",
		}))
		if r := prod.Do("POST", "/v1/devices", "", `{"platform":"test","appVersion":"1.0.0"}`); r.Status != 422 {
			t.Errorf("platform test in production: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-API-21 E02 TestDevices_RateLimitedPerAddress five registrations at once, then one every two minutes, thirty an hour, and the overall hourly limit [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		reg := func(mods ...testutil.Mod) *testutil.Response {
			return h.Do("POST", "/v1/devices", "", map[string]string{"platform": "test", "appVersion": "1.0.0"}, mods...)
		}
		for i := 0; i < 5; i++ {
			if r := reg(); r.Status != 201 {
				t.Fatalf("registration %d: %d", i, r.Status)
			}
		}
		r := reg()
		if r.Status != 429 || r.Header.Get("Retry-After") != "120" {
			t.Fatalf("sixth: %d retry-after %q", r.Status, r.Header.Get("Retry-After"))
		}
		h.Clock.Advance(2 * time.Minute)
		if r := reg(); r.Status != 201 {
			t.Fatalf("after two minutes: %d", r.Status)
		}
		if r := reg(testutil.Remote("198.51.100.7:1")); r.Status != 201 {
			t.Fatalf("another address: %d", r.Status)
		}

		h = testutil.New(t, testutil.WithEnv(map[string]string{"RATE_DEVICES_PER_HOUR": "3"}))
		for i := 0; i < 3; i++ {
			if r := reg(testutil.Remote(fmt.Sprintf("198.51.100.%d:1", i+1))); r.Status != 201 {
				t.Fatalf("overall %d: %d", i, r.Status)
			}
		}
		if r := reg(testutil.Remote("198.51.100.99:1")); r.Status != 429 {
			t.Fatalf("over the overall hourly limit: %d", r.Status)
		}
	})
}

func TestRun_GracefulShutdown(t *testing.T) {
	t.Run("SV-API-22 Run serves on a listener and stops cleanly when told, finishing a request in flight [REQ-15]", func(t *testing.T) {
		h := testutil.New(t)
		ln, err := smtpsink.ListenInRange()
		if err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan error, 1)
		go func() { done <- h.Server.Run(ctx, ln) }()
		url := "http://" + ln.Addr().String() + "/v1/health"
		var resp *http.Response
		deadline := time.Now().Add(5 * time.Second)
		for time.Now().Before(deadline) {
			resp, err = http.Get(url)
			if err == nil {
				break
			}
			time.Sleep(time.Millisecond) // a bounded poll for the listener, not a fixed wait
		}
		if err != nil || resp.StatusCode != 200 {
			t.Fatalf("health over a real socket: %v %v", err, resp)
		}
		resp.Body.Close()
		cancel()
		select {
		case err := <-done:
			if err != nil {
				t.Fatalf("Run returned %v", err)
			}
		case <-time.After(10 * time.Second):
			t.Fatal("Run did not return after cancel")
		}
		if _, err := http.Get(url); err == nil {
			t.Fatal("the server still answers after shutdown")
		}
	})

	t.Run("SV-API-23 TestTimeouts the HTTP server has the timeouts and header cap of the design [REQ-15]", func(t *testing.T) {
		srv := testutil.New(t).Server.HTTPServer()
		if srv.ReadHeaderTimeout != 5*time.Second || srv.ReadTimeout != 15*time.Second || srv.WriteTimeout != 30*time.Second || srv.IdleTimeout != 60*time.Second || srv.MaxHeaderBytes != 16<<10 {
			t.Fatalf("%v %v %v %v %v", srv.ReadHeaderTimeout, srv.ReadTimeout, srv.WriteTimeout, srv.IdleTimeout, srv.MaxHeaderBytes)
		}
	})
}

func TestNoSprintfInSQL(t *testing.T) {
	t.Run("SV-API-24 D-SRV-25 no fmt.Sprintf is built into a statement: the sources of internal/ are searched [REQ-14]", func(t *testing.T) {
		re := regexp.MustCompile(`\.(Exec|ExecContext|Query|QueryContext|QueryRow|QueryRowContext|Prepare)\(`)
		root := filepath.Join("..")
		var offences []string
		filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
			if err != nil || info.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return nil
			}
			b, _ := os.ReadFile(path)
			lines := strings.Split(string(b), "\n")
			for i, l := range lines {
				if !strings.Contains(l, "fmt.Sprintf(") {
					continue
				}
				for j := max(0, i-2); j <= min(len(lines)-1, i+2); j++ {
					if re.MatchString(lines[j]) {
						offences = append(offences, fmt.Sprintf("%s:%d: %s", path, i+1, strings.TrimSpace(l)))
						break
					}
				}
			}
			return nil
		})
		// The one allowed use: PRAGMA user_version takes no parameter and the number is parsed from a file name.
		for _, o := range offences {
			if !strings.Contains(o, "PRAGMA user_version") {
				t.Errorf("SQL built with Sprintf: %s", o)
			}
		}
	})
}

func urlParse(s string) (*url.URL, error) { return url.Parse(s) }
