package datafiles

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	manifest = `{"dataVersion":"2026-11-30.0.6c13c002","db":{"file":"places-2026-11-30.0.6c13c002.db.gz"}}` + "\n"
	dbName   = "places-2026-11-30.0.6c13c002.db.gz"
)

var gz = append([]byte{0x1f, 0x8b, 0x08, 0x00}, bytes.Repeat([]byte("0123456789"), 1000)...)

func dataDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	write := func(name string, b []byte) {
		if err := os.WriteFile(filepath.Join(dir, name), b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("manifest.json", []byte(manifest))
	write(dbName, gz)
	write("points-1.bin", []byte("points"))
	write("notes.txt", []byte("not served"))
	write(".hidden.json", []byte("{}"))
	os.Mkdir(filepath.Join(dir, "sub"), 0o755)
	os.WriteFile(filepath.Join(dir, "sub", "inner.json"), []byte("{}"), 0o644)
	outside := filepath.Join(t.TempDir(), "secret.json")
	os.WriteFile(outside, []byte(`{"secret":true}`), 0o644)
	os.Symlink(outside, filepath.Join(dir, "escape.json"))
	os.Symlink(filepath.Join(dir, "manifest.json"), filepath.Join(dir, "alias.json"))
	return dir
}

func serve(t *testing.T, f *Files, method, name string, hdr map[string]string) (*httptest.ResponseRecorder, error) {
	t.Helper()
	req := httptest.NewRequest(method, "/data/x", nil)
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	err := f.Serve(rec, req, name)
	return rec, err
}

func etagOf(b []byte) string {
	s := sha256.Sum256(b)
	return `"` + hex.EncodeToString(s[:]) + `"`
}

func TestServe(t *testing.T) {
	t.Run("SV-DATA-01 TestData_ServesManifestNoCache: the manifest is application/json, no-cache, with a strong SHA-256 ETag, Last-Modified and Content-Length [REQ-05]", func(t *testing.T) {
		f := New(dataDir(t), 6)
		rec, err := serve(t, f, "GET", "manifest.json", nil)
		if err != nil || rec.Code != 200 || rec.Body.String() != manifest {
			t.Fatalf("%v %d %q", err, rec.Code, rec.Body)
		}
		h := rec.Header()
		if h.Get("Content-Type") != "application/json" || h.Get("Cache-Control") != "no-cache" || h.Get("ETag") != etagOf([]byte(manifest)) ||
			h.Get("Last-Modified") == "" || h.Get("Content-Length") != strconv.Itoa(len(manifest)) || h.Get("Accept-Ranges") != "bytes" {
			t.Fatalf("%v", h)
		}
		head, _ := serve(t, f, "HEAD", "manifest.json", nil)
		if head.Code != 200 || head.Body.Len() != 0 || head.Header().Get("Content-Length") != strconv.Itoa(len(manifest)) {
			t.Fatalf("HEAD: %d %v", head.Code, head.Header())
		}
	})

	t.Run("SV-DATA-02 TestData_RangeResume: a Range continues a download; If-Range with the current ETag resumes, with an old one sends the whole file [REQ-05]", func(t *testing.T) {
		f := New(dataDir(t), 6)
		rec, _ := serve(t, f, "GET", dbName, map[string]string{"Range": "bytes=4000-"})
		if rec.Code != 206 || !bytes.Equal(rec.Body.Bytes(), gz[4000:]) || rec.Header().Get("Content-Range") != "bytes 4000-10003/10004" {
			t.Fatalf("%d %v", rec.Code, rec.Header())
		}
		rec, _ = serve(t, f, "GET", dbName, map[string]string{"Range": "bytes=4000-", "If-Range": etagOf(gz)})
		if rec.Code != 206 || rec.Body.Len() != len(gz)-4000 {
			t.Fatalf("If-Range current: %d", rec.Code)
		}
		rec, _ = serve(t, f, "GET", dbName, map[string]string{"Range": "bytes=4000-", "If-Range": etagOf([]byte("old"))})
		if rec.Code != 200 || !bytes.Equal(rec.Body.Bytes(), gz) {
			t.Fatalf("If-Range old: %d", rec.Code)
		}
	})

	t.Run("SV-DATA-03 TestData_NoTraversal: dot-dot, slashes, backslashes, absolute paths, hidden names, folders and links (out of the folder or not) are 404 [REQ-05][REQ-14]", func(t *testing.T) {
		f := New(dataDir(t), 6)
		for _, name := range []string{"..", "../manifest.json", "sub/inner.json", "sub", `sub\inner.json`, "/etc/passwd", "escape.json", "alias.json", ".hidden.json", "", "manifest.json/", "nofile.json", "manifest.json\x00"} {
			rec, err := serve(t, f, "GET", name, nil)
			if !errors.Is(err, ErrNotFound) || rec.Body.Len() != 0 {
				t.Errorf("%q: %v %d %q", name, err, rec.Code, rec.Body)
			}
		}
	})

	t.Run("SV-DATA-04 TestData_NoContentEncodingOnGzip: a .gz file is application/gzip, never Content-Encoding, bytes as on disk [REQ-05]", func(t *testing.T) {
		f := New(dataDir(t), 6)
		rec, _ := serve(t, f, "GET", dbName, map[string]string{"Accept-Encoding": "gzip"})
		if rec.Code != 200 || rec.Header().Get("Content-Type") != "application/gzip" || rec.Header().Get("Content-Encoding") != "" || !bytes.Equal(rec.Body.Bytes(), gz) {
			t.Fatalf("%d %v", rec.Code, rec.Header())
		}
		rec, _ = serve(t, f, "GET", "points-1.bin", nil)
		if rec.Header().Get("Content-Type") != "application/octet-stream" {
			t.Fatal(rec.Header())
		}
	})

	t.Run("SV-DATA-05 TestData_ImmutableOnVersionedFiles: every file but the manifest, routing.json and ads.json (SV-DATA-24) is cached for a year, immutable [REQ-05]", func(t *testing.T) {
		f := New(dataDir(t), 6)
		for _, n := range []string{dbName, "points-1.bin"} {
			rec, _ := serve(t, f, "GET", n, nil)
			if rec.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" {
				t.Fatalf("%s: %v", n, rec.Header())
			}
		}
	})

	t.Run("SV-DATA-06 TestData_Etag304: If-None-Match with the ETag is 304 with no body; the ETag follows a change of the file [REQ-05]", func(t *testing.T) {
		dir := dataDir(t)
		f := New(dir, 6)
		rec, _ := serve(t, f, "GET", "manifest.json", map[string]string{"If-None-Match": etagOf([]byte(manifest))})
		if rec.Code != 304 || rec.Body.Len() != 0 {
			t.Fatalf("%d", rec.Code)
		}
		changed := []byte(`{"dataVersion":"2026-12-01.0.aaaaaaaa"}` + "\n")
		os.WriteFile(filepath.Join(dir, "manifest.json"), changed, 0o644)
		later := time.Now().Add(time.Minute)
		os.Chtimes(filepath.Join(dir, "manifest.json"), later, later)
		rec, _ = serve(t, f, "GET", "manifest.json", map[string]string{"If-None-Match": etagOf([]byte(manifest))})
		if rec.Code != 200 || rec.Header().Get("ETag") != etagOf(changed) || rec.Body.String() != string(changed) {
			t.Fatalf("%d %v", rec.Code, rec.Header())
		}
	})

	t.Run("SV-DATA-07 TestData_UnknownExtension404: only .json, .gz, .db and .bin are served [REQ-05]", func(t *testing.T) {
		f := New(dataDir(t), 6)
		if _, err := serve(t, f, "GET", "notes.txt", nil); !errors.Is(err, ErrNotFound) {
			t.Fatal(err)
		}
	})
}

func TestFreshNames(t *testing.T) {
	t.Run("SV-DATA-24 routing.json and ads.json are served no-cache with the manifest's validators, so a phone asks again each time and gets 304 when nothing changed; every other name keeps a year, immutable; a missing one is 404 [REQ-21]", func(t *testing.T) {
		dir := dataDir(t)
		routing := []byte(`{"format":1,"enabled":true}` + "\n")
		ads := []byte(`{"ads":[]}` + "\n")
		for name, b := range map[string][]byte{"routing.json": routing, "ads.json": ads,
			"routing-1.json": []byte("{}"), "ads-1.json": []byte("{}"), "ads.json.gz": gz} {
			if err := os.WriteFile(filepath.Join(dir, name), b, 0o644); err != nil {
				t.Fatal(err)
			}
		}
		f := New(dir, 6)

		man, err := serve(t, f, "GET", Manifest, nil)
		if err != nil || man.Code != 200 {
			t.Fatalf("manifest: %v %d", err, man.Code)
		}
		for name, body := range map[string][]byte{"routing.json": routing, "ads.json": ads} {
			rec, err := serve(t, f, "GET", name, nil)
			if err != nil || rec.Code != 200 || rec.Body.String() != string(body) {
				t.Fatalf("%s: %v %d %q", name, err, rec.Code, rec.Body.String())
			}
			h := rec.Header()
			if h.Get("Cache-Control") != "no-cache" {
				t.Fatalf("%s: Cache-Control %q, want no-cache", name, h.Get("Cache-Control"))
			}
			// The same freshness headers and validators as the manifest's answer.
			for _, k := range []string{"Cache-Control", "Content-Type", "Accept-Ranges"} {
				if h.Get(k) != man.Header().Get(k) {
					t.Fatalf("%s: %s %q, the manifest has %q", name, k, h.Get(k), man.Header().Get(k))
				}
			}
			if h.Get("ETag") != etagOf(body) || h.Get("Last-Modified") == "" || h.Get("Content-Length") != strconv.Itoa(len(body)) {
				t.Fatalf("%s: %v", name, h)
			}
			// Asked again with the validator: a short "not changed", still no-cache.
			again, err := serve(t, f, "GET", name, map[string]string{"If-None-Match": etagOf(body)})
			if err != nil || again.Code != 304 || again.Body.Len() != 0 || again.Header().Get("Cache-Control") != "no-cache" || again.Header().Get("ETag") != etagOf(body) {
				t.Fatalf("%s again: %v %d %v", name, err, again.Code, again.Header())
			}
			head, err := serve(t, f, "HEAD", name, nil)
			if err != nil || head.Code != 200 || head.Body.Len() != 0 || head.Header().Get("Cache-Control") != "no-cache" {
				t.Fatalf("%s HEAD: %v %d %v", name, err, head.Code, head.Header())
			}
		}
		// Only those two exact names: every other file, names like them included, keeps exactly what it had.
		for _, name := range []string{dbName, "points-1.bin", "routing-1.json", "ads-1.json", "ads.json.gz"} {
			rec, err := serve(t, f, "GET", name, nil)
			if err != nil || rec.Code != 200 || rec.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" {
				t.Fatalf("%s: %v %d %v", name, err, rec.Code, rec.Header())
			}
		}
		// A folder without them answers 404, as for any missing name.
		bare := New(dataDir(t), 6)
		for _, name := range []string{"routing.json", "ads.json"} {
			if _, err := serve(t, bare, "GET", name, nil); !errors.Is(err, ErrNotFound) {
				t.Fatalf("%s missing: %v", name, err)
			}
		}
	})
}

// blockingWriter holds the first write until released.
type blockingWriter struct {
	*httptest.ResponseRecorder
	once    sync.Once
	entered chan struct{}
	release chan struct{}
}

func (b *blockingWriter) Write(p []byte) (int, error) {
	b.once.Do(func() {
		close(b.entered)
		<-b.release
	})
	return b.ResponseRecorder.Write(p)
}

func TestDownloadsCapped(t *testing.T) {
	t.Run("SV-DATA-08 TestData_DownloadsCapped: while the cap of downloads is busy the next is refused at once; a finished one frees its place [REQ-05]", func(t *testing.T) {
		f := New(dataDir(t), 2)
		var held []*blockingWriter
		done := make(chan error, 2)
		for i := 0; i < 2; i++ {
			bw := &blockingWriter{ResponseRecorder: httptest.NewRecorder(), entered: make(chan struct{}), release: make(chan struct{})}
			held = append(held, bw)
			go func() { done <- f.Serve(bw, httptest.NewRequest("GET", "/data/x", nil), dbName) }()
			<-bw.entered
		}
		if _, err := serve(t, f, "GET", dbName, nil); !errors.Is(err, ErrBusy) {
			t.Fatalf("third download: %v", err)
		}
		close(held[0].release)
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		if rec, err := serve(t, f, "GET", dbName, nil); err != nil || rec.Code != 200 {
			t.Fatalf("after one finished: %v", err)
		}
		close(held[1].release)
		<-done
	})
}

func TestFreshNamesTakeNoSlot(t *testing.T) {
	t.Run("SV-DATA-25 routing.json and ads.json, like the manifest, take no download slot: with every slot held, by one address and in all, they are still answered 200 while another data file is refused busy (503) [REQ-21]", func(t *testing.T) {
		dir := dataDir(t)
		for _, name := range []string{"routing.json", "ads.json"} {
			if err := os.WriteFile(filepath.Join(dir, name), []byte(`{"format":1}`), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		f := New(dir, PerClient) // so one address holding PerClient downloads also fills every slot
		var held []*blockingWriter
		done := make(chan error, PerClient)
		for i := 0; i < PerClient; i++ {
			bw := &blockingWriter{ResponseRecorder: httptest.NewRecorder(), entered: make(chan struct{}), release: make(chan struct{})}
			held = append(held, bw)
			go func() { done <- f.ServeFor(bw, httptest.NewRequest("GET", "/data/x", nil), dbName, "203.0.113.1") }()
			<-bw.entered
		}
		for _, client := range []string{"203.0.113.1", "203.0.113.2"} {
			for _, name := range []string{"routing.json", "ads.json", Manifest} {
				rec := httptest.NewRecorder()
				if err := f.ServeFor(rec, httptest.NewRequest("GET", "/data/x", nil), name, client); err != nil || rec.Code != 200 {
					t.Fatalf("%s for %s with the slots full: %v %d", name, client, err, rec.Code)
				}
			}
			if err := f.ServeFor(httptest.NewRecorder(), httptest.NewRequest("GET", "/data/x", nil), "points-1.bin", client); !errors.Is(err, ErrBusy) {
				t.Fatalf("points-1.bin for %s with the slots full: %v, want busy", client, err)
			}
		}
		for _, bw := range held {
			close(bw.release)
			<-done
		}
	})
}

// deadlineWriter records the write deadlines set through http.ResponseController and the time of each write.
type deadlineWriter struct {
	*httptest.ResponseRecorder
	mu        sync.Mutex
	deadlines []time.Time
	writes    int
	bad       []string
}

func (d *deadlineWriter) SetWriteDeadline(t time.Time) error {
	d.mu.Lock()
	d.deadlines = append(d.deadlines, t)
	d.mu.Unlock()
	return nil
}

func (d *deadlineWriter) Write(p []byte) (int, error) {
	d.mu.Lock()
	now := time.Now()
	if len(d.deadlines) == 0 || d.deadlines[len(d.deadlines)-1].After(now.Add(StallTime+time.Second)) || d.deadlines[len(d.deadlines)-1].Before(now) {
		d.bad = append(d.bad, "write with no fresh deadline")
	}
	d.writes++
	d.mu.Unlock()
	return d.ResponseRecorder.Write(p)
}

func TestDownloadsShared(t *testing.T) {
	t.Run("SV-DATA-12 SD-4 one client address holds at most PerClient downloads; another address is still served; the manifest never waits for a slot [REQ-05]", func(t *testing.T) {
		f := New(dataDir(t), 6)
		var held []*blockingWriter
		done := make(chan error, PerClient)
		for i := 0; i < PerClient; i++ {
			bw := &blockingWriter{ResponseRecorder: httptest.NewRecorder(), entered: make(chan struct{}), release: make(chan struct{})}
			held = append(held, bw)
			go func() { done <- f.ServeFor(bw, httptest.NewRequest("GET", "/data/x", nil), dbName, "203.0.113.9") }()
			<-bw.entered
		}
		rec := httptest.NewRecorder()
		if err := f.ServeFor(rec, httptest.NewRequest("GET", "/data/x", nil), dbName, "203.0.113.9"); !errors.Is(err, ErrBusy) {
			t.Fatalf("a third download from the same address: %v", err)
		}
		rec = httptest.NewRecorder()
		if err := f.ServeFor(rec, httptest.NewRequest("GET", "/data/x", nil), dbName, "198.51.100.4"); err != nil || rec.Code != 200 {
			t.Fatalf("another address: %v %d", err, rec.Code)
		}
		// With every slot taken (cap 2, both by one address), the manifest is still answered.
		g := New(dataDir(t), PerClient)
		var gh []*blockingWriter
		gdone := make(chan error, PerClient)
		for i := 0; i < PerClient; i++ {
			bw := &blockingWriter{ResponseRecorder: httptest.NewRecorder(), entered: make(chan struct{}), release: make(chan struct{})}
			gh = append(gh, bw)
			go func() { gdone <- g.ServeFor(bw, httptest.NewRequest("GET", "/data/x", nil), dbName, "203.0.113.9") }()
			<-bw.entered
		}
		rec = httptest.NewRecorder()
		if err := g.ServeFor(rec, httptest.NewRequest("GET", "/data/x", nil), Manifest, "198.51.100.4"); err != nil || rec.Code != 200 {
			t.Fatalf("manifest while the slots are full: %v %d", err, rec.Code)
		}
		for _, b := range append(held, gh...) {
			close(b.release)
		}
		for i := 0; i < PerClient; i++ {
			<-done
			<-gdone
		}
	})

	t.Run("SV-DATA-13 SD-4 a download that stops moving is cut: every write gets a fresh deadline of StallTime, never more than DownloadTime from the start [REQ-05]", func(t *testing.T) {
		big := filepath.Join(t.TempDir(), "data")
		os.Mkdir(big, 0o755)
		os.WriteFile(filepath.Join(big, "big.bin"), bytes.Repeat([]byte("x"), 1<<20), 0o644)
		f := New(big, 6)
		dw := &deadlineWriter{ResponseRecorder: httptest.NewRecorder()}
		start := time.Now()
		if err := f.ServeFor(dw, httptest.NewRequest("GET", "/data/big.bin", nil), "big.bin", "203.0.113.9"); err != nil {
			t.Fatal(err)
		}
		if dw.writes < 2 || len(dw.bad) > 0 || dw.Body.Len() != 1<<20 {
			t.Fatalf("%d writes, %d bytes, problems %v", dw.writes, dw.Body.Len(), dw.bad)
		}
		for _, d := range dw.deadlines {
			if d.After(start.Add(DownloadTime + time.Second)) {
				t.Fatalf("deadline %v past the whole download's limit", d)
			}
		}
	})
}

func TestAssetLinks(t *testing.T) {
	const p1 = "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99"
	const p2 = "11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF:11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF"

	t.Run("SV-DATA-10 TestAssetLinks_Json: one statement for the app's package with every release fingerprint [REQ-07]", func(t *testing.T) {
		b, ok := AssetLinks("io.github.edwh.interestingrocks", []string{p1, strings.ToLower(p2)}, "")
		if !ok {
			t.Fatal("not built")
		}
		var v []struct {
			Relation []string `json:"relation"`
			Target   struct {
				Namespace   string   `json:"namespace"`
				PackageName string   `json:"package_name"`
				Prints      []string `json:"sha256_cert_fingerprints"`
			} `json:"target"`
		}
		if err := json.Unmarshal(b, &v); err != nil {
			t.Fatal(err)
		}
		if len(v) != 1 || v[0].Relation[0] != "delegate_permission/common.handle_all_urls" || v[0].Target.Namespace != "android_app" ||
			v[0].Target.PackageName != "io.github.edwh.interestingrocks" || strings.Join(v[0].Target.Prints, ",") != p1+","+p2 {
			t.Fatalf("%s", b)
		}
	})

	t.Run("SV-DATA-11 TestAssetLinks_404WhenUnset and TestAssetLinks_DebugEntry: no fingerprint means no file; a debug fingerprint adds <APP_ID>.dev [REQ-07]", func(t *testing.T) {
		if _, ok := AssetLinks("io.github.edwh.interestingrocks", nil, ""); ok {
			t.Fatal("built with no fingerprint")
		}
		b, ok := AssetLinks("io.github.edwh.interestingrocks", []string{p1}, p2)
		if !ok || !strings.Contains(string(b), `"package_name":"io.github.edwh.interestingrocks.dev"`) || strings.Count(string(b), "delegate_permission") != 2 {
			t.Fatalf("%s", b)
		}
		b, ok = AssetLinks("io.github.edwh.interestingrocks", nil, p2)
		if !ok || strings.Count(string(b), "delegate_permission") != 1 || !strings.Contains(string(b), ".dev") {
			t.Fatalf("debug only: %s", b)
		}
	})
}

func TestAppleAppSiteAssociation(t *testing.T) {
	t.Run("SV-DATA-14 TestAppleAssociation_Json: the app's identifier (team and bundle id) claims the sign-in link's path and no other [REQ-07]", func(t *testing.T) {
		b, ok := AppleAppSiteAssociation(" ABCDE12345 ", "io.github.edwh.interestingrocks")
		if !ok {
			t.Fatal("not built")
		}
		var v struct {
			Applinks struct {
				Details []struct {
					AppIDs     []string            `json:"appIDs"`
					Components []map[string]string `json:"components"`
				} `json:"details"`
			} `json:"applinks"`
		}
		if err := json.Unmarshal(b, &v); err != nil {
			t.Fatal(err)
		}
		d := v.Applinks.Details
		if len(d) != 1 || strings.Join(d[0].AppIDs, ",") != "ABCDE12345.io.github.edwh.interestingrocks" || len(d[0].Components) != 1 || d[0].Components[0]["/"] != "/signin" {
			t.Fatalf("%s", b)
		}
		// nothing else is claimed: no web credentials, no app clips, no wildcard path
		if strings.Contains(string(b), "webcredentials") || strings.Contains(string(b), "appclips") || strings.Contains(string(b), "*") {
			t.Fatalf("claims more than the sign-in link: %s", b)
		}
	})

	t.Run("SV-DATA-15 TestAppleAssociation_404WhenUnset: no team id, or no app id, means no file [REQ-07]", func(t *testing.T) {
		if _, ok := AppleAppSiteAssociation("", "io.github.edwh.interestingrocks"); ok {
			t.Fatal("built with no team id")
		}
		if _, ok := AppleAppSiteAssociation("ABCDE12345", " "); ok {
			t.Fatal("built with no app id")
		}
	})
}

func TestDownloads_TooSlow(t *testing.T) {
	t.Run("SV-DATA-30 a download has a minute to get going, and then has to average 8 KB a second [REQ-17]", func(t *testing.T) {
		for _, c := range []struct {
			sent int64
			took time.Duration
			slow bool
		}{{0, SlowGrace, false}, {0, SlowGrace + time.Second, true}, {200 * SlowBytes, 199 * time.Second, false}, {200 * SlowBytes, 201 * time.Second, true}} {
			if got := tooSlow(c.sent, c.took); got != c.slow {
				t.Errorf("%d bytes in %v: %v", c.sent, c.took, got)
			}
		}
	})
}
