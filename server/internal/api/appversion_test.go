package api_test

import (
	"context"
	"testing"
	"time"

	"interestingrocks/internal/appversion"
	"interestingrocks/internal/testutil"
)

func agent(v, platform string) testutil.Mod {
	return testutil.Header("User-Agent", "InterestingRocks/"+v+" ("+platform+")")
}

func setRule(t *testing.T, h *testutil.Harness, kind, platform, v string) {
	t.Helper()
	if err := appversion.Set(context.Background(), h.DB, kind, platform, v); err != nil {
		t.Fatal(err)
	}
}

func TestAppVersion_Rule(t *testing.T) {
	t.Run("SV-APPV-10 E53 says to anyone, with no token, whether its version must update or should, and the versions [REQ-26]", func(t *testing.T) {
		h := testutil.New(t)
		setRule(t, h, "min", "android", "0.9.0")
		setRule(t, h, "recommended", "android", "0.10.0")
		setRule(t, h, "recommended", "ios", "0.9.0")
		for _, c := range []struct {
			agent              testutil.Mod
			upgrade, recommend bool
			min, recommended   any
		}{
			{agent("0.8.0", "android"), true, false, "0.9.0", "0.10.0"},
			{agent("0.9.0", "android"), false, true, "0.9.0", "0.10.0"},
			{agent("0.10.0", "android"), false, false, "0.9.0", "0.10.0"},
			{agent("0.8.0", "ios"), false, true, nil, "0.9.0"},
			{testutil.Header("User-Agent", "Mozilla/5.0"), false, false, nil, nil},
		} {
			r := h.Do("GET", "/v1/app-version", "", nil, c.agent)
			if r.Status != 200 {
				t.Fatalf("%d %s", r.Status, r.Raw)
			}
			j := r.JSON()
			if j["upgrade"] != c.upgrade || j["recommend"] != c.recommend || j["min"] != c.min || j["recommended"] != c.recommended {
				t.Errorf("%s", r.Raw)
			}
		}
	})
}

func TestAppVersion_Gate(t *testing.T) {
	t.Run("SV-APPV-11 an app below its platform's minimum is 426 on every /v1 path but health, me and the rule; another platform, a newer app and a browser are not [REQ-26]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		setRule(t, h, "min", "android", "0.9.0")
		d := h.NewDevice()
		old := agent("0.8.0", "android")
		for _, c := range []struct {
			method, path string
			want         int
		}{
			{"GET", "/v1/health", 200}, {"GET", "/v1/me", 200}, {"GET", "/v1/app-version", 200},
			{"POST", "/v1/auth/signout", 426}, {"GET", "/v1/test/one", 426}, {"GET", "/signin", 200},
		} {
			r := h.Do(c.method, c.path, d.Token, nil, old)
			if r.Status != c.want {
				t.Errorf("%s %s: %d, want %d", c.method, c.path, r.Status, c.want)
			}
			if c.want == 426 && r.Str("error") != "upgrade_required" {
				t.Errorf("%s %s: %s", c.method, c.path, r.Raw)
			}
		}
		for _, o := range []testutil.Mod{agent("0.9.0", "android"), agent("0.8.0", "ios"), testutil.Header("User-Agent", "Mozilla/5.0 (X11; Linux x86_64)")} {
			if r := h.Do("POST", "/v1/auth/signout", d.Token, nil, o); r.Status != 200 {
				t.Errorf("%d %s", r.Status, r.Raw)
			}
		}
		// the web view's photo upload names no platform; the system's agent says Android
		webView := testutil.Header("User-Agent", "Mozilla/5.0 (Linux; Android 15; Pixel 8; wv) Chrome/131 Mobile Safari/537.36 InterestingRocks/0.8.0 (+https://interesting-rocks.org/)")
		if r := h.Do("GET", "/v1/test/one", d.Token, nil, webView); r.Status != 426 {
			t.Errorf("the web view of an old Android app: %d", r.Status)
		}
	})
	t.Run("SV-APPV-12 a rule changed on the host is in force within 10 seconds, with no restart; off lifts it [REQ-26]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		d := h.NewDevice()
		old := agent("0.8.0", "android")
		if r := h.Do("GET", "/v1/test/one", d.Token, nil, old); r.Status != 200 {
			t.Fatalf("no rule: %d", r.Status)
		}
		setRule(t, h, "min", "android", "0.9.0")
		h.Clock.Advance(10 * time.Second)
		if r := h.Do("GET", "/v1/test/one", d.Token, nil, old); r.Status != 426 {
			t.Fatalf("after the rule: %d", r.Status)
		}
		setRule(t, h, "min", "android", "off")
		h.Clock.Advance(10 * time.Second)
		if r := h.Do("GET", "/v1/test/one", d.Token, nil, old); r.Status != 200 {
			t.Fatalf("after off: %d", r.Status)
		}
	})
}
