package photo

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"testing"

	"interestingrocks/internal/testutil/fixtures"
)

// striped is a JPEG of three equal bands, left to right or top to bottom: red, green, blue.
func striped(t *testing.T, w, h int, down bool) []byte {
	t.Helper()
	bands := []color.RGBA{{200, 20, 20, 255}, {20, 200, 20, 255}, {20, 20, 200, 255}}
	m := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			i := x * 3 / w
			if down {
				i = y * 3 / h
			}
			m.SetRGBA(x, y, bands[i])
		}
	}
	var b bytes.Buffer
	if err := jpeg.Encode(&b, m, &jpeg.Options{Quality: 95}); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestCover(t *testing.T) {
	ctx := context.Background()
	green := func(m *image.RGBA, x, y int) bool {
		c := m.RGBAAt(x, y)
		return c.G > 150 && c.R < 80 && c.B < 80
	}
	t.Run("SV-PHOTO-40 Cover fills the asked size from the middle of the photo, tall, wide or smaller than it, one decode at a time [REQ-22]", func(t *testing.T) {
		for name, c := range map[string]struct {
			file []byte
			w, h int
		}{
			"wide":  {striped(t, 1800, 600, false), 300, 300}, // the middle third
			"tall":  {striped(t, 600, 1800, true), 300, 300},
			"small": {striped(t, 180, 60, false), 300, 300},
		} {
			before := decodes.Load()
			m, err := Cover(ctx, bytes.NewReader(c.file), c.w, c.h)
			if err != nil || m.Bounds() != image.Rect(0, 0, c.w, c.h) {
				t.Fatalf("%s: %v", name, err)
			}
			for _, at := range [][2]int{{8, 8}, {150, 150}, {291, 291}} {
				if !green(m, at[0], at[1]) {
					t.Errorf("%s: %v at %v is not the middle band", name, m.RGBAAt(at[0], at[1]), at)
				}
			}
			if decodes.Load() != before+1 || len(decodeSlot) != 0 {
				t.Errorf("%s: %d decodes, %d slots still held", name, decodes.Load()-before, len(decodeSlot))
			}
		}
	})
	t.Run("SV-PHOTO-41 Cover refuses what is no JPEG and anything larger than a display copy, and gives up with its request while another photo is being decoded [REQ-22]", func(t *testing.T) {
		if _, err := Cover(ctx, bytes.NewReader(fixtures.Read(t, "photos/images/not-a-jpeg.png")), 10, 10); !errors.Is(err, ErrBadImage) {
			t.Errorf("a PNG: %v", err)
		}
		if _, err := Cover(ctx, bytes.NewReader(fixtures.Read(t, "photos/images/broken.jpg")), 10, 10); !errors.Is(err, ErrBadImage) {
			t.Errorf("a broken file: %v", err)
		}
		if _, err := Cover(ctx, bytes.NewReader(fixtures.Read(t, "photos/images/header-6001-wide.jpg")), 10, 10); !errors.Is(err, ErrPixels) {
			t.Errorf("6,001 pixels wide: %v", err)
		}
		decodeSlot <- struct{}{}
		stop, cancel := context.WithCancel(ctx)
		cancel()
		if _, err := Cover(stop, bytes.NewReader(striped(t, 60, 60, false)), 10, 10); !errors.Is(err, context.Canceled) {
			t.Errorf("waiting: %v", err)
		}
		<-decodeSlot
	})
}
