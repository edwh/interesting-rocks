package photo_test

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"runtime"
	"runtime/metrics"
	"sync"
	"syscall"
	"testing"
	"time"

	"interestingrocks/internal/photo"
	"interestingrocks/internal/testutil/fixtures"
)

func image_(t *testing.T, name string) []byte {
	t.Helper()
	return fixtures.Read(t, "photos/images/"+name)
}

func make_(t *testing.T, b []byte) (*photo.Copies, error) {
	t.Helper()
	return photo.Make(context.Background(), bytes.NewReader(b))
}

// segmentsOf lists the markers of a JPEG's segments up to its first scan (SOS included).
func segmentsOf(t *testing.T, b []byte) []byte {
	t.Helper()
	if len(b) < 2 || b[0] != 0xff || b[1] != 0xd8 {
		t.Fatalf("not a JPEG: % x", b[:min(4, len(b))])
	}
	var out []byte
	i := 2
	for i+4 <= len(b) {
		if b[i] != 0xff {
			t.Fatalf("no marker at %d", i)
		}
		m := b[i+1]
		out = append(out, m)
		if m == 0xda {
			return out
		}
		i += 2 + int(binary.BigEndian.Uint16(b[i+2:]))
	}
	t.Fatal("no scan")
	return nil
}

func TestSignature(t *testing.T) {
	t.Run("SV-PHOTO-04 JPEG by signature only: PNG, HEIC, GIF and a renamed text file are bad_image, whatever their name [REQ-22]", func(t *testing.T) {
		for _, name := range []string{"not-a-jpeg.png", "not-a-jpeg.gif", "not-a-jpeg.heic", "text-named.jpg"} {
			photo.ResetCounters()
			c, err := make_(t, image_(t, name))
			if !errors.Is(err, photo.ErrNotJPEG) || c != nil {
				t.Errorf("%s: %v, want ErrNotJPEG", name, err)
			}
			if photo.Decodes() != 0 {
				t.Errorf("%s: decoded", name)
			}
		}
		if _, err := make_(t, image_(t, "broken.jpg")); !errors.Is(err, photo.ErrBadImage) {
			t.Errorf("broken.jpg: %v, want ErrBadImage", err)
		}
		if _, err := make_(t, nil); !errors.Is(err, photo.ErrNotJPEG) {
			t.Errorf("empty file: %v, want ErrNotJPEG", err)
		}
		c, err := make_(t, image_(t, "plain.jpg"))
		if err != nil {
			t.Fatalf("plain.jpg: %v", err)
		}
		if c.W != 96 || c.H != 64 || c.TW != 96 || c.TH != 64 {
			t.Errorf("plain.jpg sizes %d x %d, thumb %d x %d", c.W, c.H, c.TW, c.TH)
		}
		for _, b := range [][]byte{c.Display, c.Thumb} {
			if _, err := jpeg.Decode(bytes.NewReader(b)); err != nil {
				t.Errorf("a copy does not decode: %v", err)
			}
		}
	})
}

func TestLimits(t *testing.T) {
	t.Run("SV-PHOTO-05 over 6000 px a side or 24 MP refused from the header before decoding; over 8 MB too large; a SHA-256 or length mismatch is 422 [REQ-22]", func(t *testing.T) {
		for _, name := range []string{"header-6001-wide.jpg", "header-25-mp.jpg"} {
			photo.ResetCounters()
			if _, err := make_(t, image_(t, name)); !errors.Is(err, photo.ErrPixels) {
				t.Errorf("%s: %v, want ErrPixels", name, err)
			}
			if photo.Decodes() != 0 {
				t.Errorf("%s: a decode started", name)
			}
		}

		dir := t.TempDir()
		over := bytes.Repeat([]byte{0xaa}, photo.MaxFileBytes+1)
		if s, err := photo.Spool(dir, bytes.NewReader(over)); !errors.Is(err, photo.ErrTooLarge) || s != nil {
			t.Errorf("8 MB + 1: %v, want ErrTooLarge", err)
		}
		if left, _ := os.ReadDir(dir); len(left) != 0 {
			t.Errorf("a refused upload left %d files", len(left))
		}

		exact := image_(t, "plain.jpg")
		exact = append(exact, bytes.Repeat([]byte{0}, photo.MaxFileBytes-len(exact))...)
		s, err := photo.Spool(dir, bytes.NewReader(exact))
		if err != nil {
			t.Fatalf("exactly 8 MB: %v", err)
		}
		if s.N != photo.MaxFileBytes {
			t.Errorf("spooled %d bytes", s.N)
		}
		rec := &photo.Record{SHA256: s.Sum, Bytes: s.N}
		if f := s.Matches(rec); f != nil {
			t.Errorf("matching record refused: %+v", f)
		}
		rec.SHA256[0] ^= 1
		if f := s.Matches(rec); f == nil || f.Status != 422 || f.Code != "invalid" || f.Field != "sha256" || f.Reason != "mismatch" {
			t.Errorf("sha256 mismatch: %+v", f)
		}
		rec.SHA256 = s.Sum
		rec.Bytes--
		if f := s.Matches(rec); f == nil || f.Status != 422 || f.Field != "bytes" || f.Reason != "mismatch" {
			t.Errorf("length mismatch: %+v", f)
		}
		s.Remove()
		if left, _ := os.ReadDir(dir); len(left) != 0 {
			t.Errorf("Remove left %d files", len(left))
		}

		for _, c := range []struct{ w, h, side, ww, wh int }{
			{6000, 4000, 2048, 2048, 1365}, {4000, 6000, 2048, 1365, 2048}, {2048, 1000, 2048, 2048, 1000},
			{100, 50, 480, 100, 50}, {6000, 1, 480, 480, 1}, {2048, 1365, 480, 480, 320},
		} {
			if w, h := photo.Fit(c.w, c.h, c.side); w != c.ww || h != c.wh {
				t.Errorf("fit %dx%d in %d: %dx%d, want %dx%d", c.w, c.h, c.side, w, h, c.ww, c.wh)
			}
		}
	})
}

func TestMetadata(t *testing.T) {
	t.Run("SV-PHOTO-06 copies hold no APPn or COM segment; GPS EXIF, XMP, IPTC and a comment are gone; Orientation 6 is turned [REQ-22, REQ-14]", func(t *testing.T) {
		in := image_(t, "gps.jpg")
		if !bytes.Contains(segmentsOf(t, in), []byte{0xe1}) {
			t.Fatal("the fixture has no APP1")
		}
		if o := photo.Orientation(bytes.NewReader(in)); o != 1 {
			t.Errorf("gps.jpg orientation %d", o)
		}
		c, err := make_(t, in)
		if err != nil {
			t.Fatal(err)
		}
		for i, b := range [][]byte{c.Display, c.Thumb} {
			for _, m := range segmentsOf(t, b) {
				if (m >= 0xe0 && m <= 0xef) || m == 0xfe {
					t.Errorf("copy %d holds segment FF %X", i, m)
				}
			}
			for _, s := range []string{"Exif", "xmpmeta", "8BIM", "Photoshop", "fixture", "GPS"} {
				if bytes.Contains(b, []byte(s)) {
					t.Errorf("copy %d holds %q", i, s)
				}
			}
		}

		in = image_(t, "orientation-6.jpg")
		if o := photo.Orientation(bytes.NewReader(in)); o != 6 {
			t.Fatalf("orientation-6.jpg read as %d", o)
		}
		c, err = make_(t, in)
		if err != nil {
			t.Fatal(err)
		}
		if c.W != 32 || c.H != 64 {
			t.Fatalf("turned copy is %d x %d, want 32 x 64", c.W, c.H)
		}
		m, err := jpeg.Decode(bytes.NewReader(c.Display))
		if err != nil {
			t.Fatal(err)
		}
		red := func(x, y int) bool {
			r, g, b, _ := m.At(x, y).RGBA()
			return r>>8 > 180 && g>>8 < 80 && b>>8 < 80
		}
		if !red(28, 4) || red(4, 4) || red(28, 60) || red(4, 60) {
			t.Errorf("the red square is not at the top-right: %v %v %v %v", red(28, 4), red(4, 4), red(28, 60), red(4, 60))
		}
		for _, b := range [][]byte{c.Display, c.Thumb} {
			if o := photo.Orientation(bytes.NewReader(b)); o != 1 {
				t.Errorf("a copy still says orientation %d", o)
			}
		}

		// The parser never fails on a cut-off or damaged header: any prefix reads as some orientation 1 to 8.
		for n := 0; n < len(in); n += 7 {
			if o := photo.Orientation(bytes.NewReader(in[:n])); o < 1 || o > 8 {
				t.Errorf("prefix %d: %d", n, o)
			}
		}
		for i := 2; i < 120 && i < len(in); i++ {
			bad := append([]byte{}, in...)
			bad[i] ^= 0xff
			if o := photo.Orientation(bytes.NewReader(bad)); o < 1 || o > 8 {
				t.Errorf("byte %d flipped: %d", i, o)
			}
		}
	})

	t.Run("SV-PHOTO-06 each of the eight orientations puts the stored pixels where they are seen [REQ-22]", func(t *testing.T) {
		// A 3 by 2 picture whose pixel (x, y) has red 10x+y+1.
		src := image.NewRGBA(image.Rect(0, 0, 3, 2))
		for y := 0; y < 2; y++ {
			for x := 0; x < 3; x++ {
				src.SetRGBA(x, y, color.RGBA{uint8(10*x + y + 1), 0, 0, 255})
			}
		}
		at := func(x, y int) uint8 { return uint8(10*x + y + 1) }
		W, H := 3, 2
		for o := 1; o <= 8; o++ {
			out := photo.Orient(src, o)
			ow, oh := out.Rect.Dx(), out.Rect.Dy()
			if (o >= 5 && (ow != H || oh != W)) || (o < 5 && (ow != W || oh != H)) {
				t.Fatalf("orientation %d: %d x %d", o, ow, oh)
			}
			for y := 0; y < oh; y++ {
				for x := 0; x < ow; x++ {
					var want uint8
					switch o {
					case 1:
						want = at(x, y)
					case 2:
						want = at(W-1-x, y)
					case 3:
						want = at(W-1-x, H-1-y)
					case 4:
						want = at(x, H-1-y)
					case 5:
						want = at(y, x)
					case 6:
						want = at(y, H-1-x)
					case 7:
						want = at(W-1-y, H-1-x)
					case 8:
						want = at(W-1-y, x)
					}
					if got := out.RGBAAt(x, y).R; got != want {
						t.Errorf("orientation %d at (%d,%d): %d, want %d", o, x, y, got, want)
					}
				}
			}
		}
	})

	t.Run("SV-PHOTO-06 down-scaling averages the area each new pixel covers [REQ-22]", func(t *testing.T) {
		src := image.NewRGBA(image.Rect(0, 0, 3, 1))
		for x, v := range []uint8{0, 90, 180} {
			src.SetRGBA(x, 0, color.RGBA{v, v, v, 255})
		}
		out := photo.Scale(src, 2, 1)
		if a, b := out.RGBAAt(0, 0).R, out.RGBAAt(1, 0).R; a != 30 || b != 150 {
			t.Errorf("3 to 2: %d %d, want 30 150", a, b)
		}
		check := image.NewGray(image.Rect(0, 0, 4, 4))
		for y := 0; y < 4; y++ {
			for x := 0; x < 4; x++ {
				if (x+y)%2 == 0 {
					check.SetGray(x, y, color.Gray{255})
				}
			}
		}
		out = photo.Scale(check, 2, 2)
		for y := 0; y < 2; y++ {
			for x := 0; x < 2; x++ {
				if v := out.RGBAAt(x, y); v.R != 128 || v.G != 128 || v.B != 128 || v.A != 255 {
					t.Errorf("checks at (%d,%d): %v, want grey 128", x, y, v)
				}
			}
		}
		same := photo.Scale(src, 3, 1)
		for x, v := range []uint8{0, 90, 180} {
			if same.RGBAAt(x, 0).R != v {
				t.Errorf("unscaled pixel %d changed", x)
			}
		}
	})
}

// largest is a 6000 by 4000 JPEG (24 million pixels, the most allowed) with texture, under 8 MB.
func largest(t *testing.T) []byte {
	t.Helper()
	const w, h = 6000, 4000
	m := image.NewYCbCr(image.Rect(0, 0, w, h), image.YCbCrSubsampleRatio420)
	seed := uint32(2463534242)
	for y := 0; y < h; y++ {
		row := m.Y[y*m.YStride:]
		for x := 0; x < w; x++ {
			seed ^= seed << 13
			seed ^= seed >> 17
			seed ^= seed << 5
			row[x] = uint8((x*7+y*3)/97%160 + 40 + int(seed%13))
		}
	}
	for i := range m.Cb {
		m.Cb[i] = uint8(100 + i%37)
		m.Cr[i] = uint8(140 - i%29)
	}
	var b bytes.Buffer
	if err := jpeg.Encode(&b, m, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatal(err)
	}
	if b.Len() > photo.MaxFileBytes {
		t.Fatalf("the largest picture is %d bytes, over 8 MB", b.Len())
	}
	return b.Bytes()
}

func heapBytes() uint64 {
	s := []metrics.Sample{{Name: "/memory/classes/heap/objects:bytes"}}
	metrics.Read(s)
	return s[0].Value.Uint64()
}

func TestMemory(t *testing.T) {
	t.Run("SV-PHOTO-21 two largest-allowed uploads at once decode one at a time, under the unit's memory limit (peak printed) [REQ-22]", func(t *testing.T) {
		big := largest(t)
		dir := t.TempDir()
		path := filepath.Join(dir, "big.jpg")
		if err := os.WriteFile(path, big, 0o600); err != nil {
			t.Fatal(err)
		}
		big = nil
		runtime.GC()
		base := heapBytes()
		var peak uint64
		done := make(chan struct{})
		sampled := make(chan struct{})
		go func() {
			defer close(sampled)
			tick := time.NewTicker(2 * time.Millisecond)
			defer tick.Stop()
			for {
				if h := heapBytes(); h > peak {
					peak = h
				}
				select {
				case <-done:
					return
				case <-tick.C:
				}
			}
		}()

		photo.ResetCounters()
		start := time.Now()
		var wg sync.WaitGroup
		results := make([]*photo.Copies, 2)
		errs := make([]error, 2)
		for i := range 2 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				f, err := os.Open(path)
				if err != nil {
					errs[i] = err
					return
				}
				defer f.Close()
				results[i], errs[i] = photo.Make(context.Background(), f)
			}()
		}
		wg.Wait()
		took := time.Since(start)
		close(done)
		<-sampled

		for i := range 2 {
			if errs[i] != nil {
				t.Fatalf("upload %d: %v", i, errs[i])
			}
			c := results[i]
			if c.W != 2048 || c.H != 1365 || c.TW != 480 || c.TH != 320 {
				t.Errorf("upload %d: %d x %d, thumb %d x %d", i, c.W, c.H, c.TW, c.TH)
			}
		}
		if photo.Decodes() != 2 || photo.MostAtOnce() != 1 {
			t.Errorf("decodes %d, most at once %d: want 2 and 1", photo.Decodes(), photo.MostAtOnce())
		}
		var ru syscall.Rusage
		_ = syscall.Getrusage(syscall.RUSAGE_SELF, &ru)
		const mib = 1 << 20
		used := int64(peak) - int64(base)
		t.Logf("SV-PHOTO-21 peak: Go heap %d MiB above the %d MiB before (limit 200 MiB; the unit has GOMEMLIMIT 256 MiB, MemoryMax 400 MB); "+
			"display %d KB and thumb %d KB; two uploads took %s; whole test process max RSS %d MiB",
			used/mib, base/mib, len(results[0].Display)>>10, len(results[0].Thumb)>>10, took.Round(time.Millisecond), ru.Maxrss>>10)
		if used > 200*mib {
			t.Errorf("peak heap %d MiB above the start, over 200 MiB", used/mib)
		}
	})

	t.Run("SV-PHOTO-21 a waiting upload gives up its turn when its request ends [REQ-22]", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		photo.HoldDecodeSlot(func() {
			if _, err := photo.Make(ctx, bytes.NewReader(image_(t, "plain.jpg"))); !errors.Is(err, context.Canceled) {
				t.Errorf("waiting with an ended context: %v", err)
			}
		})
	})
}
