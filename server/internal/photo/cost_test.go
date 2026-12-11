package photo_test

import (
	"bytes"
	"errors"
	"fmt"
	"image/jpeg"
	"runtime"
	"runtime/debug"
	"syscall"
	"testing"
	"time"

	"interestingrocks/internal/photo"
)

// The decode's cost, bounded before any pixel or coefficient is decoded (review 4 of 10 December 2026, findings S1
// and S2): what Go's image/jpeg allocates depends on the frame header (a progressive file keeps every coefficient,
// 4 bytes a sample, beside the picture), and the work it does on the number of scans. The files are made by
// synthJPEG (synth_test.go) except the small real ones made once with Python's PIL 11.3 (libjpeg-turbo) and kept in
// core/fixtures/photos/images:
//
//	from PIL import Image
//	im = Image.new('RGB', (64, 48)); im.putdata([(x*4, y*5, 128) for y in range(48) for x in range(64)])
//	im.save('pil-progressive.jpg', 'JPEG', progressive=True, quality=90)                  # 10 scans, 4:2:0
//	im.convert('L').save('pil-progressive-grey.jpg', 'JPEG', progressive=True, quality=90)  # 6 scans
//	im.convert('CMYK').save('pil-progressive-cmyk.jpg', 'JPEG', progressive=True, quality=90)  # Adobe APP14
//	im.convert('CMYK').save('pil-cmyk.jpg', 'JPEG', quality=90)

const mib = 1 << 20

var (
	full3 = []byte{0x11, 0x11, 0x11}       // three components at full resolution (4:4:4)
	full4 = []byte{0x11, 0x11, 0x11, 0x11} // four (CMYK or YCCK)
	grey  = []byte{0x11}
)

// unitLike runs f as the unit runs the server: one processor and a Go memory limit of 256 MiB (GOMAXPROCS=1,
// GOMEMLIMIT=256MiB in deploy/interesting-rocks.service).
func unitLike(f func()) {
	procs := runtime.GOMAXPROCS(1)
	limit := debug.SetMemoryLimit(256 * mib)
	defer func() {
		runtime.GOMAXPROCS(procs)
		debug.SetMemoryLimit(limit)
	}()
	f()
}

// peakHeap is the most Go heap in use above the start while f runs, sampled every millisecond.
func peakHeap(f func()) (peak int64) {
	runtime.GC()
	base := int64(heapBytes())
	done, sampled := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(sampled)
		tick := time.NewTicker(time.Millisecond)
		defer tick.Stop()
		for {
			if h := int64(heapBytes()) - base; h > peak {
				peak = h
			}
			select {
			case <-done:
				return
			case <-tick.C:
			}
		}
	}()
	f()
	close(done)
	<-sampled
	return peak
}

func TestDecodeCost(t *testing.T) {
	t.Run("SV-PHOTO-26 a progressive file over 4,194,304 pixels, and a four-component one over it, are bad_image from the frame header before any decode; those within it and every real progressive, grey and CMYK file are stored [REQ-22]", func(t *testing.T) {
		for _, c := range []struct {
			name string
			s    synthSpec
		}{
			{"progressive 6000 x 4000, three full components (the reviewer's 282 KB file needed 372 MB)", progressiveSpec(6000, 4000, full3, 1, 10)},
			{"progressive 6000 x 4000 CMYK (583 MB)", progressiveSpec(6000, 4000, full4, 0, 10)},
			{"progressive 6000 x 4000 grey", progressiveSpec(6000, 4000, grey, -1, 6)},
			{"progressive 2049 x 2048, one row of pixels over", progressiveSpec(2049, 2048, full3, 1, 10)},
			{"progressive 4096 x 1025", progressiveSpec(4096, 1025, []byte{0x22, 0x11, 0x11}, -1, 10)},
			{"baseline 6000 x 4000 CMYK", baselineSpec(6000, 4000, full4, 0)},
			{"baseline 2049 x 2048 YCCK", baselineSpec(2049, 2048, []byte{0x22, 0x11, 0x11, 0x22}, 2)},
		} {
			photo.ResetCounters()
			b := synthJPEG(t, c.s)
			if _, err := jpeg.DecodeConfig(bytes.NewReader(b)); err != nil {
				t.Fatalf("%s: the file's header does not read: %v", c.name, err)
			}
			cp, err := make_(t, b)
			if !errors.Is(err, photo.ErrBadImage) || cp != nil {
				t.Errorf("%s: %v, want bad_image", c.name, err)
			}
			if photo.Decodes() != 0 {
				t.Errorf("%s: a decode ran", c.name)
			}
		}
		for _, c := range []struct {
			name string
			b    []byte
			w, h int
		}{
			{"progressive 2048 x 2048, three full components", synthJPEG(t, progressiveSpec(2048, 2048, full3, 0, 10)), 2048, 2048},
			{"progressive 2048 x 2048 CMYK", synthJPEG(t, progressiveSpec(2048, 2048, full4, 0, 18)), 2048, 2048},
			{"progressive 4096 x 1024, 4:2:0", synthJPEG(t, progressiveSpec(4096, 1024, []byte{0x22, 0x11, 0x11}, -1, 10)), 2048, 512},
			{"baseline 6000 x 4000, three full components as RGB", synthJPEG(t, baselineSpec(6000, 4000, full3, 0)), 2048, 1365},
			{"baseline 2048 x 2048 CMYK", synthJPEG(t, baselineSpec(2048, 2048, full4, 0)), 2048, 2048},
			{"PIL progressive 4:2:0", image_(t, "pil-progressive.jpg"), 64, 48},
			{"PIL progressive grey", image_(t, "pil-progressive-grey.jpg"), 64, 48},
			{"PIL progressive CMYK", image_(t, "pil-progressive-cmyk.jpg"), 64, 48},
			{"PIL baseline CMYK", image_(t, "pil-cmyk.jpg"), 64, 48},
		} {
			cp, err := make_(t, c.b)
			if err != nil {
				t.Errorf("%s: %v", c.name, err)
				continue
			}
			if cp.W != c.w || cp.H != c.h {
				t.Errorf("%s: display %d x %d, want %d x %d", c.name, cp.W, cp.H, c.w, c.h)
			}
		}
	})

	t.Run("SV-PHOTO-27 the most memory a decode can take, one processor and GOMEMLIMIT 256 MiB as in the unit: the worst baseline and the worst progressive file allowed stay under their bounds; the reviewer's 6000 x 4000 progressive CMYK file takes none [REQ-22]", func(t *testing.T) {
		for _, c := range []struct {
			name  string
			b     []byte
			bound int64 // MiB of Go heap above the start
			ok    bool
		}{
			// 6000 x 4000 with three full-resolution components marked RGB (Adobe transform 0): the decoder's YCbCr
			// planes, 72 MB, then the RGBA it converts them to, 96 MB, then the copies (the display 11 MB).
			{"worst baseline: 6000 x 4000, three full components as RGB", synthJPEG(t, baselineSpec(6000, 4000, full3, 0)), 200, true},
			// 2048 x 2048 with four full components: the coefficients, 4 x 4,194,304 x 4 bytes = 67 MB, the planes
			// 17 MB and the CMYK picture 17 MB.
			{"worst progressive: 2048 x 2048, four full components (CMYK)", synthJPEG(t, progressiveSpec(2048, 2048, full4, 0, 40)), 128, true},
			{"the reviewer's: progressive 6000 x 4000 CMYK", synthJPEG(t, progressiveSpec(6000, 4000, full4, 0, 10)), 1, false},
		} {
			var err error
			var used int64
			unitLike(func() {
				used = peakHeap(func() { _, err = make_(t, c.b) })
			})
			var ru syscall.Rusage
			_ = syscall.Getrusage(syscall.RUSAGE_SELF, &ru)
			t.Logf("SV-PHOTO-27 %s (%d KB): %v; peak Go heap %d MiB above the start (bound %d MiB); whole test process max RSS so far %d MiB",
				c.name, len(c.b)>>10, errText(err), used/mib, c.bound, ru.Maxrss>>10)
			if (err == nil) != c.ok {
				t.Errorf("%s: %v", c.name, err)
			}
			if used > c.bound*mib {
				t.Errorf("%s: peak heap %d MiB, over %d MiB", c.name, used/mib, c.bound)
			}
		}
	})
}

func errText(err error) string {
	if err == nil {
		return "stored"
	}
	return fmt.Sprintf("refused (%v)", err)
}

// withRepeats is s with its scan i written n times in all.
func withRepeats(s synthSpec, i, n int) synthSpec {
	out := append([]synthScan{}, s.scans[:i+1]...)
	for range n - 1 {
		out = append(out, s.scans[i])
	}
	s.scans = append(out, s.scans[i+1:]...)
	return s
}

func TestScanCount(t *testing.T) {
	t.Run("SV-PHOTO-28 more than 40 scans, or a baseline file coding a component twice, is bad_image before any decode; the reviewer's file of one scan repeated 10,000 times is refused at once [REQ-22]", func(t *testing.T) {
		for _, c := range []struct {
			name string
			s    synthSpec
		}{
			{"progressive 2048 x 2048 grey, 41 scans", withRepeats(progressiveSpec(2048, 2048, grey, -1, 6), 1, 36)},
			{"progressive 2048 x 2048, three components, 41 scans", progressiveSpec(2048, 2048, full3, 1, 41)},
			{"baseline 6000 x 4000 with its one scan twice", withRepeats(baselineSpec(6000, 4000, full3, 1), 0, 2)},
			{"baseline 64 x 48 grey with its scan three times", withRepeats(baselineSpec(64, 48, grey, -1), 0, 3)},
		} {
			photo.ResetCounters()
			if cp, err := make_(t, synthJPEG(t, c.s)); !errors.Is(err, photo.ErrBadImage) || cp != nil {
				t.Errorf("%s: %v, want bad_image", c.name, err)
			}
			if photo.Decodes() != 0 {
				t.Errorf("%s: a decode ran", c.name)
			}
		}

		// The reviewer's shape (tools/manyscans.py): one small AC scan repeated 10,000 times. At 6000 x 4000 the
		// pixel rule already refuses it, so here it is at 2048 x 2048, where only the count can.
		b := synthJPEG(t, withRepeats(progressiveSpec(2048, 2048, grey, -1, 6), 1, 10000))
		photo.ResetCounters()
		start := time.Now()
		var err error
		unitLike(func() { _, err = make_(t, b) })
		took := time.Since(start)
		t.Logf("SV-PHOTO-28 one scan 10,000 times (%d KB): %s in %v (it took 122 s before, at 24 MP)", len(b)>>10, errText(err), took.Round(time.Millisecond))
		if !errors.Is(err, photo.ErrBadImage) || photo.Decodes() != 0 {
			t.Errorf("10,000 scans: %v, decodes %d", err, photo.Decodes())
		}
		if took > time.Second {
			t.Errorf("refusing it took %v", took)
		}
	})

	t.Run("SV-PHOTO-28 the slowest files allowed decode within their time on one processor: progressive 2048 x 2048 CMYK of 40 scans, baseline 6000 x 4000 of three full components, and the largest photograph [REQ-22]", func(t *testing.T) {
		for _, c := range []struct {
			name   string
			b      []byte
			budget time.Duration
		}{
			{"progressive 2048 x 2048 CMYK, 40 scans", synthJPEG(t, progressiveSpec(2048, 2048, full4, 0, 40)), 2 * time.Second},
			{"progressive 2048 x 2048 CMYK, 40 scans all DC refinements of every component", synthJPEG(t, withRepeats(progressiveSpec(2048, 2048, full4, 0, 6), 5, 35)), 2 * time.Second},
			{"baseline 6000 x 4000, three full components as RGB", synthJPEG(t, baselineSpec(6000, 4000, full3, 0)), 3 * time.Second},
			{"baseline 6000 x 4000 photograph (SV-PHOTO-21's)", largest(t), 3 * time.Second},
		} {
			var err error
			var took time.Duration
			unitLike(func() {
				runtime.GC()
				start := time.Now()
				_, err = make_(t, c.b)
				took = time.Since(start)
			})
			held := "held"
			if raceOn {
				held = "logged only under -race"
			}
			t.Logf("SV-PHOTO-28 %s (%d KB): %s in %v on one processor; budget %v (%s)", c.name, len(c.b)>>10, errText(err), took.Round(time.Millisecond), c.budget, held)
			if err != nil {
				t.Errorf("%s: %v", c.name, err)
			}
			if !raceOn && took > c.budget {
				t.Errorf("%s: %v, over %v", c.name, took, c.budget)
			}
		}
	})

	t.Run("SV-PHOTO-28 the scans are counted by walking the segments: FF DA inside an APP1 thumbnail, a colour profile or a comment is not a scan; FF 00, restart markers and fill bytes in scan data are data; a length past the end, a cut-off file or 8 MB of noise ends the walk at once [REQ-22]", func(t *testing.T) {
		frame := func(b []byte) (photo.Frame, error) { return photo.ReadFrame(bytes.NewReader(b)) }
		// A progressive file of exactly 40 scans, with segments full of FF DA before it, and after each scan's data
		// bytes Go skips as it skips them: FF 00 DA, a restart marker then DA, fill bytes before a real marker.
		lookalike := bytes.Repeat([]byte{0xff, 0xda, 0x00, 0x0c, 0xff, 0xd9}, 2000)
		s := progressiveSpec(256, 128, full3, 1, 40)
		s.pre = [][]byte{seg(0xe1, append([]byte("Exif\x00\x00"), lookalike...)), seg(0xe2, append([]byte("ICC_PROFILE\x00\x01\x01"), lookalike...)), seg(0xfe, lookalike[:600])}
		b := synthJPEG(t, s)
		s.afterScan = []byte{0xff, 0x00, 0xda, 0xff, 0xd3, 0xda, 0x00, 0xda, 0xff, 0xff}
		junked := synthJPEG(t, s)
		for name, f := range map[string][]byte{"with look-alike segments": b, "and junk after each scan's data": junked} {
			if _, err := jpeg.Decode(bytes.NewReader(f)); err != nil {
				t.Fatalf("%s: Go does not decode it: %v", name, err)
			}
			fr, err := frame(f)
			if err != nil || fr.Scans != 40 || !fr.Progressive() || fr.W != 256 || fr.H != 128 || fr.Components != 3 {
				t.Errorf("%s: %+v %v, want 40 scans of a progressive 256 x 128, three components", name, fr, err)
			}
			if _, err := make_(t, f); err != nil {
				t.Errorf("%s: refused: %v", name, err)
			}
		}
		// The real files: libjpeg's scripts.
		for name, want := range map[string]int{"pil-progressive.jpg": 10, "pil-progressive-grey.jpg": 6, "pil-progressive-cmyk.jpg": 18, "pil-cmyk.jpg": 1, "plain.jpg": 1, "gps.jpg": 1} {
			if fr, err := frame(image_(t, name)); err != nil || fr.Scans != want || (fr.Repeated && !fr.Progressive()) {
				t.Errorf("%s: %+v %v, want %d scans", name, fr, err, want)
			}
		}
		// A baseline file coded as three scans of one component each (allowed), and one naming a component twice.
		nonInterleaved := baselineSpec(64, 48, full3, 1)
		nonInterleaved.scans = []synthScan{{comps: []int{0}, se: 63}, {comps: []int{1}, se: 63}, {comps: []int{2}, se: 63}}
		if _, err := make_(t, synthJPEG(t, nonInterleaved)); err != nil {
			t.Errorf("baseline of three one-component scans: %v", err)
		}
		nonInterleaved.scans[2].comps = []int{0}
		if fr, _ := frame(synthJPEG(t, nonInterleaved)); !fr.Repeated {
			t.Errorf("a component in two scans not seen: %+v", fr)
		}

		// Damaged files never hang or panic: every prefix, every byte flipped near the start, lengths of 0, 1 and
		// past the end.
		small := synthJPEG(t, progressiveSpec(64, 48, full3, 1, 10))
		for n := 0; n <= len(small); n++ {
			_, _ = frame(small[:n])
		}
		for i := 2; i < 200; i++ {
			bad := append([]byte{}, small...)
			bad[i] ^= 0xff
			_, _ = frame(bad)
		}
		for _, l := range []int{0, 1} {
			if _, err := frame([]byte{0xff, 0xd8, 0xff, 0xe0, 0, byte(l), 1, 2, 3}); !errors.Is(err, photo.ErrBadImage) {
				t.Errorf("segment length %d: %v", l, err)
			}
		}
		if fr, err := frame([]byte{0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1, 2, 3}); err != nil || fr.Scans != 0 {
			t.Errorf("a length past the end: %+v %v", fr, err)
		}
		if _, err := frame([]byte{0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0}); !errors.Is(err, photo.ErrBadImage) {
			t.Errorf("a scan before any frame header: %v", err)
		}
		// 8 MB of scan data after a frame header and a scan header, walked to its end once: noise with no FF in it,
		// then nothing but stuffed FFs (FF 00, the most turns of the loop), then raw noise, whose look-alike markers
		// end the walk early one way or another.
		head := synthJPEG(t, baselineSpec(16, 16, grey, -1))
		head = head[:bytes.LastIndex(head, []byte{0xff, 0xda})+10]
		x := uint32(2463534242)
		next := func() byte {
			x ^= x << 13
			x ^= x >> 17
			x ^= x << 5
			return byte(x)
		}
		for _, c := range []struct {
			name string
			fill func(i int) byte
		}{
			{"noise without FF", func(int) byte { return min(next(), 0xfe) }},
			{"stuffed FFs", func(i int) byte { return []byte{0xff, 0x00}[i%2] }},
			{"raw noise", func(int) byte { return next() }},
		} {
			f := append([]byte{}, head...)
			for i := len(f); i < photo.MaxFileBytes; i++ {
				f = append(f, c.fill(i))
			}
			start := time.Now()
			fr, err := frame(f)
			took := time.Since(start)
			t.Logf("SV-PHOTO-28 8 MB of %s walked in %v: %d scans counted, %v", c.name, took.Round(time.Millisecond), fr.Scans, err)
			if !raceOn && took > 500*time.Millisecond {
				t.Errorf("walking 8 MB of %s took %v", c.name, took)
			}
		}
	})
}
