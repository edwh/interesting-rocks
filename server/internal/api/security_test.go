package api_test

import (
	"sort"
	"strings"
	"testing"

	"interestingrocks/internal/api"
	"interestingrocks/internal/testutil"
)

// The security pass before review round 2 (task "server follow-ups", item 2): the route table with who may call
// each route, proved for every route by calls with no credentials and with the wrong ones; and the log of a whole
// sign-in and report flow searched for tokens, addresses and note text.

// who may call each route. "page" is a public page or form; "review page" needs the review session cookie (and,
// for a POST, its CSRF value): at the router those are Anyone and the review package checks the cookie.
var routeTable = map[string]string{
	"GET /{$}": "page", "GET /robots.txt": "page", "GET /privacy": "page", "GET /signin": "page", "POST /signin": "page",
	"GET /account/delete": "page", "POST /account/delete": "page", "GET /account/delete/confirm": "page", "POST /account/delete/confirm": "page",
	"GET /review/signin": "page", "POST /review/signin": "page", "GET /review/session": "page",
	"GET /review": "review page", "GET /review/suggestions": "review page", "POST /review/decide": "review page", "POST /review/visit": "review page",
	"POST /review/mute": "review page", "POST /review/unmute": "review page", "POST /review/suggestions": "review page",
	"POST /review/signout": "review page", "GET /review/data": "review page", "POST /review/data": "review page",
	"GET /v1/health": "anyone", "GET /v1/app-version": "anyone", "POST /v1/devices": "anyone", "GET /data/{file}": "anyone", "GET /.well-known/assetlinks.json": "anyone",
	"GET /.well-known/apple-app-site-association": "anyone",
	"POST /v1/auth/approve":                       "optional device",
	"POST /v1/auth/start":                         "device", "GET /v1/auth/poll/{request}": "device", "POST /v1/auth/signout": "device", "GET /v1/me": "device",
	"GET /v1/status": "device", "GET /v1/status/changes": "device",
	"GET /v1/me/devices": "account", "POST /v1/me/devices/{id}/signout": "account", "POST /v1/sync": "account",
	"POST /v1/reports": "account", "GET /v1/reports": "account", "GET /v1/reports/{id}": "account", "DELETE /v1/reports/{id}": "account",
	"POST /v1/suggestions": "account", "GET /v1/suggestions": "account", "GET /v1/me/export": "account",
	"POST /v1/me/deletion": "account", "POST /v1/me/delete": "account",
	"GET /v1/review/queue": "reviewer", "POST /v1/review/decisions": "reviewer", "POST /v1/review/mute": "reviewer",
	"POST /v1/review/unmute": "reviewer", "GET /v1/review/suggestions": "reviewer", "POST /v1/review/suggestions/{id}": "reviewer",
}

var whoName = map[api.Who]string{api.Anyone: "anyone", api.OptionalDevice: "optional device", api.Device: "device", api.Account: "account", api.Reviewer: "reviewer"}

func concrete(pattern string) (method, path string) {
	method, path, _ = strings.Cut(pattern, " ")
	path = strings.NewReplacer("{$}", "", "{request}", "AAAAAAAAAAAAAAAAAAAAAAAA", "{id}", "01a25518-8500-7c3a-9d4e-000000000001", "{file}", "manifest.json").Replace(path)
	return method, path
}

func TestSecurity_RouteTable(t *testing.T) {
	t.Run("SV-SEC-01 every route is in the table of who may call it, and the router agrees with the table [REQ-07][REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		seen := map[string]bool{}
		for _, rt := range h.Server.Routes() {
			if strings.Contains(rt.Pattern, "/v1/test/") {
				continue // routes the tests of this package add
			}
			seen[rt.Pattern] = true
			want, ok := routeTable[rt.Pattern]
			if !ok {
				t.Errorf("%s is not in the table: add it with who may call it, and check the calls below cover it", rt.Pattern)
				continue
			}
			got := whoName[rt.Who]
			if want == "page" || want == "review page" {
				want = "anyone"
			}
			if got != want {
				t.Errorf("%s: the router says %s, the table %s", rt.Pattern, got, want)
			}
		}
		var missing []string
		for p := range routeTable {
			if !seen[p] {
				missing = append(missing, p)
			}
		}
		sort.Strings(missing)
		if len(missing) > 0 {
			t.Errorf("in the table but not served: %v", missing)
		}
	})

	t.Run("SV-SEC-02 every route that needs credentials refuses none, a made-up bearer, an anonymous device where an account is needed, and a plain account where a reviewer is needed [REQ-07][REQ-14]", func(t *testing.T) {
		h, _ := reviewHarness(t, testutil.Unlimited())
		anon := h.NewDevice()
		plain := rkAccount(h, "alice@example.org")
		bogus := "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
		checked := 0
		for pattern, who := range routeTable {
			method, path := concrete(pattern)
			call := func(bearer string) *testutil.Response {
				var body any
				if method == "POST" {
					body = map[string]any{}
				}
				return h.Do(method, path, bearer, body)
			}
			expect := func(what string, r *testutil.Response, status int, code string) {
				t.Helper()
				if r.Status != status || errorCode(r) != code {
					t.Errorf("%s with %s: %d %s, want %d %s", pattern, what, r.Status, r.Raw, status, code)
				}
			}
			switch who {
			case "device", "account", "reviewer":
				checked++
				expect("no bearer", call(""), 401, "invalid_token")
				expect("a made-up bearer", call(bogus), 401, "invalid_token")
				if who != "device" {
					expect("an anonymous device", call(anon.Token), 403, "not_signed_in")
				}
				if who == "reviewer" {
					expect("an account not on the allow-list", call(plain.Token), 403, "forbidden")
				}
			case "optional device":
				checked++
				if r := call(bogus); r.Status == 401 || r.Status >= 500 {
					t.Errorf("%s with a made-up bearer: %d (an optional bearer is ignored when invalid)", pattern, r.Status)
				}
			}
		}
		if checked < 25 {
			t.Fatalf("only %d routes with credentials checked", checked)
		}
	})

	t.Run("SV-SEC-04 TestLogs_NoSecretsWholeFlow: the log of sign-in, reports, sync, a suggestion, review by page and API, export and deletion holds no token, link, code, cookie, CSRF value, address or person-written text [REQ-07][REQ-10][REQ-14]", func(t *testing.T) {
		h, rv := reviewHarness(t, testutil.Unlimited())
		d := h.NewDevice()
		request, link := h.StartSignIn(d, "Secret.Person@Example.org")
		approve(h, link, d.Token)
		poll(h, d, request)
		r := rkRep("plaques-1201", "plaques").with("note", "NOTE_TEXT_SECRET by the gate",
			"details", []any{map[string]any{"field": "name", "text": "DETAIL_TEXT_SECRET"}})
		r["place"].(map[string]any)["name"] = "PLACE_NAME_SECRET"
		rkPost(t, h, d, r, 201)
		h.Do("GET", "/v1/reports", d.Token, nil)
		h.Do("POST", "/v1/sync", d.Token, map[string]any{"items": []any{syncRow("visited", "SYNC_PLACE_SECRET", true, 1796644800000)}})
		s := suggestion(sugID(h, 1))
		s["why"] = "SUGGESTION_TEXT_SECRET"
		h.Do("POST", "/v1/suggestions", d.Token, s)
		h.Do("GET", "/v1/review/queue", rv.Token, nil)
		c := reviewSession(t, h, owner)
		_, csrf := pageCSRF(t, h, c)
		if res := h.Do("POST", "/review/decide", "", nil, cookie(c), testutil.Form("csrf="+csrf+"&reportId="+r.id()+"&part=note&decision=publish&text=NOTE_TEXT_SECRET")); res.Status != 303 {
			t.Fatalf("decide: %d", res.Status)
		}
		if h.SQLInt("SELECT count(*) FROM report_parts WHERE part = 'note' AND review != 'pending'") != 1 {
			t.Fatal("the decision was not taken, so the flow proves less than it says")
		}
		h.Do("GET", "/v1/me/export", d.Token, nil)
		h.Do("POST", "/v1/me/deletion", d.Token, nil)
		code, delLink := deletionMail(t, h)
		h.Do("GET", "/account/delete/confirm?t="+delLink, "", nil)
		h.Do("POST", "/v1/me/delete", d.Token, map[string]string{"code": code})
		h.Do("POST", "/account/delete", "", nil, testutil.Form("email=secret.person%40example.org"))
		h.Server.MailQueue().Close()
		if res := h.Do("GET", "/v1/me", d.Token, nil); res.Status != 401 {
			t.Fatalf("the account was not deleted: %d", res.Status)
		}
		logs := h.Logs.String()
		if strings.Count(logs, "\n") < 15 {
			t.Fatalf("too few log lines to prove anything:\n%s", logs)
		}
		secrets := map[string]string{
			"sign-in link": link, "device bearer": d.Token, "reviewer bearer": rv.Token, "deletion code": code, "deletion link": delLink,
			"review cookie": c, "csrf value": csrf, "address": "secret.person", "owner's address": "owner@", "domain": "example.org",
			"note": "NOTE_TEXT_SECRET", "detail": "DETAIL_TEXT_SECRET", "place name": "PLACE_NAME_SECRET", "sync row": "SYNC_PLACE_SECRET",
			"suggestion": "SUGGESTION_TEXT_SECRET", "client address": "192.0.2.1",
		}
		for name, secret := range secrets {
			if secret != "" && strings.Contains(strings.ToLower(logs), strings.ToLower(secret)) {
				t.Errorf("the log holds the %s", name)
			}
		}
		if strings.Contains(logs, "?") {
			t.Error("a query string reached the log")
		}
	})

	t.Run("SV-SEC-03 every review page and form goes to the sign-in page without a session, with a made-up cookie and with an app bearer instead of the cookie; a form with a session but no CSRF value is 403 [REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t, testutil.Unlimited())
		c := reviewSession(t, h, owner)
		for pattern, who := range routeTable {
			if who != "review page" {
				continue
			}
			method, path := concrete(pattern)
			for name, mods := range map[string][]testutil.Mod{
				"no cookie": nil, "a made-up cookie": {cookie("0123456789abcdef0123456789abcdef")},
				"the reviewer's app bearer": {testutil.Header("Authorization", "Bearer "+rv.Token)},
			} {
				r := h.Do(method, path, "", nil, mods...)
				if r.Status != 303 || r.Header.Get("Location") != "/review/signin" {
					t.Errorf("%s with %s: %d %q", pattern, name, r.Status, r.Header.Get("Location"))
				}
			}
			if method == "POST" {
				if r := h.Do(method, path, "", nil, cookie(c), testutil.Form("x=1")); r.Status != 403 {
					t.Errorf("%s with a session and no csrf: %d", pattern, r.Status)
				}
			}
		}
	})
}
