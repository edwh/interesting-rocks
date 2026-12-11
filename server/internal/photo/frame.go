package photo

import (
	"bufio"
	"errors"
	"fmt"
	"io"
)

// The cost of a decode, bounded from the file's own segments before any pixel or coefficient is decoded (review 4 of
// 10 December 2026, findings S1 and S2; photos.md section 4). Go's image/jpeg allocates the picture (one byte a
// sample, the planes padded to whole blocks), and for a progressive file every coefficient of every block as well (4
// bytes a sample) until the last scan; a picture marked RGB or with four components is converted into a second,
// RGBA-sized one. And it visits every block of a component in every scan that names it, so a file of many small scans
// costs far more processor than its size suggests. So:
//
//   - components 1 or 3 (grey, YCbCr or RGB) up to MaxSide a side and MaxPixels in all, as before; 4 (CMYK or YCCK)
//     only up to MaxCostlyPixels;
//   - a progressive file (SOF2) only up to MaxCostlyPixels;
//   - at most MaxScans scans, and in a sequential file (SOF0, SOF1) no component in more than one scan, as the standard
//     has it (ITU T.81 section B.2.3: each component of a sequential frame is coded in exactly one scan), so a
//     sequential file is decoded in one pass whatever its size.
//
// The worst decode these rules let through, measured by SV-PHOTO-27 with one processor and GOMEMLIMIT 256 MiB:
// a baseline 6000 by 4000 file of three full-resolution components marked RGB, 72 MB of planes and the 96 MB RGBA
// they become, about 171 MiB of Go heap with the copies; the worst progressive, 2048 by 2048 with four full
// components, 67 MB of coefficients, 34 MB of planes and picture, about 113 MiB with the copies. Before, a 6000 by
// 4000 progressive CMYK file of 366 KB took 549 MiB and the unit (MemoryMax 400 MB) was killed. On time
// (SV-PHOTO-28), the slowest files allowed decode in about a third of a second on one processor; one scan repeated
// 10,000 times took 9 s at 2048 by 2048 and 122 s at 24 million pixels.
//
// Every progressive file a released app sends is within MaxCostlyPixels: the app sends a chosen JPEG unchanged only
// when its long side is at most 2048 px, and draws anything larger again as a baseline file of three components. A
// four-component file can reach the server only that way, so it too is allowed up to MaxCostlyPixels. An ordinary
// progressive file has 6 to 18 scans (libjpeg's script: 6 for grey, 10 for YCbCr, 18 for CMYK).
const (
	MaxCostlyPixels = 2048 * 2048 // 4,194,304: a progressive or four-component file, width times height
	MaxScans        = 40
)

// The refusals of the frame, both 422 bad_image (errors.Is(err, ErrBadImage) holds for each).
var (
	ErrDecodeMemory = fmt.Errorf("%w: decoding it could need more memory than allowed", ErrBadImage)
	ErrScans        = fmt.Errorf("%w: more scans than allowed", ErrBadImage)
)

// Frame is what a JPEG's segments say before its first scan's data and after: its kind and size from the first frame
// header (SOF0, SOF1 or SOF2, the kinds Go decodes) and its scans.
type Frame struct {
	Marker     byte // 0xc0 baseline, 0xc1 extended sequential, 0xc2 progressive
	W, H       int
	Components int
	Scans      int  // SOS segments, counted up to MaxScans + 1
	Repeated   bool // a component named by more than one scan
}

// Progressive says whether the file is progressive (SOF2).
func (f Frame) Progressive() bool { return f.Marker == 0xc2 }

// ReadFrame walks a JPEG's segments the way Go's decoder does and stops at the end-of-image marker, at the end of the
// file, or at the scan past MaxScans (then ErrScans). A segment's length skips its payload, so a byte pair that looks
// like a marker inside a colour profile, a comment or a thumbnail is never read as one; inside entropy-coded data FF 00
// (a stuffed FF) and the restart markers FF D0 to FF D7 are data, and FF bytes before a marker are fill, as for Go.
// Bytes between segments that are not a marker are skipped, as Go skips them. It reads each byte of the file at most
// once and allocates nothing by any length in the file, so its time is bounded by the file's size; a length that
// runs past the end only ends the walk. ErrBadImage when there is no SOI, a segment length is under 2, a frame or scan
// header has a length Go would refuse, a scan comes before any frame header, or there is a second frame header.
func ReadFrame(r io.Reader) (Frame, error) {
	var f Frame
	br := bufio.NewReaderSize(r, 64<<10)
	if a, err := br.ReadByte(); err != nil || a != 0xff {
		return f, ErrBadImage
	}
	if b, err := br.ReadByte(); err != nil || b != 0xd8 {
		return f, ErrBadImage
	}
	var seen [256]bool // component identifiers named by a scan so far
	var pending byte   // a marker found at the end of a scan's data, not yet handled
	for {
		m := pending
		pending = 0
		if m == 0 {
			c, err := br.ReadByte()
			if err != nil {
				return f, nil // the end of the file: Go decides whether that is an error
			}
			if c != 0xff {
				continue // extraneous data between segments, skipped as Go skips it
			}
			if m, err = nextMarker(br); err != nil {
				return f, nil
			}
		}
		switch {
		case m == 0x00 || (m >= 0xd0 && m <= 0xd7):
			continue // FF 00 and restart markers between segments: ignored, as Go ignores them
		case m == 0xd9:
			return f, nil
		}
		var lb [2]byte
		if _, err := io.ReadFull(br, lb[:]); err != nil {
			return f, nil
		}
		n := int(lb[0])<<8 | int(lb[1]) - 2
		if n < 0 {
			return f, ErrBadImage
		}
		switch m {
		case 0xc0, 0xc1, 0xc2:
			var h [6 + 3*4]byte
			if f.Marker != 0 || n > len(h) || n < 6 {
				return f, ErrBadImage
			}
			if _, err := io.ReadFull(br, h[:n]); err != nil {
				return f, nil
			}
			f.Marker = m
			f.H = int(h[1])<<8 | int(h[2])
			f.W = int(h[3])<<8 | int(h[4])
			f.Components = int(h[5])
			if n != 6+3*f.Components {
				return f, ErrBadImage
			}
		case 0xda:
			var h [4 + 2*4]byte
			if f.Marker == 0 || n > len(h) || n < 6 {
				return f, ErrBadImage
			}
			if _, err := io.ReadFull(br, h[:n]); err != nil {
				return f, nil
			}
			f.Scans++
			if f.Scans > MaxScans {
				return f, ErrScans
			}
			ns := int(h[0])
			if n != 4+2*ns {
				return f, ErrBadImage
			}
			for i := 0; i < ns; i++ {
				id := h[1+2*i]
				if seen[id] {
					f.Repeated = true
				}
				seen[id] = true
			}
			var err error
			if pending, err = skipEntropy(br); err != nil {
				return f, nil
			}
		default:
			if d, err := br.Discard(n); err != nil || d != n {
				return f, nil
			}
		}
	}
}

// nextMarker reads the byte after an FF, passing over fill bytes (more FFs).
func nextMarker(br *bufio.Reader) (byte, error) {
	for {
		m, err := br.ReadByte()
		if err != nil || m != 0xff {
			return m, err
		}
	}
}

// skipEntropy reads a scan's entropy-coded data up to the next marker that is neither a stuffed FF (FF 00) nor a
// restart marker, and returns that marker (never 0).
func skipEntropy(br *bufio.Reader) (byte, error) {
	for {
		if _, err := br.ReadSlice(0xff); err != nil {
			if errors.Is(err, bufio.ErrBufferFull) {
				continue // no FF in the whole buffer: it is consumed, read on
			}
			return 0, err
		}
		m, err := nextMarker(br)
		if err != nil {
			return 0, err
		}
		if m != 0x00 && (m < 0xd0 || m > 0xd7) {
			return m, nil
		}
	}
}

// check applies the rules above to a frame whose sides and pixels are already within MaxSide and MaxPixels.
func (f Frame) check() error {
	px := int64(f.W) * int64(f.H)
	switch {
	case f.Components != 1 && f.Components != 3 && f.Components != 4:
		return ErrBadImage
	case (f.Progressive() || f.Components == 4) && px > MaxCostlyPixels:
		return ErrDecodeMemory
	case f.Scans > MaxScans || (!f.Progressive() && f.Repeated):
		return ErrScans
	}
	return nil
}
