package placepages

import (
	"bytes"
	"context"
	"embed"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"math"
	"strings"
	"unicode"

	"golang.org/x/image/draw"
	"golang.org/x/image/font"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/font/sfnt"
	"golang.org/x/image/math/fixed"
	"golang.org/x/image/vector"

	"interestingrocks/internal/photo"
	"interestingrocks/internal/webtext"
)

// The fonts, the icons, the outline and the logo, made by scripts/site/place-picture (its README names their sources).
//
//go:embed assets/*.ttf assets/icons.png assets/icons.json assets/outline.json assets/outline-page.json assets/logo-mark.png
var assets embed.FS

func asset(name string) []byte {
	b, err := assets.ReadFile("assets/" + name)
	if err != nil {
		panic("placepages: " + err.Error()) // embedded: found by the first test
	}
	return b
}

// The size of a preview picture, the one Facebook asks for.
const (
	PictureW = 1200
	PictureH = 630
)

// design goes into every picture's version: raise it when the drawing changes, so that pages name a new address for
// their picture and Facebook fetches it again.
const design = "1"

// The colours of the website's light theme (mobile/app/assets/tokens.json); the sea and the land are the map's.
var (
	cBG    = rgb("#eceeea")
	cPanel = rgb("#f7f8f5")
	cInk   = rgb("#1d2320")
	cMuted = rgb("#5d665f")
	cSand  = rgb("#a5442b")
	cSea   = rgb("#c3d3d3")
	cWhite = rgb("#ffffff")
)

func rgb(s string) color.RGBA {
	var v [3]uint8
	if len(s) == 7 && s[0] == '#' {
		for i := range v {
			v[i] = nibble(s[1+2*i])<<4 | nibble(s[2+2*i])
		}
	}
	return color.RGBA{v[0], v[1], v[2], 255}
}

func nibble(c byte) uint8 {
	switch {
	case c >= '0' && c <= '9':
		return c - '0'
	case c >= 'a' && c <= 'f':
		return c - 'a' + 10
	case c >= 'A' && c <= 'F':
		return c - 'A' + 10
	}
	return 0
}

func faded(c color.RGBA, a float64) color.NRGBA {
	return color.NRGBA{c.R, c.G, c.B, uint8(a*255 + 0.5)}
}

// typeface is a font in the parts the website loads it in: the usual letters, then the rarer ones.
type typeface []*sfnt.Font

func loadFace(name string) typeface {
	var t typeface
	for _, part := range []string{"latin", "latin-ext"} {
		f, err := opentype.Parse(asset(name + "-" + part + ".ttf"))
		if err != nil {
			panic("placepages: " + err.Error())
		}
		t = append(t, f)
	}
	return t
}

func (t typeface) part(r rune) int {
	var b sfnt.Buffer
	for i, f := range t {
		if g, err := f.GlyphIndex(&b, r); err == nil && g != 0 {
			return i
		}
	}
	return -1
}

// drawable leaves out what the font has no letter for (an emoji, another script).
func (t typeface) drawable(s string) string {
	return strings.Join(strings.Fields(strings.Map(func(r rune) rune {
		if r != ' ' && t.part(r) < 0 {
			return -1
		}
		return r
	}, s)), " ")
}

// sized is a typeface at one size, ready to draw.
type sized struct {
	t     typeface
	faces []font.Face
	size  float64
	track fixed.Int26_6 // extra space after each letter
}

func (t typeface) at(size float64) *sized {
	z := &sized{t: t, size: size}
	for _, f := range t {
		face, err := opentype.NewFace(f, &opentype.FaceOptions{Size: size, DPI: 72, Hinting: font.HintingNone})
		if err != nil {
			panic("placepages: " + err.Error())
		}
		z.faces = append(z.faces, face)
	}
	return z
}

// walk goes along the letters of s: each one's face, and how far it stands from the start.
func (z *sized) walk(s string, f func(face font.Face, r rune, x fixed.Int26_6)) fixed.Int26_6 {
	var x fixed.Int26_6
	last, lastPart := rune(-1), -1
	for _, r := range s {
		part := z.t.part(r)
		if part < 0 {
			continue
		}
		face := z.faces[part]
		if part == lastPart {
			x += face.Kern(last, r)
		}
		if f != nil {
			f(face, r, x)
		}
		adv, _ := face.GlyphAdvance(r)
		x += adv + z.track
		last, lastPart = r, part
	}
	return x
}

func (z *sized) width(s string) float64 { return float64(z.walk(s, nil)) / 64 }

// draw writes s with its baseline at y, from x.
func (z *sized) draw(dst draw.Image, c color.Color, x, y float64, s string) {
	src := image.NewUniform(c)
	at := fixed.Point26_6{X: fixed.Int26_6(x * 64), Y: fixed.Int26_6(y * 64)}
	z.walk(s, func(face font.Face, r rune, dx fixed.Int26_6) {
		d := font.Drawer{Dst: dst, Src: src, Face: face, Dot: fixed.Point26_6{X: at.X + dx, Y: at.Y}}
		d.DrawString(string(r))
	})
}

// wrap breaks s into lines no wider than w. A word wider than that is broken where it must be.
func (z *sized) wrap(s string, w float64) []string {
	var lines []string
	line := ""
	for _, word := range strings.Fields(s) {
		for z.width(word) > w {
			r := []rune(word)
			n := len(r) - 1
			for n > 1 && z.width(string(r[:n])) > w {
				n--
			}
			if line != "" {
				lines, line = append(lines, line), ""
			}
			lines, word = append(lines, string(r[:n])), string(r[n:])
		}
		next := strings.TrimSpace(line + " " + word)
		if line != "" && z.width(next) > w {
			lines, next = append(lines, line), word
		}
		line = next
	}
	if line != "" {
		lines = append(lines, line)
	}
	return lines
}

// balance is wrap with the lines about as long as each other: the narrowest width that takes no more lines.
func (z *sized) balance(s string, w float64) []string {
	best := z.wrap(s, w)
	for lo, hi := w/2, w; hi-lo > 4; {
		mid := (lo + hi) / 2
		if l := z.wrap(s, mid); len(l) <= len(best) {
			best, hi = l, mid
		} else {
			lo = mid
		}
	}
	return best
}

// block is some lines of one size.
type block struct {
	z      *sized
	lines  []string
	step   float64 // from one baseline to the next
	colour color.Color
}

func (b block) height() float64 { return float64(len(b.lines)) * b.step }

// draw writes the block with its top at y and returns where it ends.
func (b block) draw(dst draw.Image, x, y float64) float64 {
	for i, l := range b.lines {
		b.z.draw(dst, b.colour, x, y+float64(i)*b.step+b.step*0.5+b.z.size*0.34, l)
	}
	return y + b.height()
}

// painter draws the pictures. It is used by one request at a time and keeps its one canvas.
type painter struct {
	canvas       *image.RGBA
	ras          *vector.Rasterizer
	serif        typeface
	sans, medium typeface
	icons        *image.Alpha
	iconSize     int
	iconAt       map[string]int
	iconOf       map[string]string // layers drawn with another icon than their data names
	logo         image.Image
	land         outline
	sizes        map[string]*sized
}

func newPainter() *painter {
	p := &painter{canvas: image.NewRGBA(image.Rect(0, 0, PictureW, PictureH)), ras: vector.NewRasterizer(PictureW, PictureH),
		serif: loadFace("newsreader-600"), sans: loadFace("plex-400"), medium: loadFace("plex-500"), iconAt: map[string]int{}, sizes: map[string]*sized{}}
	var names struct {
		Size   int
		Names  []string
		Layers map[string]string
	}
	if err := json.Unmarshal(asset("icons.json"), &names); err != nil {
		panic("placepages: " + err.Error())
	}
	sheet, err := png.Decode(bytes.NewReader(asset("icons.png")))
	if err != nil {
		panic("placepages: " + err.Error())
	}
	grey := image.NewGray(sheet.Bounds())
	draw.Draw(grey, grey.Rect, sheet, sheet.Bounds().Min, draw.Src)
	p.icons = &image.Alpha{Pix: grey.Pix, Stride: grey.Stride, Rect: grey.Rect} // white on black is the icon's cover
	p.iconSize, p.iconOf = names.Size, names.Layers
	for i, n := range names.Names {
		p.iconAt[n] = i
	}
	if p.logo, err = png.Decode(bytes.NewReader(asset("logo-mark.png"))); err != nil {
		panic("placepages: " + err.Error())
	}
	p.land = loadOutline("outline.json")
	return p
}

func (p *painter) face(t typeface, name string, size float64) *sized {
	k := name + string(rune(int(size*4)))
	if z := p.sizes[k]; z != nil {
		return z
	}
	z := t.at(size)
	p.sizes[k] = z
	return z
}

func (p *painter) serifAt(size float64) *sized  { return p.face(p.serif, "s", size) }
func (p *painter) sansAt(size float64) *sized   { return p.face(p.sans, "r", size) }
func (p *painter) mediumAt(size float64) *sized { return p.face(p.medium, "m", size) }

func (p *painter) fill(c color.Color) {
	p.ras.Draw(p.canvas, p.canvas.Rect, image.NewUniform(c), image.Point{})
	p.ras.Reset(PictureW, PictureH)
}

func (p *painter) circle(cx, cy, r float64, c color.Color) {
	const k = 0.5522847498
	f := func(v float64) float32 { return float32(v) }
	p.ras.MoveTo(f(cx+r), f(cy))
	p.ras.CubeTo(f(cx+r), f(cy+k*r), f(cx+k*r), f(cy+r), f(cx), f(cy+r))
	p.ras.CubeTo(f(cx-k*r), f(cy+r), f(cx-r), f(cy+k*r), f(cx-r), f(cy))
	p.ras.CubeTo(f(cx-r), f(cy-k*r), f(cx-k*r), f(cy-r), f(cx), f(cy-r))
	p.ras.CubeTo(f(cx+k*r), f(cy-r), f(cx+r), f(cy-k*r), f(cx+r), f(cy))
	p.ras.ClosePath()
	p.fill(c)
}

// pin draws the app's own pin: the layer's icon on its colour in a white ring.
func (p *painter) pin(cx, cy, r float64, l Layer) {
	p.circle(cx, cy, r, cWhite)
	p.circle(cx, cy, r*0.88, rgb(l.Color))
	name := l.Icon
	if other := p.iconOf[l.Key]; other != "" {
		name = other
	}
	i, ok := p.iconAt[name]
	if !ok {
		i = p.iconAt["star"] // as the app does
	}
	side := int(math.Round(r * 1.12))
	x, y := int(math.Round(cx))-side/2, int(math.Round(cy))-side/2
	mask := image.NewAlpha(image.Rect(0, 0, side, side))
	draw.CatmullRom.Scale(mask, mask.Rect, p.icons, image.Rect(0, i*p.iconSize, p.iconSize, (i+1)*p.iconSize), draw.Src, nil)
	draw.DrawMask(p.canvas, image.Rect(x, y, x+side, y+side), image.NewUniform(rgb(l.Ink)), image.Point{}, mask, image.Point{}, draw.Over)
}

// site draws the logo and the website's name with their middle at y, and returns where they end.
func (p *painter) site(x, y, size float64, host string, c color.Color) float64 {
	side := int(size * 1.6)
	top := int(y) - side/2
	draw.CatmullRom.Scale(p.canvas, image.Rect(int(x), top, int(x)+side, top+side), p.logo, p.logo.Bounds(), draw.Over, nil)
	z := p.mediumAt(size)
	at := x + float64(side) + size*0.5
	z.draw(p.canvas, c, at, y+size*0.35, host)
	return at + z.width(host)
}

// name is the place's name at the largest size that takes few enough lines, or its kind when the font cannot write it.
func (p *painter) name(pl Place, w float64, sizes []struct{ size, lines float64 }) block {
	text := p.serif.drawable(pl.Name)
	if !strings.ContainsFunc(text, func(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }) {
		text = p.serif.drawable(pl.what())
	}
	var b block
	for _, s := range sizes {
		z := p.serifAt(s.size)
		b = block{z: z, lines: z.wrap(text, w), step: math.Round(s.size * 1.1)}
		if len(b.lines) <= int(s.lines) {
			b.lines = z.balance(text, w)
			return b
		}
	}
	last := int(sizes[len(sizes)-1].lines)
	b.lines[last-1] = b.z.cut(strings.Join(b.lines[last-1:], " "), w)
	b.lines = b.lines[:last]
	return b
}

// about is what goes under the name: the kind, unless the name says it, and where the place is, on one line if they fit
// and otherwise, when there is room for two, on one each.
func (p *painter) about(pl Place, z *sized, w float64, most int) []string {
	kind, at := "", p.sans.drawable(capital(pl.location()))
	if pl.Kind != "" && !startsWith(pl.Name, pl.Kind) {
		kind = p.sans.drawable(pl.Kind)
	}
	switch {
	case kind == "" && at == "":
		return nil
	case kind == "":
		return []string{z.cut(at, w)}
	case at == "":
		return []string{z.cut(kind, w)}
	}
	if one := kind + ", " + p.sans.drawable(pl.location()); z.width(one) <= w {
		return []string{one}
	}
	if most < 2 {
		return []string{z.cut(at, w)}
	}
	return []string{z.cut(kind, w), z.cut(at, w)}
}

// cut shortens s to the width w, at a space, or inside a word when it is one long word.
func (z *sized) cut(s string, w float64) string {
	if z.width(s) <= w {
		return s
	}
	for z.width(s+"…") > w {
		if i := strings.LastIndexByte(s, ' '); i > 0 {
			s = s[:i]
			continue
		}
		r := []rune(s)
		if len(r) < 2 {
			break
		}
		s = string(r[:len(r)-1])
	}
	return strings.TrimRight(s, " ,;:.-–") + "…"
}

func atMost(lines []string, n int) []string {
	if len(lines) > n {
		lines = lines[:n]
		lines[n-1] = strings.TrimRight(lines[n-1], " ,;:.-–") + "…"
	}
	return lines
}

// card draws the picture of a place that has no photo: its name, what and where it is, and a pin on the outline.
func (p *painter) card(pl Place, host string) {
	const left, right, wide = 64.0, 776.0, 672.0
	draw.Draw(p.canvas, p.canvas.Rect, image.NewUniform(cBG), image.Point{}, draw.Src)
	draw.Draw(p.canvas, image.Rect(int(right), 0, PictureW, PictureH), image.NewUniform(cSea), image.Point{}, draw.Src)

	fr := p.land.fit(right+18, 58, PictureW-right-36, PictureH-58-34)
	for _, ring := range p.land.rings {
		for i := 0; i < len(ring); i += 2 {
			x, y := fr.at(ring[i], ring[i+1])
			if i == 0 {
				p.ras.MoveTo(float32(x), float32(y))
			} else {
				p.ras.LineTo(float32(x), float32(y))
			}
		}
		p.ras.ClosePath()
	}
	p.fill(cPanel)
	x, y := fr.at(project(pl.Lat5, pl.Lon5))
	p.circle(x, y, 46, faded(rgb(pl.Layer.Color), 0.24))
	p.circle(x, y, 17, cWhite)
	p.circle(x, y, 12.5, rgb(pl.Layer.Color))

	// the layer's name beside its icon
	p.pin(left+30, 92, 30, pl.Layer)
	label := p.mediumAt(25)
	label.track = fixed.Int26_6(1.5 * 64)
	lines := atMost(label.wrap(p.medium.drawable(strings.ToUpper(pl.eyebrow())), wide-84), 2)
	block{z: label, lines: lines, step: 32, colour: cMuted}.draw(p.canvas, left+80, 92-float64(len(lines))*16)

	bottom := 556.0
	if pl.Society() {
		bottom = 540
	}
	p.site(left, bottom, 32, host, cSand)
	if pl.Society() {
		p.sansAt(21).draw(p.canvas, cMuted, left, bottom+58, p.sans.drawable(webtext.Format("page.place.society_credit", "society", societyName)))
	}

	name := p.name(pl, wide, []struct{ size, lines float64 }{{88, 1}, {76, 2}, {66, 3}, {54, 4}, {46, 5}})
	name.colour = cInk
	z := p.sansAt(35)
	most := 2
	if len(name.lines) > 3 {
		most = 1
	}
	where := block{z: z, lines: p.about(pl, z, wide, most), step: 45, colour: cMuted}
	const gap = 18
	top, room := 138.0, bottom-40-138
	at := top + math.Max(0, (room-name.height()-gap-where.height())/2)
	where.draw(p.canvas, left, name.draw(p.canvas, left, at)+gap)
}

// Photo is a visitor's photo that everyone may see, as package photo keeps it.
type Photo struct {
	Key, Credit, Licence string
	W, H                 int
	Open                 func() (io.ReadSeekCloser, error)
}

// licence is the licence's name as people write it: "CC-BY-SA-4.0" is CC BY-SA 4.0.
func (ph Photo) licence() string {
	if ph.Licence == "CC-BY-SA-4.0" {
		return "CC BY-SA 4.0"
	}
	return ph.Licence
}

// LicenceURL is the page of the licence.
func (ph Photo) LicenceURL() string {
	if ph.Licence == "CC-BY-SA-4.0" {
		return "https://creativecommons.org/licenses/by-sa/4.0/"
	}
	return ""
}

func (ph Photo) creditLine() string {
	return webtext.Format("page.place.photo_credit", "credit", clean(ph.Credit), "licence", ph.licence())
}

// shade darkens the canvas from the row top down to the bottom, more and more, so that white words can be read on
// whatever the photo shows.
func (p *painter) shade(top int, most float64) {
	for y := top; y < PictureH; y++ {
		t := math.Min(1, float64(y-top)/(float64(PictureH-top)*0.55))
		keep := uint32(256 * (1 - most*t*t*(3-2*t)))
		row := p.canvas.Pix[y*p.canvas.Stride:][:4*PictureW]
		for i := 0; i < len(row); i += 4 {
			row[i] = uint8(uint32(row[i]) * keep >> 8)
			row[i+1] = uint8(uint32(row[i+1]) * keep >> 8)
			row[i+2] = uint8(uint32(row[i+2]) * keep >> 8)
		}
	}
}

// onPhoto draws the picture of a place with a photo: the photo to its edges, and over its darkened foot the name, where
// it is, the website and the photo's credit, whole whatever its length.
func (p *painter) onPhoto(ctx context.Context, pl Place, ph Photo, host string) error {
	f, err := ph.Open()
	if err != nil {
		return err
	}
	defer f.Close()
	img, err := photo.Cover(ctx, f, PictureW, PictureH)
	if err != nil {
		return err
	}
	draw.Draw(p.canvas, p.canvas.Rect, img, image.Point{}, draw.Src)

	const left, wide = 56.0, PictureW - 2*56.0
	name := p.name(pl, wide, []struct{ size, lines float64 }{{76, 1}, {64, 2}, {52, 2}, {44, 3}})
	name.colour = cWhite
	z := p.sansAt(31)
	where := block{z: z, lines: p.about(pl, z, wide, 1), step: 42, colour: color.RGBA{232, 234, 230, 255}}

	// the credit stands at the right of the website's name when there is room, else on lines of its own above it
	small := p.sansAt(23)
	credits := []string{ph.creditLine()}
	if pl.Society() {
		credits = append(credits, webtext.Format("page.place.society_credit", "society", societyName))
	}
	siteW := 32*1.6 + 16 + p.mediumAt(32).width(host)
	room := wide - siteW - 48
	fits := true
	for i, c := range credits {
		credits[i] = p.sans.drawable(c)
		fits = fits && small.width(credits[i]) <= room
	}
	credit := block{z: small, lines: credits, step: 31, colour: cWhite}
	foot := 588.0
	top := foot - 46
	if !fits {
		credit.lines = nil
		for _, c := range credits {
			credit.lines = append(credit.lines, small.wrap(c, wide)...)
		}
		top -= credit.height() + 6
	} else if len(credits) > 1 {
		top -= 8
	}
	start := top - where.height() - 4 - name.height()
	p.shade(int(math.Max(0, start-150)), 0.84)
	where.draw(p.canvas, left, name.draw(p.canvas, left, start)+4)
	p.site(left, foot, 32, host, cWhite)
	if fits {
		for i, c := range credit.lines {
			y := foot - credit.height()/2 + float64(i)*credit.step
			block{z: small, lines: []string{c}, step: credit.step, colour: cWhite}.draw(p.canvas, left+wide-small.width(c), y)
		}
	} else {
		credit.draw(p.canvas, left, top)
	}
	return nil
}

var pngOut = png.Encoder{CompressionLevel: png.DefaultCompression}

func (p *painter) png() ([]byte, error) {
	var b bytes.Buffer
	err := pngOut.Encode(&b, p.canvas)
	return b.Bytes(), err
}

// mostJPEG is the size a picture with a photo is kept under: WhatsApp leaves out one of more than about 300 KB.
const mostJPEG = 280_000

func (p *painter) jpeg() ([]byte, error) {
	var b bytes.Buffer
	for _, q := range []int{92, 84, 72, 60, 45} {
		b.Reset()
		if err := jpeg.Encode(&b, p.canvas, &jpeg.Options{Quality: q}); err != nil {
			return nil, err
		}
		if b.Len() <= mostJPEG {
			break
		}
	}
	return b.Bytes(), nil
}
