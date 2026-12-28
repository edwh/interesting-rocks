package photo

import (
	"bufio"
	"context"
	"image"
	"image/jpeg"
	"io"

	"golang.org/x/image/draw"
)

// Cover decodes one of the server's own display copies and makes a w by h picture that it fills, cut evenly from its
// longer way (a place's preview picture, server.md section 17). It takes the server's one decode slot like Make, and
// refuses a file larger than a display copy can be, so it never holds more than a 2048 px picture.
func Cover(ctx context.Context, r io.ReadSeeker, w, h int) (*image.RGBA, error) {
	cfg, err := jpeg.DecodeConfig(bufio.NewReader(r))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 {
		return nil, ErrBadImage
	}
	if cfg.Width > DisplaySide || cfg.Height > DisplaySide {
		return nil, ErrPixels
	}
	if _, err := r.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	release, err := takeDecodeSlot(ctx)
	if err != nil {
		return nil, err
	}
	defer release()
	img, err := jpeg.Decode(bufio.NewReader(r))
	if err != nil {
		return nil, ErrBadImage
	}
	cut := middle(img.Bounds(), w, h)
	if s, ok := img.(interface {
		SubImage(image.Rectangle) image.Image
	}); ok && cut.Dx() >= w && cut.Dy() >= h {
		return Scale(s.SubImage(cut), w, h), nil
	}
	out := image.NewRGBA(image.Rect(0, 0, w, h)) // a small photo is enlarged, which Scale does not do
	draw.CatmullRom.Scale(out, out.Bounds(), img, cut, draw.Src, nil)
	return out, nil
}

// middle is the largest part of b with the shape of w by h, in the middle of it.
func middle(b image.Rectangle, w, h int) image.Rectangle {
	cw, ch := b.Dx(), b.Dy()
	if cw*h > ch*w {
		cw = max(1, ch*w/h)
	} else {
		ch = max(1, cw*h/w)
	}
	x, y := b.Min.X+(b.Dx()-cw)/2, b.Min.Y+(b.Dy()-ch)/2
	return image.Rect(x, y, x+cw, y+ch)
}
