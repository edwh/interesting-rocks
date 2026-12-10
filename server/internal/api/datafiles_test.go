package api_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"interestingrocks/internal/testutil"
)

func TestDataRoutes(t *testing.T) {
	t.Run("SV-DATA-20 /data/ through the whole server: public CORS and cross-origin resource policy, no authentication, HEAD, the error shape for a refusal [REQ-05]", func(t *testing.T) {
		h := testutil.New(t)
		os.WriteFile(filepath.Join(h.Cfg.DataDir, "manifest.json"), []byte(`{"dataVersion":"v1"}`), 0o644)
		os.WriteFile(filepath.Join(h.Cfg.DataDir, "places-v1.db.gz"), []byte("\x1f\x8bdata"), 0o644)
		r := h.Do("GET", "/data/manifest.json", "", nil, testutil.Header("Origin", "https://elsewhere.example"))
		if r.Status != 200 || string(r.Raw) != `{"dataVersion":"v1"}` {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		for k, v := range map[string]string{
			"Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin", "X-Content-Type-Options": "nosniff",
			"Cache-Control": "no-cache", "Content-Type": "application/json",
		} {
			if got := r.Header.Get(k); got != v {
				t.Errorf("%s: %q, want %q", k, got, v)
			}
		}
		if r.Header.Get("Content-Security-Policy") != "" {
			t.Error("a data file got page headers")
		}
		if r := h.Do("HEAD", "/data/places-v1.db.gz", "", nil); r.Status != 200 || r.Header.Get("Content-Length") != "6" || len(r.Raw) != 0 {
			t.Fatalf("HEAD %d %v", r.Status, r.Header)
		}
		for _, p := range []string{"/data/..%2Fsecret.json", "/data/../rocks.db", "/data/nothing.json", "/data/x.txt", "/data/sub%5Cx.json"} {
			r := h.Do("GET", p, "", nil)
			if r.Status != 404 || r.Str("error") != "not_found" {
				t.Errorf("%s: %d %s", p, r.Status, r.Raw)
			}
		}
	})

	t.Run("SV-DATA-21 /data/ is 20 requests a minute per client address [REQ-05]", func(t *testing.T) {
		h := testutil.New(t)
		os.WriteFile(filepath.Join(h.Cfg.DataDir, "manifest.json"), []byte(`{}`), 0o644)
		for i := 0; i < 20; i++ {
			if r := h.Do("GET", "/data/manifest.json", "", nil); r.Status != 200 {
				t.Fatalf("%d: %d", i, r.Status)
			}
		}
		if r := h.Do("GET", "/data/manifest.json", "", nil); r.Status != 429 || r.Header.Get("Retry-After") == "" {
			t.Fatalf("%d", r.Status)
		}
		if r := h.Do("GET", "/data/manifest.json", "", nil, testutil.Remote("198.51.100.9:1")); r.Status != 200 {
			t.Fatalf("another address: %d", r.Status)
		}
	})

	t.Run("SV-DATA-22 TestAssetLinks_Json and TestAssetLinks_404WhenUnset through the server: JSON for an hour from the configuration, 404 with none [REQ-07]", func(t *testing.T) {
		const print = "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99"
		h := testutil.New(t, testutil.WithEnv(map[string]string{"ASSETLINKS_FINGERPRINTS": print, "APP_ID": "org.example.rocks"}))
		r := h.Do("GET", "/.well-known/assetlinks.json", "", nil)
		if r.Status != 200 || r.Header.Get("Content-Type") != "application/json" || r.Header.Get("Cache-Control") != "public, max-age=3600" ||
			!strings.Contains(string(r.Raw), `"package_name":"org.example.rocks"`) || !strings.Contains(string(r.Raw), print) {
			t.Fatalf("%d %v %s", r.Status, r.Header, r.Raw)
		}
		if r := testutil.New(t).Do("GET", "/.well-known/assetlinks.json", "", nil); r.Status != 404 {
			t.Fatalf("unset: %d", r.Status)
		}
	})

	t.Run("SV-DATA-23 the file Apple reads for the sign-in link through the server: JSON for an hour naming the team's app, with no redirect and to anyone; 404 with no team id [REQ-07]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(map[string]string{"APPLE_TEAM_ID": "ABCDE12345", "APP_ID": "org.example.rocks"}))
		for _, m := range []string{"GET", "HEAD"} {
			r := h.Do(m, "/.well-known/apple-app-site-association", "", nil)
			if r.Status != 200 || r.Header.Get("Content-Type") != "application/json" || r.Header.Get("Cache-Control") != "public, max-age=3600" || r.Header.Get("Location") != "" {
				t.Fatalf("%s: %d %v %s", m, r.Status, r.Header, r.Raw)
			}
			if m == "GET" && (!strings.Contains(string(r.Raw), `"appIDs":["ABCDE12345.org.example.rocks"]`) || !strings.Contains(string(r.Raw), `"/":"/signin"`)) {
				t.Fatalf("%s", r.Raw)
			}
			if m == "HEAD" && len(r.Raw) != 0 {
				t.Fatalf("HEAD has a body: %s", r.Raw)
			}
		}
		if r := testutil.New(t).Do("GET", "/.well-known/apple-app-site-association", "", nil); r.Status != 404 {
			t.Fatalf("unset: %d", r.Status)
		}
	})
}
