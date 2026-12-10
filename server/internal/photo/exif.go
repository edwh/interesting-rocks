package photo

import (
	"bytes"
	"encoding/binary"
	"io"
)

// Orientation reads the EXIF Orientation tag (0x0112, a SHORT in the first image file directory) of a JPEG from its
// APP1 "Exif" segment, looking at no other segment and stopping at the first scan. Anything missing, damaged or out of
// range is 1 (as stored). It reads at most the segments before the scan, each at most 64 KB.
func Orientation(r io.Reader) int {
	var hdr [4]byte
	if _, err := io.ReadFull(r, hdr[:2]); err != nil || hdr[0] != 0xff || hdr[1] != 0xd8 {
		return 1
	}
	for {
		if _, err := io.ReadFull(r, hdr[:2]); err != nil || hdr[0] != 0xff {
			return 1
		}
		m := hdr[1]
		for m == 0xff { // fill bytes before a marker
			if _, err := io.ReadFull(r, hdr[1:2]); err != nil {
				return 1
			}
			m = hdr[1]
		}
		if m == 0xd8 || m == 0x01 || (m >= 0xd0 && m <= 0xd7) { // markers with no length
			continue
		}
		if m == 0xda || m == 0xd9 { // the scan or the end: no EXIF came first
			return 1
		}
		if _, err := io.ReadFull(r, hdr[2:4]); err != nil {
			return 1
		}
		n := int(binary.BigEndian.Uint16(hdr[2:4])) - 2
		if n < 0 {
			return 1
		}
		if m != 0xe1 {
			if _, err := io.CopyN(io.Discard, r, int64(n)); err != nil {
				return 1
			}
			continue
		}
		seg := make([]byte, n)
		if _, err := io.ReadFull(r, seg); err != nil {
			return 1
		}
		if !bytes.HasPrefix(seg, []byte("Exif\x00\x00")) {
			continue // XMP or another APP1
		}
		return tiffOrientation(seg[6:])
	}
}

// tiffOrientation finds tag 0x0112 in the first directory of a TIFF structure.
func tiffOrientation(t []byte) int {
	if len(t) < 8 {
		return 1
	}
	var o binary.ByteOrder
	switch string(t[:2]) {
	case "II":
		o = binary.LittleEndian
	case "MM":
		o = binary.BigEndian
	default:
		return 1
	}
	if o.Uint16(t[2:4]) != 42 {
		return 1
	}
	at := int64(o.Uint32(t[4:8]))
	if at < 8 || at+2 > int64(len(t)) {
		return 1
	}
	count := int64(o.Uint16(t[at : at+2]))
	for i := int64(0); i < count; i++ {
		e := at + 2 + 12*i
		if e+12 > int64(len(t)) {
			return 1
		}
		if o.Uint16(t[e:e+2]) != 0x0112 {
			continue
		}
		if o.Uint16(t[e+2:e+4]) != 3 || o.Uint32(t[e+4:e+8]) != 1 { // one SHORT, held inline
			return 1
		}
		v := int(o.Uint16(t[e+8 : e+10]))
		if v < 1 || v > 8 {
			return 1
		}
		return v
	}
	return 1
}
