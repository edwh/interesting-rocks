package photo_test

// The generator of core/fixtures/photos/images: tiny pictures made here, never camera originals, so they are a few
// kilobytes each and say exactly what they hold. TestPhotoFixtures checks the committed files are what this makes;
// after changing it, rewrite them with
//
//	cd server && go test ./internal/photo -run TestPhotoFixtures -update
//
// Go's image encoders are deterministic, so the files only change when this file does.

import (
	"bytes"
	"encoding/binary"
	"flag"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"sort"
	"testing"

	"interestingrocks/internal/testutil/fixtures"
)

var update = flag.Bool("update", false, "rewrite core/fixtures/photos/images from the generator")

// fixtureImages is every picture fixture by file name.
func fixtureImages() map[string][]byte {
	return map[string][]byte{
		// A plain JPEG with no metadata: the ordinary upload.
		"plain.jpg": encodeJPEG(gradient(96, 64), 90),
		// A JPEG carrying a position four ways: EXIF GPS (big-endian TIFF), XMP, a Photoshop IPTC block and a comment.
		"gps.jpg": withSegments(encodeJPEG(gradient(96, 64), 90),
			app1Exif(binary.BigEndian, 1, true), app1XMP(), app13IPTC(), comment()),
		// Stored 64 wide and 32 high with a red square at its top-left, and EXIF Orientation 6 (little-endian TIFF):
		// upright it is 32 wide and 64 high with the red square at its top-right.
		"orientation-6.jpg": withSegments(encodeJPEG(marker(64, 32), 95), app1Exif(binary.LittleEndian, 6, false)),
		"not-a-jpeg.png":    encodePNG(gradient(16, 16)),
		"not-a-jpeg.gif":    encodeGIF(gradient(16, 16)),
		// The first box of a HEIC file (ftyp, brand heic): what an iPhone's own file starts with.
		"not-a-jpeg.heic": append([]byte{0, 0, 0, 0x18, 'f', 't', 'y', 'p', 'h', 'e', 'i', 'c', 0, 0, 0, 0,
			'm', 'i', 'f', '1', 'h', 'e', 'i', 'c'}, bytes.Repeat([]byte{0}, 40)...),
		// A text file with a JPEG's name.
		"text-named.jpg": []byte("This is a text file with a .jpg name. It is not a picture.\n"),
		// Starts with FF D8 FF like a JPEG, then nothing a decoder can read.
		"broken.jpg": append([]byte{0xff, 0xd8, 0xff, 0x01}, []byte("not really a picture after the first three bytes")...),
		// Headers only: a frame claiming 6001 by 10 pixels (one side over 6000), and one claiming 5000 by 5000 (25
		// million pixels, over 24 million). No pixel data follows: refused from the header alone, before any decode.
		"header-6001-wide.jpg": headerOnly(6001, 10),
		"header-25-mp.jpg":     headerOnly(5000, 5000),
	}
}

func TestPhotoFixtures(t *testing.T) {
	dir := filepath.Join(fixtures.Root(t), "photos", "images")
	want := fixtureImages()
	if *update {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		for name, b := range want {
			if err := os.WriteFile(filepath.Join(dir, name), b, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
	names := make([]string, 0, len(want))
	for n := range want {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		got, err := os.ReadFile(filepath.Join(dir, n))
		if err != nil {
			t.Fatalf("%s: %v (run the generator: see the top of this file)", n, err)
		}
		if !bytes.Equal(got, want[n]) {
			t.Errorf("%s differs from what the generator makes (run it: see the top of this file)", n)
		}
		if len(got) > 16<<10 {
			t.Errorf("%s is %d bytes: fixtures stay a few kilobytes", n, len(got))
		}
	}
}

func gradient(w, h int) *image.RGBA {
	m := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			m.SetRGBA(x, y, color.RGBA{uint8(x * 255 / max(1, w-1)), uint8(y * 255 / max(1, h-1)), 128, 255})
		}
	}
	return m
}

// marker is mid grey with a red square, half the height on a side, at the top-left.
func marker(w, h int) *image.RGBA {
	m := image.NewRGBA(image.Rect(0, 0, w, h))
	s := h / 2
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			c := color.RGBA{128, 128, 128, 255}
			if x < s && y < s {
				c = color.RGBA{230, 20, 20, 255}
			}
			m.SetRGBA(x, y, c)
		}
	}
	return m
}

func encodeJPEG(m image.Image, q int) []byte {
	var b bytes.Buffer
	if err := jpeg.Encode(&b, m, &jpeg.Options{Quality: q}); err != nil {
		panic(err)
	}
	return b.Bytes()
}

func encodePNG(m image.Image) []byte {
	var b bytes.Buffer
	if err := png.Encode(&b, m); err != nil {
		panic(err)
	}
	return b.Bytes()
}

func encodeGIF(m image.Image) []byte {
	var b bytes.Buffer
	if err := gif.Encode(&b, m, &gif.Options{NumColors: 16}); err != nil {
		panic(err)
	}
	return b.Bytes()
}

// withSegments puts segments straight after a JPEG's SOI marker.
func withSegments(j []byte, segs ...[]byte) []byte {
	out := append([]byte{}, j[:2]...)
	for _, s := range segs {
		out = append(out, s...)
	}
	return append(out, j[2:]...)
}

func segment(marker byte, payload []byte) []byte {
	n := len(payload) + 2
	return append([]byte{0xff, marker, byte(n >> 8), byte(n)}, payload...)
}

type byteOrder interface {
	binary.ByteOrder
	binary.AppendByteOrder
}

type ifdEntry struct {
	tag, typ uint16
	count    uint32
	value    []byte // in the TIFF's byte order; up to 4 bytes inline, more after the directory
}

// ifd writes one image file directory placed at offset start of the TIFF, with its longer values after it.
func ifd(o byteOrder, start uint32, entries []ifdEntry) []byte {
	head := o.AppendUint16(nil, uint16(len(entries)))
	data := []byte{}
	dataAt := start + 2 + 12*uint32(len(entries)) + 4
	for _, e := range entries {
		head = o.AppendUint16(head, e.tag)
		head = o.AppendUint16(head, e.typ)
		head = o.AppendUint32(head, e.count)
		if len(e.value) <= 4 {
			v := append(append([]byte{}, e.value...), make([]byte, 4-len(e.value))...)
			head = append(head, v...)
		} else {
			head = o.AppendUint32(head, dataAt+uint32(len(data)))
			data = append(data, e.value...)
			if len(data)%2 == 1 {
				data = append(data, 0)
			}
		}
	}
	head = o.AppendUint32(head, 0)
	return append(head, data...)
}

func rationals(o byteOrder, pairs ...uint32) []byte {
	var b []byte
	for _, p := range pairs {
		b = o.AppendUint32(b, p)
	}
	return b
}

// app1Exif is an EXIF APP1 segment with the Orientation tag and, when gps is set, a GPS directory holding a position
// (51°30'26.28"N 0°7'34.56"W, made up for the fixture).
func app1Exif(o byteOrder, orientation uint16, gps bool) []byte {
	tiff := []byte("II*\x00")
	if o == binary.BigEndian {
		tiff = []byte("MM\x00*")
	}
	tiff = o.AppendUint32(tiff, 8)
	ifd0 := []ifdEntry{{0x0112, 3, 1, o.AppendUint16(nil, orientation)}}
	if gps {
		ifd0 = append(ifd0, ifdEntry{0x8825, 4, 1, o.AppendUint32(nil, 0)})
		first := ifd(o, 8, ifd0)
		ifd0[1].value = o.AppendUint32(nil, 8+uint32(len(first)))
		body := ifd(o, 8, ifd0)
		gpsAt := 8 + uint32(len(body))
		gpsDir := ifd(o, gpsAt, []ifdEntry{
			{0x0000, 1, 4, []byte{2, 2, 0, 0}},
			{0x0001, 2, 2, []byte("N\x00")},
			{0x0002, 5, 3, rationals(o, 51, 1, 30, 1, 2628, 100)},
			{0x0003, 2, 2, []byte("W\x00")},
			{0x0004, 5, 3, rationals(o, 0, 1, 7, 1, 3456, 100)},
		})
		tiff = append(append(tiff, body...), gpsDir...)
	} else {
		tiff = append(tiff, ifd(o, 8, ifd0)...)
	}
	return segment(0xe1, append([]byte("Exif\x00\x00"), tiff...))
}

func app1XMP() []byte {
	x := `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
		`<rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="51,30.438N" exif:GPSLongitude="0,7.576W"/>` +
		`</rdf:RDF></x:xmpmeta>`
	return segment(0xe1, append([]byte("http://ns.adobe.com/xap/1.0/\x00"), x...))
}

func app13IPTC() []byte {
	caption := []byte("fixture caption: taken at the plaque")
	iptc := append([]byte{0x1c, 0x02, 0x78, 0, byte(len(caption))}, caption...)
	b := append([]byte("Photoshop 3.0\x00"), "8BIM"...)
	b = append(b, 0x04, 0x04, 0, 0)
	b = binary.BigEndian.AppendUint32(b, uint32(len(iptc)))
	b = append(b, iptc...)
	if len(iptc)%2 == 1 {
		b = append(b, 0)
	}
	return segment(0xed, b)
}

func comment() []byte {
	return segment(0xfe, []byte("fixture comment: taken at 51.50730,-0.12760"))
}

// headerOnly is SOI, a baseline frame header of w by h with three components, a scan header and EOI.
func headerOnly(w, h int) []byte {
	b := []byte{0xff, 0xd8}
	b = append(b, segment(0xc0, []byte{8, byte(h >> 8), byte(h), byte(w >> 8), byte(w), 3,
		1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1})...)
	b = append(b, segment(0xda, []byte{3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0})...)
	return append(b, 0xff, 0xd9)
}
