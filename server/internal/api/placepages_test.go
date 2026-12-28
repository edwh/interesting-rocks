package api_test

import (
	"bytes"
	"html"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"interestingrocks/internal/api"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

// A place's page and picture through the whole server (docs/app/design/server.md section 17). The words, the drawing and
// the reading of the database have their own tests in package placepages. Every place here is made up.

var pagePlaces = []fixtures.PlaceRow{
	{ID: "plaques-1201", Layer: "artwork", Name: "Blue plaque, Ada Lovelace", Kind: "Plaque", Where: "St James's Square, London", Lat5: 5150730, Lon5: -12760,
		Detail: map[string]any{"about": "On the front of the house."}},
	{ID: "nasty", Layer: "artwork", Name: `<script>alert("1")</script> & 'co'`, Kind: `"><img src=x onerror=alert(2)>`, Where: "</title><b>Here</b>", Lat5: 5400000, Lon5: -250000,
		Detail: map[string]any{"about": "</style><script>alert(3)</script>", "note": "<i>note</i>", "url": "javascript:alert(4)", "src": "commons File:<b>.jpg; lpo <u>x</u>", "artist": `" onload="alert(5)`, "group_name": "<s>"}},
	{ID: "mss-zz_test01", Layer: "milestones", Name: "Milepost, Testing", Kind: "Milepost", Where: "Testing, Testshire", Lat5: 5300000, Lon5: -100000,
		Detail: map[string]any{"url": "https://www.geograph.org.uk/photo/1", "about": "By the lay-by.", "note": "Last recorded by the Milestone Society in 2021."}},
	{ID: "small-1", Layer: "milestones", Tier: 2, Name: "Milestone, B99", Kind: "Milestone", Lat5: 5400000, Lon5: -250000},
}

func placePagesOn(t *testing.T, env map[string]string, opts ...testutil.Option) (*testutil.Harness, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "places.db")
	fixtures.PlacesDB(t, path, pagePlaces, map[string]string{"old-plaque": "plaques-1201"})
	kv := map[string]string{"PLACE_PAGES_DB": path, "PHOTOS_ENABLED": "1"}
	for k, v := range env {
		kv[k] = v
	}
	return testutil.New(t, append(opts, testutil.WithEnv(kv))...), path
}

var metaRE = regexp.MustCompile(`<meta (?:name|property)="([^"]+)" content="([^"]*)">`)

func metaOf(page []byte) map[string]string {
	out := map[string]string{}
	for _, m := range metaRE.FindAllSubmatch(page, -1) {
		out[string(m[1])] = html.UnescapeString(string(m[2]))
	}
	return out
}

func TestPlacePages(t *testing.T) {
	const site = testutil.PublicURL
	t.Run("SV-PLPAGE-20 with PLACE_PAGES_DB empty there is no page and no picture of a place [REQ-03]", func(t *testing.T) {
		h := testutil.New(t)
		for _, path := range []string{"/place/plaques-1201", "/place/plaques-1201/preview.png", "/place/"} {
			if r := h.Do("GET", path, "", nil); r.Status != 404 || r.JSON()["error"] == nil {
				t.Errorf("%s: %d %s", path, r.Status, r.Raw)
			}
		}
	})
	t.Run("SV-PLPAGE-21 a place's page holds the tags a link's preview is made from, all absolute, its facts, the way to the map and to both stores, and no script [REQ-03]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		r := h.Do("GET", "/place/plaques-1201", "", nil)
		if r.Status != 200 || r.Header.Get("Content-Type") != "text/html; charset=utf-8" || r.Header.Get("Cache-Control") != "public, max-age=3600" || r.Header.Get("X-Robots-Tag") != "" {
			t.Fatalf("%d %v", r.Status, r.Header)
		}
		m := metaOf(r.Raw)
		image := regexp.MustCompile(`^` + regexp.QuoteMeta(site) + `/place/plaques-1201/preview\.png\?v=[0-9a-f]{12}$`)
		for k, want := range map[string]string{
			"og:title": "Blue plaque, Ada Lovelace, St James's Square, London", "og:url": site + "/place/plaques-1201", "og:site_name": "rocks.example.org",
			"og:image:width": "1200", "og:image:height": "630", "og:image:type": "image/png", "og:image:alt": "Blue plaque, Ada Lovelace, with a small map showing where it is.",
			"twitter:card": "summary_large_image", "twitter:title": m["og:title"], "twitter:image": m["og:image"], "twitter:description": m["og:description"], "description": m["og:description"],
			"og:description": "Plaque, St James's Square, London. On the front of the house. One of 245,148 places on interesting-rocks.org, a free map and app.",
		} {
			if m[k] != want {
				t.Errorf("%s: %q, want %q", k, m[k], want)
			}
		}
		if !image.MatchString(m["og:image"]) {
			t.Errorf("og:image %q", m["og:image"])
		}
		page := string(r.Raw)
		for _, want := range []string{`<link rel="canonical" href="` + site + `/place/plaques-1201">`, `href="/map/#plaques-1201"`, "See it on the map", "Interesting Rocks is a free map of 245,148 places in Britain",
			"https://apps.apple.com/", "https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks", "Data: © OpenStreetMap contributors (ODbL)", `<html lang="en-GB">`} {
			if !strings.Contains(page, want) {
				t.Errorf("no %q", want)
			}
		}
		if strings.Contains(strings.ToLower(page), "<script") || strings.Contains(page, "ZgotmplZ") {
			t.Error("a script, or a value the template refused")
		}
		if csp := r.Header.Get("Content-Security-Policy"); !strings.HasPrefix(csp, "default-src 'none'") || strings.Contains(csp, "script-src") || !strings.Contains(csp, "img-src 'self'") || !strings.Contains(csp, "frame-ancestors 'none'") {
			t.Errorf("policy %q", csp)
		}
		if r2 := h.Do("GET", "/place/plaques-1201", "", nil, testutil.Header("If-None-Match", r.Header.Get("ETag"))); r2.Status != 304 || len(r2.Raw) != 0 {
			t.Errorf("again: %d, %d bytes", r2.Status, len(r2.Raw))
		}
		if r2 := h.Do("HEAD", "/place/plaques-1201", "", nil); r2.Status != 200 || len(r2.Raw) != 0 {
			t.Errorf("HEAD: %d, %d bytes", r2.Status, len(r2.Raw))
		}
	})
	t.Run("SV-PLPAGE-22 whatever a record holds is text on the page: no tag, no attribute and no script link comes out of it [REQ-03]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		r := h.Do("GET", "/place/nasty", "", nil)
		if r.Status != 200 {
			t.Fatal(r.Status)
		}
		page := string(r.Raw)
		for _, bad := range []string{"<script", "<img src=x", "<b>", "<i>", "<u>", "<s>", `onload="alert`, "javascript:", "</style><"} {
			if strings.Contains(page, bad) {
				t.Errorf("%q is in the page", bad)
			}
		}
		if n := strings.Count(page, "</title>"); n != 1 {
			t.Errorf("%d titles end", n)
		}
		if m := metaOf(r.Raw); !strings.HasPrefix(m["og:title"], `<script>alert("1")</script> & 'co'`) {
			t.Errorf("the title as text: %q", m["og:title"])
		}
		if p := h.Do("GET", "/place/nasty/preview.png", "", nil); p.Status != 200 {
			t.Errorf("picture %d", p.Status)
		}
	})
	t.Run("SV-PLPAGE-23 an id that moved answers 301 to the new one, for the page and for the picture; a slash at the end is dropped; an unknown place is a 404 page that leads to the map [REQ-03]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		for from, to := range map[string]string{"/place/old-plaque": "/place/plaques-1201", "/place/old-plaque/preview.png": "/place/plaques-1201/preview.png", "/place/plaques-1201/": "/place/plaques-1201"} {
			if r := h.Do("GET", from, "", nil); r.Status != 301 || r.Header.Get("Location") != to {
				t.Errorf("%s: %d to %q", from, r.Status, r.Header.Get("Location"))
			}
		}
		for _, path := range []string{"/place/nobody", "/place/Plaques-1201", "/place/nobody/", "/place/", "/place/nobody/preview.png", "/place/%3Cb%3E"} {
			r := h.Do("GET", path, "", nil)
			if r.Status == 301 && path == "/place/nobody/" {
				r = h.Do("GET", r.Header.Get("Location"), "", nil)
			}
			page := string(r.Raw)
			if r.Status != 404 || !strings.Contains(page, `href="/map/"`) || !strings.Contains(page, "We couldn&#39;t find that place") || !strings.Contains(page, `<meta name="robots" content="noindex">`) ||
				strings.Contains(page, "og:") || r.Header.Get("Cache-Control") != "no-store" {
				t.Errorf("%s: %d %v", path, r.Status, r.Header)
			}
		}
	})
	t.Run("SV-PLPAGE-24 a record of the Milestone Society shows the Society's own credit with its number, dates, logo and link; a place the website's map leaves out leads to OpenStreetMap and says it is in the app [REQ-13][REQ-03]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		page := html.UnescapeString(string(h.Do("GET", "/place/mss-zz_test01", "", nil).Raw))
		for _, want := range []string{"From the records of The Milestone Society", "Record ZZ_TEST01", "Data © The Milestone Society, revised between 1 May 2025 and 2 June 2026. Used with permission.",
			`href="https://www.milestonesociety.co.uk/"`, "/images/milestone-society-logo.png", `href="https://www.geograph.org.uk/photo/1"`, "See a photo of it on Geograph"} {
			if !strings.Contains(page, want) {
				t.Errorf("no %q", want)
			}
		}
		if strings.Contains(page, "Historic England") {
			t.Error("the layer's other sources are credited for the Society's record")
		}
		small := html.UnescapeString(string(h.Do("GET", "/place/small-1", "", nil).Raw))
		if !strings.Contains(small, `href="https://www.openstreetmap.org/?mlat=54&mlon=-2.5#map=16/54/-2.5"`) || !strings.Contains(small, "This one is in the app.") || strings.Contains(small, "/map/#") {
			t.Error("a place not on the website's map")
		}
		if strings.Contains(small, "Milestone data ©") || !strings.Contains(small, "Data: Contains Historic England data © Historic England.") {
			t.Error("the Society is credited for a record that is not its own")
		}
	})
	t.Run("SV-PLPAGE-25 the picture is a PNG any site may show, 304 for a client that has it without being drawn again, and changes no row [REQ-03]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		before := h.Checksum(nil)
		r := h.Do("GET", "/place/plaques-1201/preview.png?v=whatever", "", nil)
		if r.Status != 200 || r.Header.Get("Content-Type") != "image/png" || r.Header.Get("Cross-Origin-Resource-Policy") != "cross-origin" || r.Header.Get("Cache-Control") != "public, max-age=3600" {
			t.Fatalf("%d %v", r.Status, r.Header)
		}
		if c, err := png.DecodeConfig(bytes.NewReader(r.Raw)); err != nil || c.Width != 1200 || c.Height != 630 || len(r.Raw) > 250_000 {
			t.Fatalf("%+v %v, %d bytes", c, err, len(r.Raw))
		}
		tag := r.Header.Get("ETag")
		if r2 := h.Do("GET", "/place/plaques-1201/preview.png", "", nil, testutil.Header("If-None-Match", tag)); r2.Status != 304 || r2.Header.Get("ETag") != tag {
			t.Errorf("again: %d", r2.Status)
		}
		if r2 := h.Do("HEAD", "/place/plaques-1201/preview.png", "", nil); r2.Status != 200 || len(r2.Raw) != 0 || r2.Header.Get("Content-Type") != "image/png" {
			t.Errorf("HEAD: %d %v", r2.Status, r2.Header)
		}
		h.Do("GET", "/place/plaques-1201", "", nil)
		if h.Checksum(nil) != before {
			t.Error("a page or a picture changed the server's database")
		}
	})
	t.Run("SV-PLPAGE-26 one address may ask for 60 pages at once and then one a second, and for 20 pictures and then one in five seconds [REQ-03]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		last := func(path string, n int) *testutil.Response {
			var r *testutil.Response
			for range n {
				r = h.Do("GET", path, "", nil)
			}
			return r
		}
		if r := last("/place/nobody", 60); r.Status != 404 {
			t.Fatalf("the 60th page: %d", r.Status)
		}
		if r := last("/place/nobody", 1); r.Status != 429 || r.Header.Get("Retry-After") == "" {
			t.Errorf("the 61st: %d", r.Status)
		}
		if r := last("/place/plaques-1201/preview.png", 20); r.Status != 200 {
			t.Fatalf("the 20th picture: %d", r.Status)
		}
		if r := last("/place/plaques-1201/preview.png", 1); r.Status != 429 {
			t.Errorf("the 21st: %d", r.Status)
		}
		h.Clock.Advance(5 * time.Second)
		if r := last("/place/plaques-1201/preview.png", 1); r.Status != 200 {
			t.Errorf("five seconds later: %d", r.Status)
		}
	})
	t.Run("SV-PLPAGE-27 while the places cannot be read the page says to try again (503), and it works as soon as the file is there [REQ-03]", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "later.db")
		h := testutil.New(t, testutil.WithEnv(map[string]string{"PLACE_PAGES_DB": path}))
		if w := strings.Join(h.Cfg.Warnings(), "\n"); !strings.Contains(w, "PLACE_PAGES_DB cannot be opened") {
			t.Errorf("no warning: %s", w)
		}
		for _, p := range []string{"/place/plaques-1201", "/place/plaques-1201/preview.png"} {
			if r := h.Do("GET", p, "", nil); r.Status != 503 || r.Header.Get("Retry-After") == "" || !bytes.Contains(r.Raw, []byte("Please try again in a few minutes.")) {
				t.Errorf("%s: %d %s", p, r.Status, r.Header)
			}
		}
		if h.Do("GET", "/v1/health", "", nil).Status != 200 {
			t.Error("the rest of the server is not up")
		}
		fixtures.PlacesDB(t, path, pagePlaces, nil)
		if r := h.Do("GET", "/place/plaques-1201", "", nil); r.Status != 200 {
			t.Errorf("with the file: %d", r.Status)
		}
	})
}

func TestPlacePages_Photo(t *testing.T) {
	big := image.NewRGBA(image.Rect(0, 0, 1600, 1200)) // a plain green photo, so that the picture can be told from the card
	for i := 0; i < len(big.Pix); i += 4 {
		copy(big.Pix[i:], []byte{20, 160, 60, 255})
	}
	var b bytes.Buffer
	if err := jpeg.Encode(&b, big, nil); err != nil {
		t.Fatal(err)
	}
	file := b.Bytes()
	const page, picture = "/place/plaques-1201", "/place/plaques-1201/preview.png"
	type seen struct{ figure, version, ctype string }
	look := func(t *testing.T, h *testutil.Harness) seen {
		t.Helper()
		h.Clock.Advance(time.Minute) // the limits refill
		r := h.Do("GET", page, "", nil)
		if r.Status != 200 {
			t.Fatalf("page %d", r.Status)
		}
		m := metaOf(r.Raw)
		s := seen{version: m["og:image"], ctype: m["og:image:type"]}
		if f := regexp.MustCompile(`(?s)<figure>.*</figure>`).Find(r.Raw); f != nil {
			s.figure = html.UnescapeString(string(f))
		}
		p := h.Do("GET", picture, "", nil)
		if p.Status != 200 || p.Header.Get("Content-Type") != s.ctype {
			t.Fatalf("picture %d %q, the page says %q", p.Status, p.Header.Get("Content-Type"), s.ctype)
		}
		img, _, err := image.Decode(bytes.NewReader(p.Raw))
		if err != nil {
			t.Fatal(err)
		}
		r8, g8, b8, _ := img.At(600, 40).RGBA()
		at := color.RGBA{uint8(r8 >> 8), uint8(g8 >> 8), uint8(b8 >> 8), 255}
		if green := at.G > 140 && at.R < 60; green != (s.figure != "") {
			t.Errorf("the page has the photo: %v, the picture: %v (%v)", s.figure != "", green, at)
		}
		return s
	}
	t.Run("SV-PLPAGE-30 an accepted photo is on the page and in the picture with its credit and licence, the newest accepted when there are more [REQ-22][REQ-13]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		d := rkAccount(h, alice)
		card := look(t, h)
		if card.figure != "" || card.ctype != "image/png" {
			t.Fatalf("before any photo: %+v", card)
		}
		one := photoOf(t, upload(h, d.Token, photoRec(1, file), file))["key"].(string)
		if got := look(t, h); got != card {
			t.Errorf("a photo waiting to be checked shows: %+v", got)
		}
		setState(h, one, "accepted", h.Clock.Now())
		first := look(t, h)
		if first.ctype != "image/jpeg" || first.version == card.version || !strings.Contains(first.figure, `src="/photos/`+one+`-d.jpg"`) || !strings.Contains(first.figure, "Photo: Ada L., ") ||
			!strings.Contains(first.figure, `<a href="https://creativecommons.org/licenses/by-sa/4.0/" rel="license noopener">CC BY-SA 4.0</a>`) || !strings.Contains(first.figure, `alt="Blue plaque, Ada Lovelace: photo by Ada L."`) {
			t.Errorf("accepted: %+v", first)
		}
		rec := photoRec(2, file)
		rec["credit"] = "Bea M."
		two := photoOf(t, upload(h, d.Token, rec, file))["key"].(string)
		setState(h, two, "accepted", h.Clock.Now().Add(time.Minute))
		if got := look(t, h); !strings.Contains(got.figure, two) || !strings.Contains(got.figure, "Bea M.") || got.version == first.version {
			t.Errorf("the newest: %+v", got)
		}
		// Taken down, the newest leaves at once, for a client that holds the old picture's tag too.
		held := h.Do("GET", picture, "", nil).Header.Get("ETag")
		setState(h, two, "taken_down", h.Clock.Now())
		if got := look(t, h); got != first {
			t.Errorf("after it was taken down: %+v, want %+v", got, first)
		}
		if r := h.Do("GET", picture, "", nil, testutil.Header("If-None-Match", held)); r.Status != 200 {
			t.Errorf("a client that holds the old picture: %d", r.Status)
		}
		setState(h, one, "taken_down", h.Clock.Now())
		if got := look(t, h); got != card {
			t.Errorf("with none left: %+v, want the card", got)
		}
	})
	t.Run("SV-PLPAGE-31 a photo that is waiting, refused, hidden by reports, removed, out of date, or of a muted or review account is on neither, and with photos off none is [REQ-22]", func(t *testing.T) {
		h, _ := placePagesOn(t, nil)
		d := rkAccount(h, alice)
		card := look(t, h)
		key := photoOf(t, upload(h, d.Token, photoRec(1, file), file))["key"].(string)
		for _, state := range []string{"pending", "rejected", "removed", "taken_down", "expired"} {
			setState(h, key, state, h.Clock.Now())
			if got := look(t, h); got != card {
				t.Errorf("%s: %+v", state, got)
			}
		}
		setState(h, key, "accepted", h.Clock.Now())
		if got := look(t, h); got == card {
			t.Fatal("accepted, it does not show")
		}
		for what, sql := range map[string][2]string{
			"hidden":  {"UPDATE photos SET hidden = 1", "UPDATE photos SET hidden = 0"},
			"muted":   {"UPDATE users SET muted_at = 1", "UPDATE users SET muted_at = NULL"},
			"sandbox": {"UPDATE users SET sandbox = 1", "UPDATE users SET sandbox = 0"},
		} {
			h.MustExec(sql[0])
			if got := look(t, h); got != card {
				t.Errorf("%s: %+v", what, got)
			}
			h.MustExec(sql[1])
		}
		if err := os.Remove(filepath.Join(photoDir(h), "files", key+"-d.jpg")); err != nil {
			t.Fatal(err)
		}
		h.Restart()
		h.Clock.Advance(time.Minute)
		if r := h.Do("GET", picture, "", nil); r.Status != 200 || r.Header.Get("Content-Type") != "image/png" {
			t.Errorf("its file gone: %d %s", r.Status, r.Header.Get("Content-Type"))
		}
		off, _ := placePagesOn(t, map[string]string{"PHOTOS_ENABLED": ""})
		if r := off.Do("GET", page, "", nil); r.Status != 200 || bytes.Contains(r.Raw, []byte("<figure>")) {
			t.Errorf("photos off: %d", r.Status)
		}
	})
}

func TestPlacePagesGeograph(t *testing.T) {
	const pageOf = "/place/mss-zz_test01"
	setup := func(t *testing.T, env map[string]string, answer func(w http.ResponseWriter)) (*testutil.Harness, *atomic.Int32) {
		t.Helper()
		var asked atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { asked.Add(1); answer(w) }))
		t.Cleanup(srv.Close)
		t.Cleanup(api.SetGeographForTest(srv.URL))
		h, _ := placePagesOn(t, env)
		return h, &asked
	}
	good := func(w http.ResponseWriter) {
		io.WriteString(w, `{"title":"Post <b>9</b>","realname":"A. N. Other","imgserver":"https://s0.geograph.org.uk","image":"/geophotos/00/00/00/000001_ab.jpg","sizeinfo":["640","480"],"comment":"Painted white.\r\n<i>To Testing</i>"}`)
	}
	on := map[string]string{"GEOGRAPH_KEY": "rocks.example.org"}
	t.Run("SV-PLPAGE-32 a place whose record has a photo on Geograph shows it from Geograph's own server, linked to its photo page, with its title, the photographer's name, the licence and its description, all as text [REQ-13]", func(t *testing.T) {
		h, asked := setup(t, on, good)
		r := h.Do("GET", pageOf, "", nil)
		page := string(r.Raw)
		if r.Status != 200 {
			t.Fatal(r.Status)
		}
		for _, want := range []string{
			`<figure class="geo"><a class="pic" href="https://www.geograph.org.uk/photo/1" rel="noopener"><img src="https://s0.geograph.org.uk/geophotos/00/00/00/000001_ab.jpg" alt="Milepost, Testing: photo by A. N. Other" width="640" height="480"`,
			`Photo: <a href="https://www.geograph.org.uk/photo/1" rel="noopener">Post &lt;b&gt;9&lt;/b&gt;</a> by A. N. Other, <a href="https://creativecommons.org/licenses/by-sa/2.0/" rel="noopener">CC BY-SA 2.0</a>, via <a href="https://www.geograph.org.uk/photo/1" rel="noopener">Geograph</a></figcaption>`,
			"From the photo&#39;s description on Geograph</h2><p>Painted white.\n&lt;i&gt;To Testing&lt;/i&gt;</p>",
		} {
			if !strings.Contains(page, want) {
				t.Errorf("no %q", want)
			}
		}
		if strings.Contains(page, "See a photo of it on Geograph") || strings.Contains(page, "By the lay-by.</p>") || strings.Contains(page, "ZgotmplZ") {
			t.Error("the link beside the photo, our description beside Geograph's, or a value the template refused")
		}
		if csp := r.Header.Get("Content-Security-Policy"); !strings.Contains(csp, "img-src 'self' https://*.geograph.org.uk;") || !strings.HasPrefix(csp, "default-src 'none'") || strings.Contains(csp, "script") {
			t.Errorf("policy %q", csp)
		}
		if m := metaOf(r.Raw); !strings.HasPrefix(m["og:image"], testutil.PublicURL+pageOf+"/preview.png?v=") || m["og:image:type"] != "image/png" || !strings.Contains(m["og:description"], "By the lay-by.") {
			t.Errorf("the preview is not our own card: %q", m)
		}
		h.Do("GET", pageOf, "", nil)
		if other := h.Do("GET", "/place/plaques-1201", "", nil); strings.Contains(other.Header.Get("Content-Security-Policy"), "geograph") {
			t.Error("a page with no photo from Geograph may load from it")
		}
		if n := asked.Load(); n != 1 {
			t.Errorf("%d look-ups", n)
		}
	})
	t.Run("SV-PLPAGE-33 a visitor's photo leads and Geograph's stands under the description; with Geograph down, or no key, the page is there and links to the photo [REQ-13][REQ-22]", func(t *testing.T) {
		h, _ := setup(t, on, good)
		key := uploadKey(t, h, rkAccount(h, alice), 1, func(rec map[string]any) {
			rec["place"] = map[string]any{"id": "mss-zz_test01", "layer": "milestones", "name": "Milepost, Testing", "pos": []float64{53, -1}}
		})
		setState(h, key, "accepted", h.Clock.Now())
		page := string(h.Do("GET", pageOf, "", nil).Raw)
		mine, name, theirs := strings.Index(page, "/photos/"+key), strings.Index(page, "<h1>"), strings.Index(page, `<figure class="geo more">`)
		if mine < 0 || mine > name || theirs < name {
			t.Errorf("the visitor's at %d, the name at %d, Geograph's at %d", mine, name, theirs)
		}
		for what, set := range map[string]func() *testutil.Harness{
			"down": func() *testutil.Harness {
				h, _ := setup(t, on, func(w http.ResponseWriter) { w.WriteHeader(500) })
				return h
			},
			"no key": func() *testutil.Harness { h, _ := setup(t, nil, good); return h },
		} {
			r := set().Do("GET", pageOf, "", nil)
			if page := string(r.Raw); r.Status != 200 || strings.Contains(page, `class="geo`) || !strings.Contains(page, `<a href="https://www.geograph.org.uk/photo/1" rel="noopener">See a photo of it on Geograph</a>`) || !strings.Contains(page, "By the lay-by.</p>") {
				t.Errorf("%s: %d", what, r.Status)
			}
		}
	})
}
