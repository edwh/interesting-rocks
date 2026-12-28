package placepages

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"interestingrocks/internal/clock"
	"interestingrocks/internal/testutil/fixtures"
)

var start = time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)

// The places of these tests, all made up. Stoneyford stands at 54.0, -2.5.
var testPlaces = []fixtures.PlaceRow{
	{ID: "stone-1", Layer: "milestones", Name: "Milestone, A99", Kind: "Milestone", Where: "Stoneyford, Lancashire", Lat5: 5400000, Lon5: -250000,
		Detail: map[string]any{"about": "On the north side of the road, by the gate.", "note": "Painted in 2020.", "src": "nhle 123; osm node 45; osm node 46", "grid": "SD 6724 5612"}},
	{ID: "stone-2", Layer: "milestones", Name: "Milestone at NGR SD 672 561", Kind: "Milestone", Lat5: 5400900, Lon5: -250000},
	{ID: "stone-far", Layer: "milestones", Name: "Guide stone", Lat5: 5405000, Lon5: -250000},
	{ID: "street-1", Layer: "artwork", Name: "The Bather", Where: "Station Road, Leeds", Lat5: 5400910, Lon5: -250000},
	{ID: "mss-zz_test01", Layer: "milestones", Name: "Milepost, Testing", Kind: "Milepost", Where: "Testing, Testshire", Lat5: 5300000, Lon5: -100000,
		Detail: map[string]any{"url": "https://www.geograph.org.uk/photo/1", "about": "By the lay-by."}},
	{ID: "hall", Layer: "listed", Tier: 2, Name: "Hall", Grade: "I", Where: "Edinburgh, Edinburgh", Lat5: 5595000, Lon5: -318000},
	{ID: "unst", Layer: "prehistoric", Name: "Northern stone", Kind: "Standing stone", Where: "Shetland Islands", Lat5: 6085000, Lon5: -85000,
		Detail: map[string]any{"group_name": "Standing stone", "about": "Standing stone at Shetland Islands."}},
}

func testPages(t testing.TB, rows []fixtures.PlaceRow) (*Pages, string, *clock.Fake) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "places.db")
	fixtures.PlacesDB(t, path, rows, map[string]string{"old-1": "stone-1", "old-gone": "nowhere"})
	clk := clock.NewFake(start)
	p := New(Options{DB: path, PublicURL: "https://rocks.example.org", AppID: "io.github.edwh.interestingrocks", Now: clk.Now})
	t.Cleanup(func() { p.Close() })
	return p, path, clk
}

func find(t testing.TB, p *Pages, id string) Place {
	t.Helper()
	pl, err := p.Find(context.Background(), id)
	if err != nil {
		t.Fatalf("%s: %v", id, err)
	}
	return pl
}

func TestWords(t *testing.T) {
	p, _, _ := testPages(t, testPlaces)
	t.Run("SV-PLPAGE-01 the title is the name, with where the place is when the name does not say, or near which town when no record of its own does [REQ-03]", func(t *testing.T) {
		for id, want := range map[string]string{
			"stone-1":   "Milestone, A99, Stoneyford, Lancashire",
			"stone-2":   "Milestone at NGR SD 672 561, near Stoneyford, Lancashire", // not the nearer "Station Road, Leeds"
			"stone-far": "Guide stone",                                              // 4 km from the nearest
			"hall":      "Hall, Edinburgh",
			"unst":      "Northern stone, Shetland Islands",
		} {
			if got := find(t, p, id).Title(); got != want {
				t.Errorf("%s: %q, want %q", id, got, want)
			}
		}
		if got := (Place{Name: "Gunnerside bridge", Where: "Gunnerside, North Yorkshire"}).Title(); got != "Gunnerside bridge" {
			t.Errorf("a name that says where: %q", got)
		}
	})
	t.Run("SV-PLPAGE-02 the description says what and where the place is, begins its about text, never says a thing twice and stays within 200 characters [REQ-03]", func(t *testing.T) {
		if got, want := find(t, p, "stone-1").Description(), "Milestone, Stoneyford, Lancashire. On the north side of the road, by the gate. One of 245,148 places on interesting-rocks.org, a free map and app."; got != want {
			t.Errorf("%q, want %q", got, want)
		}
		if got := find(t, p, "unst").Description(); strings.Count(got, "Standing stone") != 1 {
			t.Errorf("said twice: %q", got)
		}
		if got := find(t, p, "stone-far").Description(); !strings.HasPrefix(got, "Milestones and guide posts. One of 245,148 places") {
			t.Errorf("no kind and nowhere: %q", got)
		}
		long := Place{Name: "x", Kind: "Folly", About: strings.Repeat("a tower on a hill ", 40), Total: 5}
		if got := long.Description(); len([]rune(got)) > 200 || !strings.HasSuffix(got, "hill…") && !strings.HasSuffix(got, "tower…") && !strings.HasSuffix(got, "a…") && !strings.HasSuffix(got, "on…") {
			t.Errorf("%d characters: %q", len([]rune(got)), got)
		}
	})
	t.Run("SV-PLPAGE-03 the facts and sources are the web map's: its rows, words and links, a type the name begins with left out, a repeat counted [REQ-03][REQ-13]", func(t *testing.T) {
		var got []string
		for _, f := range find(t, p, "stone-1").facts() {
			v := f.Value
			for _, l := range f.Links {
				v += "[" + l.Text + " " + l.Href + "]"
			}
			got = append(got, f.Label+": "+v)
		}
		want := []string{"Access: Free public access", "Grid ref: SD 6724 5612", "Lat, long: 54, -2.5",
			"Source: [OpenStreetMap (2) https://www.openstreetmap.org/node/45][Historic England list entry 123 https://historicengland.org.uk/listing/the-list/list-entry/123]"}
		if strings.Join(got, "|") != strings.Join(want, "|") {
			t.Errorf("got\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
		}
		if f := find(t, p, "hall").facts(); f[0].Value != "Listed building, Grade I" {
			t.Errorf("a kind from the layer's grades: %v", f[0])
		}
		for id, want := range map[string]string{"mss-ch_chwa03": "CH_CHWA03", "mss-fp-ag_nn0521v": "AG_NN0521V", "mss-cn-bol-08q": "BOL-08¼", "mss-cn-bol-1e": "BOL-1E"} {
			if got := societyRecord(id); got != want {
				t.Errorf("record of %s: %q, want %q", id, got, want)
			}
		}
	})
}

func TestSource(t *testing.T) {
	t.Run("SV-PLPAGE-04 an id that moved names the new one; an unknown or malformed one, or one whose new place has gone, is not found [REQ-03]", func(t *testing.T) {
		p, _, _ := testPages(t, testPlaces)
		var m *Moved
		if _, err := p.Find(context.Background(), "old-1"); !errors.As(err, &m) || m.To != "stone-1" {
			t.Errorf("moved: %v", err)
		}
		for _, id := range []string{"old-gone", "nobody", "", "Stone-1", "../stone-1", "stone-1'", strings.Repeat("a", 81)} {
			if _, err := p.Find(context.Background(), id); !errors.Is(err, ErrNotFound) {
				t.Errorf("%q: %v", id, err)
			}
		}
	})
	t.Run("SV-PLPAGE-05 a new file moved over the old one is read within ten seconds; a file that goes away, or is no places database, leaves the last good one in use; with none there is no answer [REQ-03][REQ-05]", func(t *testing.T) {
		p, path, clk := testPages(t, testPlaces)
		if find(t, p, "stone-far").Name != "Guide stone" {
			t.Fatal("first read")
		}
		changed := append([]fixtures.PlaceRow(nil), testPlaces...)
		changed[2].Name = "Guide stone, repaired"
		fixtures.PlacesDB(t, path, changed, nil)
		later := time.Now().Add(time.Hour) // another time than the first file's, whatever the file system's clock
		os.Chtimes(path, later, later)
		clk.Advance(11 * time.Second)
		if got := find(t, p, "stone-far").Name; got != "Guide stone, repaired" {
			t.Errorf("after the change: %q", got)
		}
		os.WriteFile(path+".bad", []byte("not a database"), 0o600)
		os.Rename(path+".bad", path)
		clk.Advance(11 * time.Second)
		if got := find(t, p, "stone-far").Name; got != "Guide stone, repaired" {
			t.Errorf("after a bad file: %q", got)
		}
		os.Remove(path)
		clk.Advance(11 * time.Second)
		if got := find(t, p, "stone-far").Name; got != "Guide stone, repaired" {
			t.Errorf("after the file went: %q", got)
		}
		none := New(Options{DB: filepath.Join(t.TempDir(), "none.db"), Now: clk.Now})
		if _, err := none.Find(context.Background(), "stone-1"); !errors.Is(err, ErrUnavailable) {
			t.Errorf("no file: %v", err)
		}
		if _, err := os.Stat(none.src.path); !os.IsNotExist(err) {
			t.Error("a missing database was made")
		}
	})
}

func decoded(t testing.TB, b []byte, ctype string) image.Image {
	t.Helper()
	var img image.Image
	var err error
	if ctype == "image/jpeg" {
		img, err = jpeg.Decode(bytes.NewReader(b))
	} else {
		img, err = png.Decode(bytes.NewReader(b))
	}
	if err != nil {
		t.Fatal(err)
	}
	if img.Bounds() != image.Rect(0, 0, PictureW, PictureH) {
		t.Fatalf("size %v", img.Bounds())
	}
	return img
}

func near(a, b color.Color, by int) bool {
	r1, g1, b1, _ := a.RGBA()
	r2, g2, b2, _ := b.RGBA()
	d := func(x, y uint32) bool { v := int(x>>8) - int(y>>8); return v <= by && v >= -by }
	return d(r1, r2) && d(g1, g2) && d(b1, b2)
}

func TestPicture(t *testing.T) {
	ctx := context.Background()
	draw := func(t testing.TB, p *Pages, pl Place, ph *Photo) (image.Image, string) {
		t.Helper()
		b, ctype, err := p.Picture(ctx, pl, ph)
		if err != nil {
			t.Fatal(err)
		}
		return decoded(t, b, ctype), ctype
	}
	t.Run("SV-PLPAGE-06 the card is a PNG of 1200 by 630 with the layer's colour at the place's spot on the outline, on the picture in Shetland too [REQ-03]", func(t *testing.T) {
		p, _, _ := testPages(t, testPlaces)
		for _, id := range []string{"stone-1", "unst", "hall"} {
			pl := find(t, p, id)
			img, ctype := draw(t, p, pl, nil)
			if ctype != "image/png" {
				t.Errorf("%s: %s", id, ctype)
			}
			o := loadOutline("outline.json")
			x, y := o.fit(776+18, 58, PictureW-776-36, PictureH-58-34).at(project(pl.Lat5, pl.Lon5))
			if x < 790 || x > 1190 || y < 20 || y > 610 {
				t.Errorf("%s: the pin is at %v,%v", id, x, y)
			}
			if !near(img.At(int(x), int(y)), rgb(pl.Layer.Color), 3) {
				t.Errorf("%s: the pin's middle is %v", id, img.At(int(x), int(y)))
			}
		}
	})
	t.Run("SV-PLPAGE-07 a very long name, one long word, an emoji and letters the fonts do not have stay inside the picture's left part and draw something [REQ-03]", func(t *testing.T) {
		p, _, _ := testPages(t, testPlaces)
		base := find(t, p, "stone-1")
		for _, name := range []string{strings.Repeat("Remains of the former gate lodge and ", 9), strings.Repeat("Llanfairpwllgwyngyll", 14), "🦋", "流水潺湲", "Tŷ Ŵyn 🦋 café, £5", "\u202e\u0000Backwards"} {
			pl := base
			pl.Name = clean(name)
			img, _ := draw(t, p, pl, nil)
			ink, over := 0, 0
			for y := 130; y < 560; y++ {
				for x := 0; x < 776; x++ {
					if !near(img.At(x, y), cBG, 40) {
						ink++
						if x > 750 {
							over++
						}
					}
				}
			}
			if ink < 500 || over > 0 {
				t.Errorf("%.30q: %d marks, %d past the edge", name, ink, over)
			}
		}
	})
	t.Run("SV-PLPAGE-08 with a photo the picture is the photo, a JPEG that fills it, darkened where the words stand, with the whole credit and licence however long; without its file, the card [REQ-22][REQ-13]", func(t *testing.T) {
		p, _, _ := testPages(t, testPlaces)
		pl := find(t, p, "stone-1")
		white := image.NewRGBA(image.Rect(0, 0, 900, 1200)) // the hardest photo to read white words on
		for i := range white.Pix {
			white.Pix[i] = 250
		}
		var file bytes.Buffer
		jpeg.Encode(&file, white, nil)
		ph := &Photo{Key: "k1", Credit: "Jo Bloggs", Licence: "CC-BY-SA-4.0", W: 900, H: 1200, Open: func() (io.ReadSeekCloser, error) { return nopCloser{bytes.NewReader(file.Bytes())}, nil }}
		if got := ph.creditLine(); got != "Photo: Jo Bloggs, CC BY-SA 4.0" {
			t.Errorf("credit %q", got)
		}
		img, ctype := draw(t, p, pl, ph)
		if ctype != "image/jpeg" || !near(img.At(600, 40), color.RGBA{250, 250, 250, 255}, 6) {
			t.Fatalf("%s, top %v", ctype, img.At(600, 40))
		}
		// White words: the ground beside them must be dark enough for a contrast of 4.5 to 1 (#767676 or darker).
		for _, y := range []int{560, 588, 615} {
			if r, _, _, _ := img.At(600, y).RGBA(); r>>8 > 0x76 {
				t.Errorf("the ground at row %d is %d", y, r>>8)
			}
		}
		marks := func(img image.Image, x0, x1, y0, y1 int) (n int) {
			for y := y0; y < y1; y++ {
				for x := x0; x < x1; x++ {
					if near(img.At(x, y), cWhite, 30) {
						n++
					}
				}
			}
			return n
		}
		if marks(img, 760, 1150, 570, 605) < 300 {
			t.Error("no credit at the right of the foot")
		}
		long := *ph
		long.Key, long.Credit = "k2", "Bartholomew Featherstonehaugh-Cholmondeley the Younger of That Ilk"
		img, _ = draw(t, p, pl, &long)
		if marks(img, 1145, 1200, 420, 630) > 0 {
			t.Error("the long credit runs over the edge")
		}
		z := p.painter.sansAt(23)
		if got := strings.Join(z.wrap(p.painter.sans.drawable(long.creditLine()), PictureW-112), " "); got != long.creditLine() {
			t.Errorf("the credit is not whole: %q", got)
		}
		noise := image.NewRGBA(image.Rect(0, 0, 1200, 900)) // every leaf of a hedge: the hardest photo to make small
		for i, v := 0, uint32(1); i < len(noise.Pix); i++ {
			v = v*1664525 + 1013904223
			noise.Pix[i] = uint8(v >> 24)
		}
		var leaves bytes.Buffer
		jpeg.Encode(&leaves, noise, &jpeg.Options{Quality: 90})
		hedge := *ph
		hedge.Key, hedge.Open = "k4", func() (io.ReadSeekCloser, error) { return nopCloser{bytes.NewReader(leaves.Bytes())}, nil }
		if b, _, err := p.Picture(ctx, pl, &hedge); err != nil || len(b) > 420_000 {
			t.Errorf("a photo full of detail: %d bytes, %v", len(b), err)
		}
		gone := *ph
		gone.Key, gone.Open = "k3", func() (io.ReadSeekCloser, error) { return nil, os.ErrNotExist }
		if _, ctype := draw(t, p, pl, &gone); ctype != "image/png" {
			t.Errorf("a photo with no file: %s", ctype)
		}
		if _, ok := p.made.get(p.Version(pl, &gone)); ok {
			t.Error("the card was kept as the photo's picture")
		}
	})
	t.Run("SV-PLPAGE-09 a picture's version changes with what it shows and with its photo, and with nothing else [REQ-03][REQ-22]", func(t *testing.T) {
		p, _, _ := testPages(t, testPlaces)
		pl := find(t, p, "stone-1")
		seen := map[string]string{}
		note := func(what, v string) {
			if other, ok := seen[v]; ok {
				t.Errorf("%s has the version of %s", what, other)
			}
			seen[v] = what
		}
		note("the card", p.Version(pl, nil))
		for what, f := range map[string]func(*Place){"another name": func(p *Place) { p.Name += "x" }, "another spot": func(p *Place) { p.Lat5++ }, "another place text": func(p *Place) { p.Where += "x" },
			"another colour": func(p *Place) { p.Layer.Color = "#000000" }} {
			q := pl
			f(&q)
			note(what, p.Version(q, nil))
		}
		note("a photo", p.Version(pl, &Photo{Key: "a", Credit: "Jo"}))
		note("another photo", p.Version(pl, &Photo{Key: "b", Credit: "Jo"}))
		note("another credit", p.Version(pl, &Photo{Key: "a", Credit: "Jay"}))
		same := pl
		same.Note, same.Src = "x", "y"
		if p.Version(same, nil) != p.Version(pl, nil) {
			t.Error("a note changed the picture's version")
		}
	})
	t.Run("SV-PLPAGE-10 one picture is drawn at a time and once for all who ask, more than six waiting are turned away, and the pictures kept stay under their limit [REQ-03]", func(t *testing.T) {
		p, _, _ := testPages(t, testPlaces)
		pl := find(t, p, "stone-1")
		p.slot <- struct{}{} // something is drawing
		var wg sync.WaitGroup
		errs := make(chan error, 20)
		for range maxWaiting {
			wg.Add(1)
			go func() { defer wg.Done(); _, _, err := p.Picture(ctx, pl, nil); errs <- err }()
		}
		for p.waiting.Load() < maxWaiting {
			runtime.Gosched()
		}
		if _, _, err := p.Picture(ctx, pl, nil); !errors.Is(err, ErrBusy) {
			t.Errorf("one more: %v", err)
		}
		stop, cancel := context.WithCancel(ctx)
		cancel()
		<-p.slot
		wg.Wait()
		close(errs)
		for err := range errs {
			if err != nil {
				t.Error(err)
			}
		}
		if p.waiting.Load() != 0 || p.made.order.Len() != 1 {
			t.Errorf("%d waiting, %d kept", p.waiting.Load(), p.made.order.Len())
		}
		p.slot <- struct{}{}
		other := pl
		other.Name = "Another"
		if _, _, err := p.Picture(stop, other, nil); !errors.Is(err, context.Canceled) {
			t.Errorf("a request that ended: %v", err)
		}
		<-p.slot
		c := pictures{most: 100}
		for i := range 9 {
			c.put(fmt.Sprint(i), made{body: make([]byte, 30)})
			c.get("0")
		}
		if _, ok := c.get("0"); !ok || c.size > 100 || len(c.at) != 3 || c.order.Len() != 3 {
			t.Errorf("kept %d bytes in %d", c.size, len(c.at))
		}
	})
}

type nopCloser struct{ *bytes.Reader }

func (nopCloser) Close() error { return nil }

func TestLook(t *testing.T) {
	read := func(t *testing.T, rel ...string) string {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(append([]string{fixtures.Root(t), "..", ".."}, rel...)...))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	t.Run("SV-PLPAGE-11 the page's colours are the app's, and its store addresses the website's [REQ-03]", func(t *testing.T) {
		p, _, _ := testPages(t, testPlaces)
		page, err := p.Render(find(t, p, "stone-1"), nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		var tokens struct{ Themes map[string]map[string]string }
		if err := json.Unmarshal([]byte(read(t, "mobile", "app", "assets", "tokens.json")), &tokens); err != nil {
			t.Fatal(err)
		}
		roots := regexp.MustCompile(`:root\{color-scheme:(light|dark);([^}]*)`).FindAllStringSubmatch(string(page), -1)
		if len(roots) != 2 {
			t.Fatalf("%d themes", len(roots))
		}
		for _, m := range roots {
			n := 0
			for _, v := range regexp.MustCompile(`--([a-z-]+):(#[0-9a-f]{6})`).FindAllStringSubmatch(m[2], -1) {
				n++
				if want := tokens.Themes[m[1]][v[1]]; want != v[2] {
					t.Errorf("%s --%s is %s, the app's is %s", m[1], v[1], v[2], want)
				}
			}
			if n < 8 {
				t.Errorf("%s: %d colours", m[1], n)
			}
		}
		for file, link := range map[string]string{"ios-store-url.txt": AppStoreURL, "android-store-url.txt": p.playURL} {
			if want := strings.TrimSpace(read(t, "scripts", "site", file)); link != want || !bytes.Contains(page, []byte(`href="`+want+`"`)) {
				t.Errorf("%s: %s, the website's is %s", file, link, want)
			}
		}
	})
	t.Run("SV-PLPAGE-12 every icon a layer may name is there, and every letter of the usual names [REQ-03]", func(t *testing.T) {
		p := newPainter()
		var glyphs, layers map[string]string
		json.Unmarshal([]byte(read(t, "core", "src", "icons", "website-svg.json")), &glyphs)
		json.Unmarshal([]byte(read(t, "core", "src", "icons", "layer-glyphs.json")), &layers)
		for name := range glyphs {
			if _, ok := p.iconAt[name]; !ok {
				t.Errorf("no icon %s: run scripts/site/place-picture/icons.mjs", name)
			}
		}
		if fmt.Sprint(layers) != fmt.Sprint(p.iconOf) || len(glyphs) == 0 {
			t.Errorf("the layers' own icons are %v, not %v", p.iconOf, layers)
		}
		for _, f := range []typeface{p.serif, p.sans, p.medium} {
			if s := "ABCXYZ abcxyz 0123456789 ,.:;()'’“”…–—&£©ÀÉÒàèéìòùôŵŷŴŶ½¼¾·"; f.drawable(s) != s {
				t.Errorf("missing letters: %q", f.drawable(s))
			}
		}
	})
}

func BenchmarkCard(b *testing.B) {
	p, _, _ := testPages(b, testPlaces)
	pl := find(b, p, "stone-1")
	p.painter = newPainter()
	b.ReportAllocs()
	for b.Loop() {
		p.painter.card(pl, p.host)
		if _, err := p.painter.png(); err != nil {
			b.Fatal(err)
		}
	}
}
