// Package photo is the picture side of people's photos (docs/app/design/photos.md, sections 4 to 6): the upload's
// record and its checks, the JPEG check by signature, the limits on bytes and on pixels, the EXIF Orientation tag, the
// down-scaling and the two copies that hold no metadata at all. It has no net/http in it (D-SRV-05); the handlers in
// package api decode, call and encode.
package photo

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"image/jpeg"
	"io"
	"sync/atomic"
)

// The limits of section 4 and 6.2.
const (
	MaxFileBytes   = 8 << 20    // the file part: 413 too_large above it
	MaxRecordBytes = 4 << 10    // the record part
	MaxSide        = 6000       // px on either side, from the header, before any pixel is decoded
	MaxPixels      = 24_000_000 // width times height, the same
	DisplaySide    = 2048       // the display copy's long side, at most
	ThumbSide      = 480        // the thumb's long side, at most
	DisplayQuality = 82
	ThumbQuality   = 75
)

// The refusals of the picture. ErrTooLarge is 413 too_large; the others are 422 bad_image.
var (
	ErrTooLarge = errors.New("photo: the file is over the byte limit")
	ErrNotJPEG  = errors.New("photo: not a JPEG by its first bytes")
	ErrPixels   = errors.New("photo: over the pixel limit by its header")
	ErrBadImage = errors.New("photo: the JPEG cannot be read")
)

// Copies are the two files made from an upload: re-encoded from decoded pixels, upright, with no metadata.
type Copies struct {
	Display, Thumb []byte
	W, H           int // of the display copy
	TW, TH         int // of the thumb
}

// Bytes is the disk the two copies take.
func (c *Copies) Bytes() int64 { return int64(len(c.Display) + len(c.Thumb)) }

// decodeSlot lets one decode run at a time in the whole server (section 4), so the unit's memory never holds two
// decoded pictures. decodes and inFlight are for the tests: how many decodes ran, and the most at once.
var (
	decodeSlot = make(chan struct{}, 1)
	decodes    atomic.Int64
	inFlight   atomic.Int64
	mostAtOnce atomic.Int64
)

// Make checks the file and makes the two copies. In order: the first three bytes must be FF D8 FF (ErrNotJPEG);
// image.DecodeConfig must read the header (ErrBadImage) and find at most MaxSide on each side and MaxPixels in all
// (ErrPixels), before any pixel is decoded; the segments are walked (ReadFrame, frame.go) and the decode's memory and
// scans bounded (ErrDecodeMemory, ErrScans); the Orientation tag is read from APP1; then, holding the server's one
// decode slot (or giving up when ctx ends), the pixels are decoded, scaled by area averaging, turned upright and
// encoded twice by image/jpeg, which writes no metadata.
func Make(ctx context.Context, r io.ReadSeeker) (*Copies, error) {
	var sig [3]byte
	if _, err := io.ReadFull(r, sig[:]); err != nil || sig != [3]byte{0xff, 0xd8, 0xff} {
		return nil, ErrNotJPEG
	}
	if _, err := r.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	cfg, err := jpeg.DecodeConfig(bufio.NewReader(r))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 {
		return nil, ErrBadImage
	}
	if cfg.Width > MaxSide || cfg.Height > MaxSide || int64(cfg.Width)*int64(cfg.Height) > MaxPixels {
		return nil, ErrPixels
	}
	if _, err := r.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	fr, err := ReadFrame(r)
	if err != nil {
		return nil, err
	}
	if fr.W != cfg.Width || fr.H != cfg.Height {
		return nil, ErrBadImage // the two readings of the header disagree: never decoded
	}
	if err := fr.check(); err != nil {
		return nil, err
	}
	if _, err := r.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	orient := Orientation(bufio.NewReader(r))
	if _, err := r.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}

	release, err := takeDecodeSlot(ctx)
	if err != nil {
		return nil, err
	}
	defer release()
	return makeCopies(r, orient)
}

// takeDecodeSlot waits for the server's one decode slot, or gives up when ctx ends. The caller releases it once the
// decoded picture is no longer held.
func takeDecodeSlot(ctx context.Context) (release func(), err error) {
	select {
	case decodeSlot <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	n := inFlight.Add(1)
	for {
		m := mostAtOnce.Load()
		if n <= m || mostAtOnce.CompareAndSwap(m, n) {
			break
		}
	}
	decodes.Add(1)
	return func() {
		inFlight.Add(-1)
		<-decodeSlot
	}, nil
}

func makeCopies(r io.Reader, orient int) (*Copies, error) {
	img, err := jpeg.Decode(bufio.NewReader(r))
	if err != nil {
		return nil, ErrBadImage
	}
	b := img.Bounds()
	dw, dh := fit(b.Dx(), b.Dy(), DisplaySide)
	display := Orient(Scale(img, dw, dh), orient)
	img = nil // the decoded picture can go before the thumb is made
	tw, th := fit(display.Rect.Dx(), display.Rect.Dy(), ThumbSide)
	thumb := Scale(display, tw, th)

	c := &Copies{W: display.Rect.Dx(), H: display.Rect.Dy(), TW: tw, TH: th}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, display, &jpeg.Options{Quality: DisplayQuality}); err != nil {
		return nil, err
	}
	c.Display = bytes.Clone(buf.Bytes())
	buf.Reset()
	if err := jpeg.Encode(&buf, thumb, &jpeg.Options{Quality: ThumbQuality}); err != nil {
		return nil, err
	}
	c.Thumb = bytes.Clone(buf.Bytes())
	return c, nil
}

// fit is the size of a w by h picture with its long side at most side, never enlarged, the aspect kept (each side at
// least 1).
func fit(w, h, side int) (int, int) {
	long := max(w, h)
	if long <= side {
		return w, h
	}
	nw := max(1, int((int64(w)*int64(side)+int64(long)/2)/int64(long)))
	nh := max(1, int((int64(h)*int64(side)+int64(long)/2)/int64(long)))
	return nw, nh
}
