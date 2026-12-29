package placepages

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"html/template"
	"image"
	"math"
	"strings"
	"time"

	"golang.org/x/image/draw"

	"interestingrocks/internal/photo"
	"interestingrocks/internal/webtext"
)

// Visit is one person's visit to a place, as they chose to share it: their photo first, their words, the day and the name
// they go by. It is a share of the visit, not of the place (Edward, 28 December 2026).
type Visit struct {
	Key   string // the random part of its address, which only those given the link know
	Day   string // YYYY-MM-DD
	Who   string // the name they chose to be credited with, or empty
	Words string // their comment, or empty
	// What condition they found the place in and what it needs, as codes of a report (reports.Conditions, reports.Needs).
	Condition string
	Needs     []string
	Photo     *Photo // nil for none
}

// VisitPath is the address of a shared visit, VisitPhotoPath and VisitPicturePath those of its photo and its preview.
func VisitPath(key string) string        { return "/visit/" + key }
func VisitPhotoPath(key string) string   { return VisitPath(key) + "/photo.jpg" }
func VisitPicturePath(key string) string { return VisitPath(key) + "/preview.jpg" }

func (v Visit) day() string {
	d, err := time.Parse("2006-01-02", v.Day)
	if err != nil {
		return ""
	}
	return d.Format("2 January 2006")
}

// lead is the line above the place's name, which it runs on into: "Ada L. visited".
func (v Visit) lead() string {
	if who := clean(v.Who); who != "" {
		return webtext.Format("page.visit.who", "name", who)
	}
	return webtext.Get("page.visit.visited")
}

func (v Visit) title(pl Place) string { return v.lead() + " " + pl.Name }

func (v Visit) description(pl Place) string {
	var parts []string
	if w := clean(v.Words); w != "" {
		parts = append(parts, "“"+shorten(w, 140)+"”")
	}
	at := v.day()
	if where := pl.location(); where != "" {
		at = capital(where) + ", " + at
	}
	return strings.Join(append(parts, at+".", webtext.Get("page.visit.og_site")), " ")
}

// state is the condition line under the person's words, in the app's own words: "Condition: fair · Overgrown". "Can't tell" and
// "Something else" tell a reader nothing: the server has no words for them, and they are left out.
func (v Visit) state() string {
	var parts []string
	if label, ok := webtext.Lookup("log.cond." + v.Condition); ok {
		parts = append(parts, webtext.Format("page.visit.condition", "condition", strings.ToLower(label)))
	}
	for _, n := range v.Needs {
		if label, ok := webtext.Lookup("log.needs." + n); ok {
			parts = append(parts, label)
		}
	}
	return strings.Join(parts, " · ")
}

type visitView struct {
	view
	Lead, When, Who, Words, State string
	PlaceURL                      string
	Portrait                      bool
}

// RenderVisit writes the page of a shared visit.
func (p *Pages) RenderVisit(pl Place, v Visit) ([]byte, error) {
	o := visitView{view: p.view(pl, nil, nil), Lead: v.lead(), When: v.day(), Who: clean(v.Who), Words: strings.TrimSpace(v.Words), State: v.state(), PlaceURL: Path(pl.ID)}
	o.Title, o.Description, o.URL = v.title(pl), v.description(pl), p.publicURL+VisitPath(v.Key)
	o.Image, o.ImageType, o.ImageAlt = p.publicURL+VisitPicturePath(v.Key)+"?v="+p.VisitVersion(pl, v), "image/png", o.Title
	if ph := v.Photo; ph != nil {
		o.ImageType = "image/jpeg"
		before, _, _ := strings.Cut(ph.creditLine(), ph.licence())
		o.Photo = &photoView{Src: VisitPhotoPath(v.Key), Alt: webtext.Format("page.place.photo_alt", "name", pl.Name, "credit", clean(ph.Credit)),
			Credit: before, Licence: ph.licence(), LicenceURL: ph.LicenceURL(), W: ph.W, H: ph.H}
		o.Portrait = ph.H > ph.W
	}
	return execute("visit", o)
}

// VisitVersion names what the page and the preview of a shared visit show, the photo's key included.
func (p *Pages) VisitVersion(pl Place, v Visit) string {
	h := sha256.New()
	fmt.Fprintf(h, "visit 2\n%s\n%s\n%s\n%s\n", p.Version(pl, v.Photo), v.Day, v.Who, v.Words)
	return hex.EncodeToString(h.Sum(nil))[:12]
}

// VisitPicture draws the preview of a shared visit: the person's photo, large, with whose visit it was beside it or, for a
// photo wider than it is tall, over its foot. With no photo it is the place's own card. Errors as Picture.
func (p *Pages) VisitPicture(ctx context.Context, pl Place, v Visit) ([]byte, string, error) {
	// The version is short, and a person chooses the words that go into it: the visit's own key in front keeps one made to
	// come out the same as another page's from standing in for that page's picture.
	return p.drawn(ctx, "visit "+v.Key+" "+p.VisitVersion(pl, v), pl, v.Photo != nil, func(z *painter) error { return z.visit(ctx, pl, v, p.host) })
}

// RenderNoVisit is the page for an address no visit is shared at.
func (p *Pages) RenderNoVisit() ([]byte, error) { return execute("novisit", p.shell()) }

// The part of the picture the photo has when it stands beside the words. The words are large and dark: Facebook shrinks the
// picture to about 680 px and packs it again, which blurs small grey letters (Edward, 28 December 2026).
const visitPhotoW = 640

func (p *painter) visit(ctx context.Context, pl Place, v Visit, host string) error {
	ph := v.Photo
	f, err := ph.Open()
	if err != nil {
		return err
	}
	defer f.Close()
	if float64(ph.W) > 1.25*float64(ph.H) {
		return p.visitWide(ctx, pl, v, host)
	}
	img, err := photo.Cover(ctx, f, visitPhotoW, PictureH)
	if err != nil {
		return err
	}
	draw.Draw(p.canvas, p.canvas.Rect, image.NewUniform(cPanel), image.Point{}, draw.Src)
	draw.Draw(p.canvas, image.Rect(0, 0, visitPhotoW, PictureH), img, image.Point{}, draw.Src)

	const left = visitPhotoW + 40.0
	const wide = PictureW - left - 32
	lead := p.sansAt(39)
	leads := block{z: lead, lines: atMost(lead.wrap(p.sans.drawable(v.lead()), wide), 2), step: 48, colour: cInk}
	name := p.name(pl, wide, []struct{ size, lines float64 }{{74, 2}, {68, 3}, {60, 4}, {52, 5}, {44, 6}})
	name.colour = cInk
	small := p.sansAt(37)
	var under []string
	if at := capital(pl.location()); at != "" {
		under = append(under, atMost(small.wrap(p.sans.drawable(at), wide), 2)...)
	}
	under = append(under, v.day())
	where := block{z: small, lines: under, step: 48, colour: cInk}

	const bottom = 572.0
	p.site(left, bottom, 38, host, cSand)
	top, room := 36.0, bottom-56-36
	at := top + math.Max(0, (room-leads.height()-8-name.height()-16-where.height())/2)
	where.draw(p.canvas, left, name.draw(p.canvas, left, leads.draw(p.canvas, left, at)+8)+16)
	return nil
}

// visitWide is the same for a photo wider than it is tall: the whole picture is the photo.
func (p *painter) visitWide(ctx context.Context, pl Place, v Visit, host string) error {
	f, err := v.Photo.Open()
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
	at := v.day()
	if l := pl.location(); l != "" {
		at = capital(l) + ", " + at
	}
	lead := block{z: z, lines: []string{z.cut(p.sans.drawable(v.lead()), wide)}, step: 40, colour: cWhite}
	where := block{z: z, lines: []string{z.cut(p.sans.drawable(at), wide)}, step: 42, colour: cWhite}
	const foot = 588.0
	start := foot - 46 - where.height() - 4 - name.height() - lead.height()
	p.shade(int(math.Max(0, start-150)), 0.84)
	where.draw(p.canvas, left, name.draw(p.canvas, left, lead.draw(p.canvas, left, start))+4)
	p.site(left, foot, 32, host, cWhite)
	return nil
}

func init() {
	template.Must(tpl.New("visits").Parse(`
{{define "visit"}}<!DOCTYPE html>
<html lang="en-GB">
<head>
<title>{{.Title}} · {{.Host}}</title>
<meta name="description" content="{{.Description}}">
<meta name="robots" content="noindex">
<meta property="og:site_name" content="{{.Host}}">
<meta property="og:type" content="article">
<meta property="og:locale" content="en_GB">
<meta property="og:title" content="{{.Title}}">
<meta property="og:description" content="{{.Description}}">
<meta property="og:url" content="{{.URL}}">
<meta property="og:image" content="{{.Image}}">
<meta property="og:image:type" content="{{.ImageType}}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{{.ImageAlt}}">
<meta name="twitter:card" content="summary_large_image">
{{template "head" .}}
<style>
.visit{background:var(--panel);border:1px solid var(--rule);border-radius:10px;overflow:hidden}
.visit figure{background:#14170f}
.visit figure img{width:100%;height:auto;max-height:none;object-fit:cover}
.visit figcaption{background:var(--panel);border:0;padding:8px 24px 0}
.said{padding:20px 24px 26px}
.lead{margin:0 0 2px;font-size:1.125rem;color:var(--muted)}
.said h1{font-size:clamp(2rem,6.5vw,2.9rem)}
.when{margin:8px 0 0;font-size:1.0625rem;color:var(--muted)}
blockquote{margin:20px 0 0;padding:0 0 0 16px;border-left:3px solid var(--sand);font:500 1.3rem/1.45 var(--serif);white-space:pre-line;overflow-wrap:anywhere}
.state{margin:14px 0 0;font-size:.9375rem;color:var(--muted)}
.said .go{margin-top:22px}
.of{margin:28px 0 0}
.of .in{padding:22px 24px}
.of h2{font-size:1.35rem;margin-bottom:6px}
@media (min-width:56em){
.visit.side{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr)}
.visit.side figure{display:flex;flex-direction:column}
.visit.side figure img{flex:1;min-height:0;max-height:78vh}
.visit.side figcaption{padding:8px 16px;background:#14170f;color:#cfd5cc}
.said{padding:40px 40px 36px;align-self:center}}
@media (max-width:30em){main{padding-top:0}.visit{margin:0 -16px;border-width:0 0 1px;border-radius:0}.said{padding:16px 18px 24px}.visit figcaption{padding:8px 18px 0}}
</style>
</head>
<body>
{{template "top" .}}
<main id="main"><div class="wrap">
<article class="visit{{if .Portrait}} side{{end}}">
{{with .Photo}}<figure><img src="{{.Src}}" alt="{{.Alt}}" width="{{.W}}" height="{{.H}}"><figcaption>{{.Credit}}{{if .LicenceURL}}<a href="{{.LicenceURL}}" rel="license noopener">{{.Licence}}</a>{{else}}{{.Licence}}{{end}}</figcaption></figure>
{{end}}<div class="said">
<p class="lead">{{.Lead}}</p>
<h1>{{.Name}}</h1>
<p class="when">{{with .Where}}{{.}} · {{end}}{{.When}}</p>
{{with .Words}}<blockquote>{{.}}</blockquote>
{{end}}{{with .State}}<p class="state">{{.}}</p>
{{end}}<div class="go"><a class="btn" href="{{.MapPath}}">{{.MapText}}</a> <a href="{{.PlaceURL}}">{{t "page.visit.place"}}</a></div>
</div>
</article>
<section class="what" aria-labelledby="what-h">
<h2 id="what-h">{{t "page.visit.what_head"}}</h2>
<p>{{.What}}</p>
{{template "badges" .}}
</section>
</div></main>
{{template "foot" .}}
</body>
</html>
{{end}}

{{define "novisit"}}<!DOCTYPE html>
<html lang="en-GB">
<head>
<title>{{t "page.visit.missing_title"}} · {{.Host}}</title>
<meta name="robots" content="noindex">
{{template "head" .}}
</head>
<body>
{{template "top" .}}
<main id="main"><div class="wrap"><div class="lone">
<h1>{{t "page.visit.missing_title"}}</h1>
<p>{{t "page.visit.missing_body"}}</p>
<a class="btn" href="{{.MapPath}}">{{.MapText}}</a>
</div></div></main>
{{template "foot" .}}
</body>
</html>
{{end}}
`))
}
