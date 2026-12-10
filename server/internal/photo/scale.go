package photo

import (
	"image"
	"image/color"
)

// span says where one source pixel (a unit length along one axis) falls among the target pixels when n source pixels
// are averaged into m (m <= n): it gives weight w0 to target t and w1 to target t+1, w0 + w1 = 1.
type span struct {
	t      int
	w0, w1 float32
}

func spans(n, m int) []span {
	out := make([]span, n)
	for i := range n {
		t := int(int64(i) * int64(m) / int64(n))
		edge := float64(int64(t+1)*int64(n)) / float64(m) // where target t ends, in source pixels
		if float64(i+1) <= edge {
			out[i] = span{t, 1, 0}
		} else {
			w0 := float32(edge - float64(i))
			out[i] = span{t, w0, 1 - w0}
		}
	}
	return out
}

// Scale makes a w by h copy of src by area averaging: each new pixel is the mean of the source area it covers, with
// fractional weights at its edges. It never enlarges (w and h at most the source's). It reads src one row at a time
// and holds only two rows of sums besides the result, so its own memory is the result's.
func Scale(src image.Image, w, h int) *image.RGBA {
	b := src.Bounds()
	sw, sh := b.Dx(), b.Dy()
	w, h = max(1, min(w, sw)), max(1, min(h, sh))
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	xs, ys := spans(sw, w), spans(sh, h)
	norm := float32(w) * float32(h) / (float32(sw) * float32(sh))

	row := make([]float32, 3*sw)  // one source row as RGB
	hrow := make([]float32, 3*w)  // that row averaged across
	acc := make([]float32, 3*w*2) // sums for target rows t and t+1
	read := rowReader(src)
	cur := 0 // the target row acc[0:3w] belongs to
	flush := func(t int) {
		out := dst.Pix[t*dst.Stride:]
		for x := 0; x < w; x++ {
			for c := 0; c < 3; c++ {
				out[4*x+c] = clamp8(acc[3*x+c] * norm)
			}
			out[4*x+3] = 255
		}
	}
	for y := 0; y < sh; y++ {
		read(b.Min.Y+y, row)
		clear(hrow)
		for x, s := range xs {
			r, g, bl := row[3*x], row[3*x+1], row[3*x+2]
			k := 3 * s.t
			hrow[k] += r * s.w0
			hrow[k+1] += g * s.w0
			hrow[k+2] += bl * s.w0
			if s.w1 != 0 {
				hrow[k+3] += r * s.w1
				hrow[k+4] += g * s.w1
				hrow[k+5] += bl * s.w1
			}
		}
		s := ys[y]
		if s.t != cur { // target row cur is complete
			flush(cur)
			copy(acc, acc[3*w:])
			clear(acc[3*w:])
			cur = s.t
		}
		for i, v := range hrow {
			acc[i] += v * s.w0
			if s.w1 != 0 {
				acc[3*w+i] += v * s.w1
			}
		}
	}
	flush(cur)
	return dst
}

func clamp8(v float32) uint8 {
	v += 0.5
	if v <= 0 {
		return 0
	}
	if v >= 255 {
		return 255
	}
	return uint8(v)
}

// rowReader returns a function that writes row y of m as RGB floats (0 to 255) into dst. The decoder's own types are
// read directly; anything else through the colour model.
func rowReader(m image.Image) func(y int, dst []float32) {
	b := m.Bounds()
	switch p := m.(type) {
	case *image.YCbCr:
		return func(y int, dst []float32) {
			for x := b.Min.X; x < b.Max.X; x++ {
				r, g, bl := color.YCbCrToRGB(p.Y[p.YOffset(x, y)], p.Cb[p.COffset(x, y)], p.Cr[p.COffset(x, y)])
				i := 3 * (x - b.Min.X)
				dst[i], dst[i+1], dst[i+2] = float32(r), float32(g), float32(bl)
			}
		}
	case *image.Gray:
		return func(y int, dst []float32) {
			for x := b.Min.X; x < b.Max.X; x++ {
				v := float32(p.Pix[p.PixOffset(x, y)])
				i := 3 * (x - b.Min.X)
				dst[i], dst[i+1], dst[i+2] = v, v, v
			}
		}
	case *image.RGBA:
		return func(y int, dst []float32) {
			for x := b.Min.X; x < b.Max.X; x++ {
				o := p.PixOffset(x, y)
				i := 3 * (x - b.Min.X)
				dst[i], dst[i+1], dst[i+2] = float32(p.Pix[o]), float32(p.Pix[o+1]), float32(p.Pix[o+2])
			}
		}
	case *image.CMYK:
		return func(y int, dst []float32) {
			for x := b.Min.X; x < b.Max.X; x++ {
				o := p.PixOffset(x, y)
				r, g, bl := color.CMYKToRGB(p.Pix[o], p.Pix[o+1], p.Pix[o+2], p.Pix[o+3])
				i := 3 * (x - b.Min.X)
				dst[i], dst[i+1], dst[i+2] = float32(r), float32(g), float32(bl)
			}
		}
	}
	return func(y int, dst []float32) {
		for x := b.Min.X; x < b.Max.X; x++ {
			r, g, bl, _ := m.At(x, y).RGBA()
			i := 3 * (x - b.Min.X)
			dst[i], dst[i+1], dst[i+2] = float32(r>>8), float32(g>>8), float32(bl>>8)
		}
	}
}

// Orient turns a picture stored with EXIF orientation o (1 to 8) so that it is seen upright: 2 mirrors it, 3 turns it
// half round, 4 flips it, 5 transposes it, 6 turns it a quarter clockwise, 7 transverses it, 8 turns it a quarter
// anticlockwise. 1, and anything else, returns m as it is.
func Orient(m *image.RGBA, o int) *image.RGBA {
	if o < 2 || o > 8 {
		return m
	}
	W, H := m.Rect.Dx(), m.Rect.Dy()
	ow, oh := W, H
	if o >= 5 {
		ow, oh = H, W
	}
	out := image.NewRGBA(image.Rect(0, 0, ow, oh))
	for y := 0; y < oh; y++ {
		for x := 0; x < ow; x++ {
			var sx, sy int
			switch o {
			case 2:
				sx, sy = W-1-x, y
			case 3:
				sx, sy = W-1-x, H-1-y
			case 4:
				sx, sy = x, H-1-y
			case 5:
				sx, sy = y, x
			case 6:
				sx, sy = y, H-1-x
			case 7:
				sx, sy = W-1-y, H-1-x
			case 8:
				sx, sy = W-1-y, x
			}
			si := m.PixOffset(m.Rect.Min.X+sx, m.Rect.Min.Y+sy)
			copy(out.Pix[y*out.Stride+4*x:y*out.Stride+4*x+4], m.Pix[si:si+4])
		}
	}
	return out
}
