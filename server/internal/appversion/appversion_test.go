package appversion_test

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"interestingrocks/internal/appversion"
	"interestingrocks/internal/clock"
	"interestingrocks/internal/store"
)

func openDB(t *testing.T) *store.DB {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "rocks.db"), store.Options{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.W.Close(); db.R.Close() })
	return db
}

func TestFromAgent(t *testing.T) {
	t.Run("SV-APPV-01 the version and platform come from the app's token, or the system's agent when the token names no platform [REQ-26]", func(t *testing.T) {
		for _, c := range []struct {
			ua   string
			want appversion.Client
		}{
			{"InterestingRocks/0.8.0 (android)", appversion.Client{Version: "0.8.0", Platform: "android"}},
			{"InterestingRocks/0.8.0 (ios)", appversion.Client{Version: "0.8.0", Platform: "ios"}},
			{"InterestingRocks/1.2.3 (web)", appversion.Client{Version: "1.2.3", Platform: "web"}},
			{"InterestingRocks/2.0.0-beta.1 (android)", appversion.Client{Version: "2.0.0", Platform: "android"}},
			{"Mozilla/5.0 (Linux; Android 15; Pixel 8; wv) Chrome/131 Mobile Safari/537.36 InterestingRocks/0.8.0 (+https://interesting-rocks.org/)", appversion.Client{Version: "0.8.0", Platform: "android"}},
			{"Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148 InterestingRocks/0.8.0 (+https://interesting-rocks.org/)", appversion.Client{Version: "0.8.0", Platform: "ios"}},
			{"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) InterestingRocks/0.8.0 (+https://interesting-rocks.org/)", appversion.Client{Version: "0.8.0"}},
			{"InterestingRocks/0.8.0 (beos)", appversion.Client{Version: "0.8.0"}},
			{"Mozilla/5.0 NotInterestingRocks/0.1.0", appversion.Client{}},
			{"InterestingRocks/old", appversion.Client{}},
			{"curl/8.0", appversion.Client{}},
			{"", appversion.Client{}},
		} {
			if got := appversion.FromAgent(c.ua); got != c.want {
				t.Errorf("%q: %+v, want %+v", c.ua, got, c.want)
			}
		}
	})
}

func TestDecide(t *testing.T) {
	t.Run("SV-APPV-02 below its platform's minimum an app is refused, at it or above it is not; below the recommended version it is told; each platform has its own rule [REQ-26]", func(t *testing.T) {
		rules := appversion.Rules{"android": {Min: "0.9.0", Recommended: "0.10.0"}, "ios": {Recommended: "0.9.5"}}
		for _, c := range []struct {
			client          appversion.Client
			refuse, suggest bool
		}{
			{appversion.Client{Version: "0.8.9", Platform: "android"}, true, false},
			{appversion.Client{Version: "0.9.0", Platform: "android"}, false, true},
			{appversion.Client{Version: "0.9.12", Platform: "android"}, false, true},
			{appversion.Client{Version: "0.10.0", Platform: "android"}, false, false},
			{appversion.Client{Version: "0.8.0", Platform: "ios"}, false, true},
			{appversion.Client{Version: "0.9.5", Platform: "ios"}, false, false},
			{appversion.Client{Version: "0.1.0", Platform: "web"}, false, false},
			{appversion.Client{Version: "0.1.0"}, false, false},
			{appversion.Client{}, false, false},
		} {
			d := appversion.Decide(rules, "", c.client)
			if d.Refuse != c.refuse || d.Recommend != c.suggest {
				t.Errorf("%+v: %+v, want refuse %v recommend %v", c.client, d, c.refuse, c.suggest)
			}
		}
	})
	t.Run("SV-APPV-03 MIN_APP_VERSION applies to every platform, an unknown one too, and the higher of it and the platform's own minimum wins [REQ-26]", func(t *testing.T) {
		rules := appversion.Rules{"android": {Min: "0.9.0"}}
		if d := appversion.Decide(rules, "0.5.0", appversion.Client{Version: "0.8.0", Platform: "android"}); !d.Refuse || d.Min != "0.9.0" {
			t.Errorf("the platform's own higher minimum: %+v", d)
		}
		if d := appversion.Decide(rules, "1.0.0", appversion.Client{Version: "0.9.5", Platform: "android"}); !d.Refuse || d.Min != "1.0.0" {
			t.Errorf("the environment's higher minimum: %+v", d)
		}
		if d := appversion.Decide(rules, "0.5.0", appversion.Client{Version: "0.4.0", Platform: "ios"}); !d.Refuse {
			t.Errorf("ios under the environment's minimum: %+v", d)
		}
		if d := appversion.Decide(rules, "0.5.0", appversion.Client{Version: "0.4.0"}); !d.Refuse {
			t.Errorf("an unknown platform under the environment's minimum: %+v", d)
		}
		if d := appversion.Decide(rules, "", appversion.Client{Version: "0.4.0"}); d.Refuse {
			t.Errorf("an unknown platform with only a platform's rule: %+v", d)
		}
	})
	t.Run("SV-APPV-04 versions compare as numbers, part by part [REQ-26]", func(t *testing.T) {
		for _, c := range []struct {
			a, b string
			less bool
		}{{"0.9.9", "0.10.0", true}, {"0.10.0", "0.9.9", false}, {"1.0.0", "1.0.0", false}, {"0.8.0", "1.0.0", true}, {"x", "1.0.0", false}, {"1.0.0", "", false}} {
			if appversion.Less(c.a, c.b) != c.less {
				t.Errorf("Less(%q, %q) is not %v", c.a, c.b, c.less)
			}
		}
	})
}

func TestStore(t *testing.T) {
	t.Run("SV-APPV-05 rules are set, read back and taken off in the meta table; a bad platform or version is refused and nothing changes [REQ-26]", func(t *testing.T) {
		ctx := context.Background()
		db := openDB(t)
		for _, s := range [][3]string{{"min", "android", "0.9.0"}, {"recommended", "android", "0.10.0"}, {"min", "ios", "0.8.1"}} {
			if err := appversion.Set(ctx, db, s[0], s[1], s[2]); err != nil {
				t.Fatal(err)
			}
		}
		for _, bad := range [][3]string{{"min", "windows", "1.0.0"}, {"min", "android", "1.0"}, {"min", "android", "latest"}, {"max", "android", "1.0.0"}} {
			if err := appversion.Set(ctx, db, bad[0], bad[1], bad[2]); !errors.Is(err, appversion.ErrBad) {
				t.Errorf("%v: %v", bad, err)
			}
		}
		got, err := appversion.Load(ctx, db.R)
		if err != nil {
			t.Fatal(err)
		}
		want := appversion.Rules{"android": {Min: "0.9.0", Recommended: "0.10.0"}, "ios": {Min: "0.8.1"}}
		if len(got) != len(want) || got["android"] != want["android"] || got["ios"] != want["ios"] {
			t.Fatalf("%+v, want %+v", got, want)
		}
		if err := appversion.Set(ctx, db, "min", "android", "off"); err != nil {
			t.Fatal(err)
		}
		if got, _ := appversion.Load(ctx, db.R); got["android"] != (appversion.Rule{Recommended: "0.10.0"}) {
			t.Fatalf("after off: %+v", got)
		}
	})
	t.Run("SV-APPV-06 the cache reads the rules again once 10 seconds have passed, not before [REQ-26]", func(t *testing.T) {
		ctx := context.Background()
		db := openDB(t)
		clk := clock.NewFake(time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC))
		c := &appversion.Cache{DB: db.R, Clock: clk}
		if r := c.Rules(ctx); len(r) != 0 {
			t.Fatalf("no rules yet: %+v", r)
		}
		if err := appversion.Set(ctx, db, "min", "android", "0.9.0"); err != nil {
			t.Fatal(err)
		}
		clk.Advance(9 * time.Second)
		if r := c.Rules(ctx); len(r) != 0 {
			t.Fatalf("read again too soon: %+v", r)
		}
		clk.Advance(time.Second)
		if r := c.Rules(ctx); r["android"].Min != "0.9.0" {
			t.Fatalf("not read again after 10 seconds: %+v", r)
		}
	})
}
