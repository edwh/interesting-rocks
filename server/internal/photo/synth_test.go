package photo_test

// synthJPEG writes JPEG files of a flat mid-grey picture of any size, kind (baseline SOF0 or progressive SOF2), number of
// components, sampling and scan script, with the least entropy-coded data that Go's image/jpeg decodes: every
// coefficient is zero, so a block costs a bit or two, and an AC scan of a whole component is a few end-of-band runs.
// The decoder allocates for such a file exactly what it allocates for a photograph of the same layout (the image, and
// for a progressive file every coefficient of every block), and visits every block of every scan, so the memory and
// scan checks of SV-PHOTO-26 to 28 need no large picture on disk: a 6000 by 4000 file is a few hundred kilobytes. The
// tests decode small ones to prove the writer is right.

import (
	"bytes"
	"testing"
)

type synthScan struct {
	comps          []int // indexes into the frame's components
	ss, se, ah, al byte
}

type synthSpec struct {
	sof   byte   // 0xc0 baseline, 0xc2 progressive
	w, h  int    // pixels
	hv    []byte // sampling factors per component (0x11 for 4:4:4); its length is the number of components
	ids   []byte // component identifiers; 1, 2, 3, 4 when nil
	adobe int    // the Adobe APP14 transform (0 RGB or CMYK, 1 YCbCr, 2 YCCK); -1 for no APP14 segment
	scans []synthScan
	pre   [][]byte // whole segments written straight after SOI (an APP1 holding FF DA, for instance)
	// afterScan is written after each scan's data, before the next marker: bytes Go's decoder skips there.
	afterScan []byte
}

func seg(marker byte, payload []byte) []byte {
	n := len(payload) + 2
	return append([]byte{0xff, marker, byte(n >> 8), byte(n)}, payload...)
}

// bitWriter writes MSB first, stuffing 00 after every FF, and pads the last byte with 1 bits.
type bitWriter struct {
	out  bytes.Buffer
	acc  uint32
	nacc uint
}

func (b *bitWriter) put(v uint32, n uint) {
	for i := int(n) - 1; i >= 0; i-- {
		b.acc = b.acc<<1 | (v>>uint(i))&1
		b.nacc++
		if b.nacc == 8 {
			b.byte_(byte(b.acc))
			b.acc, b.nacc = 0, 0
		}
	}
}

func (b *bitWriter) byte_(c byte) {
	b.out.WriteByte(c)
	if c == 0xff {
		b.out.WriteByte(0)
	}
}

func (b *bitWriter) flush() []byte {
	if b.nacc > 0 {
		b.put(0xff, 8-b.nacc)
	}
	return b.out.Bytes()
}

// eobRuns writes n blocks of an AC scan as end-of-band runs with AC table 1, whose symbol EOBk (k<<4) has the 4-bit
// code k.
func (b *bitWriter) eobRuns(n int) {
	for n > 0 {
		r := min(n, 32767)
		k := 0
		for 1<<(k+1) <= r {
			k++
		}
		b.put(uint32(k), 4)
		b.put(uint32(r-1<<k), uint(k))
		n -= r
	}
}

// scanData is the entropy-coded data of one scan, visiting the blocks exactly as Go's decoder does (scan.go).
func (s synthSpec) scanData(sc synthScan) []byte {
	hmax, vmax := 1, 1
	for _, hv := range s.hv {
		hmax, vmax = max(hmax, int(hv>>4)), max(vmax, int(hv&15))
	}
	if len(s.hv) == 1 {
		hmax, vmax = 1, 1
	}
	mxx, myy := (s.w+8*hmax-1)/(8*hmax), (s.h+8*vmax-1)/(8*vmax)
	var bw bitWriter
	ac := s.sof == 0xc2 && sc.ss > 0
	blocks := 0
	block := func() {
		switch {
		case s.sof != 0xc2:
			bw.put(0, 1) // DC difference 0 (DC table 0: symbol 0 is the code 0)
			bw.put(0, 1) // end of block (AC table 0: symbol 0 is the code 0)
		case ac:
			blocks++ // counted, written as runs below
		case sc.ah == 0:
			bw.put(0, 1) // DC first: difference 0
		default:
			bw.put(0, 1) // DC refinement: a raw 0 bit
		}
	}
	if len(sc.comps) == 1 {
		c := sc.comps[0]
		hi, vi := int(s.hv[c]>>4), int(s.hv[c]&15)
		if len(s.hv) == 1 {
			hi, vi = 1, 1
		}
		q := mxx * hi
		for n := 0; n < mxx*myy*hi*vi; n++ {
			if bx, by := n%q, n/q; bx*8 >= s.w || by*8 >= s.h {
				continue
			}
			block()
		}
	} else {
		for n := 0; n < mxx*myy; n++ {
			for _, c := range sc.comps {
				for j := 0; j < int(s.hv[c]>>4)*int(s.hv[c]&15); j++ {
					block()
				}
			}
		}
	}
	if ac {
		bw.eobRuns(blocks)
	}
	return bw.flush()
}

func synthJPEG(t testing.TB, s synthSpec) []byte {
	t.Helper()
	ids := s.ids
	if ids == nil {
		ids = []byte{1, 2, 3, 4}[:len(s.hv)]
	}
	out := []byte{0xff, 0xd8}
	for _, p := range s.pre {
		out = append(out, p...)
	}
	if s.adobe >= 0 {
		out = append(out, seg(0xee, []byte{'A', 'd', 'o', 'b', 'e', 0, 100, 0, 0, 0, 0, byte(s.adobe)})...)
	}
	q := make([]byte, 65)
	for i := 1; i < 65; i++ {
		q[i] = 1
	}
	out = append(out, seg(0xdb, q)...)
	sof := []byte{8, byte(s.h >> 8), byte(s.h), byte(s.w >> 8), byte(s.w), byte(len(s.hv))}
	for i, hv := range s.hv {
		sof = append(sof, ids[i], hv, 0)
	}
	out = append(out, seg(s.sof, sof)...)
	one := append([]byte{0, 1}, make([]byte, 15)...) // DC table 0: one code of length 1, symbol 0
	out = append(out, seg(0xc4, append(one, 0))...)
	acEOB := append([]byte{0x10, 1}, make([]byte, 15)...) // AC table 0: one code of length 1, symbol 0 (EOB)
	out = append(out, seg(0xc4, append(acEOB, 0))...)
	runs := []byte{0x11, 0, 0, 0, 15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0} // AC table 1: 15 codes of length 4, EOB0 to EOB14
	for k := 0; k < 15; k++ {
		runs = append(runs, byte(k<<4))
	}
	out = append(out, seg(0xc4, runs)...)
	for _, sc := range s.scans {
		p := []byte{byte(len(sc.comps))}
		for _, c := range sc.comps {
			ta := byte(0)
			if s.sof == 0xc2 {
				ta = 1
			}
			p = append(p, ids[c], ta)
		}
		p = append(p, sc.ss, sc.se, sc.ah<<4|sc.al)
		out = append(out, seg(0xda, p)...)
		out = append(out, s.scanData(sc)...)
		out = append(out, s.afterScan...)
	}
	return append(out, 0xff, 0xd9)
}

// baselineSpec is a baseline file with one interleaved scan of every component.
func baselineSpec(w, h int, hv []byte, adobe int) synthSpec {
	all := make([]int, len(hv))
	for i := range all {
		all[i] = i
	}
	return synthSpec{sof: 0xc0, w: w, h: h, hv: hv, adobe: adobe, scans: []synthScan{{comps: all, se: 63}}}
}

// progressiveSpec is a progressive file in the manner of libjpeg's default script, cut to n scans in all (n >= 1 +
// components): an interleaved DC first scan, one AC first scan per component, then DC refinement scans (interleaved)
// and AC refinement scans (one component each) in turn until there are n.
func progressiveSpec(w, h int, hv []byte, adobe, n int) synthSpec {
	all := make([]int, len(hv))
	for i := range all {
		all[i] = i
	}
	s := synthSpec{sof: 0xc2, w: w, h: h, hv: hv, adobe: adobe}
	s.scans = append(s.scans, synthScan{comps: all, al: 1})
	for c := range hv {
		s.scans = append(s.scans, synthScan{comps: []int{c}, ss: 1, se: 63, al: 1})
	}
	for i := 0; len(s.scans) < n; i++ {
		if i%(len(hv)+1) == 0 {
			s.scans = append(s.scans, synthScan{comps: all, ah: 1})
		} else {
			s.scans = append(s.scans, synthScan{comps: []int{i%(len(hv)+1) - 1}, ss: 1, se: 63, ah: 1})
		}
	}
	return s
}
