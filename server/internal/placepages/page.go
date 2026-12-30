package placepages

import (
	"bytes"
	"fmt"
	"html/template"
	"math"
	"net/url"
	"regexp"
	"strings"

	"interestingrocks/internal/geograph"
	"interestingrocks/internal/webtext"
)

// ContentSecurityPolicy is the policy of these pages: the website's own fonts, badges and photos besides the inline
// style, and nothing else; no script at all. GeographPolicy also lets a photo on Geograph's servers be shown.
const (
	ContentSecurityPolicy = "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'" + policyRest
	GeographPolicy        = "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' " + geograph.Images + policyRest
	policyRest            = "; font-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"
)

// FramedQuery asks for a place's page as the review pages show it in a pop-up (web.PlacePop): only then may our own
// pages, and nobody else's, frame it, and its links open in a new tab.
const FramedQuery = "in=review"

// FramedPolicy is policy for the page in a pop-up.
func FramedPolicy(policy string) string {
	return strings.Replace(policy, "frame-ancestors 'none'", "frame-ancestors 'self'", 1)
}

// Framed is a place's page for a pop-up.
func Framed(body []byte) []byte {
	return bytes.Replace(body, []byte("<head>\n"), []byte("<head>\n<base target=\"_blank\">\n"), 1)
}

// shell is what every page of this package needs besides its own part.
type shell struct {
	PlayURL, IOSURL  string
	MapPath, MapText string
	Host             string // what people are told to look for: the address, which finds us, not the name, which does not
}

func (p *Pages) shell() shell {
	return shell{PlayURL: p.playURL, IOSURL: AppStoreURL, MapPath: "/map/", MapText: webtext.Get("page.place.missing_map"), Host: p.host}
}

type photoView struct {
	Src, Alt, Credit, Licence, LicenceURL string
	W, H                                  int
}

// geoView is a photo on Geograph: it leads the page when no visitor has sent one, else it stands under the description.
type geoView struct {
	Src, Page, Alt, Text string
	W, H                 int
	Lead                 bool
	Credit               template.HTML
}

type societyView struct{ From, Record, Data, URL, Short string }

type view struct {
	shell
	Title, Description, URL    string
	Image, ImageType, ImageAlt string
	Layer, Name, Where         string
	About, Note                string
	Facts                      []Fact
	OnlyApp                    bool
	Geograph                   string // the photo page, when the photo itself is not shown
	Geo                        *geoView
	Society                    *societyView
	Data                       string
	Photo                      *photoView
	Color                      template.CSS
	Outline, What              string
	PinX, PinY, MapW, MapH     int
}

var colourRE = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func (p *Pages) view(pl Place, ph *Photo, geo *geograph.Photo) view {
	v := view{
		shell: p.shell(), Title: pl.Title(), Description: pl.Description(), URL: p.publicURL + Path(pl.ID),
		Image: p.publicURL + PicturePath(pl.ID) + "?v=" + p.Version(pl, ph), ImageType: "image/png",
		ImageAlt: webtext.Format("page.place.card_alt", "name", pl.Name),
		Layer:    pl.eyebrow(), Name: pl.Name, Where: capital(pl.location()), About: pl.About, Note: pl.Note, Facts: pl.facts(), Geograph: pl.Geograph(),
		Color: "#a5442b", MapW: mapW, MapH: mapH,
	}
	v.What = webtext.Format("page.place.what_body", "n", count(pl.Total))
	if colourRE.MatchString(pl.Layer.Color) {
		v.Color = template.CSS(pl.Layer.Color)
	}
	// The website's map holds only the best-known places; the rest would open it on a line saying so.
	if pl.Tier == 1 {
		v.MapPath, v.MapText = "/map/#"+pl.ID, webtext.Get("page.place.map")
	} else {
		v.OnlyApp = true
		v.MapPath = fmt.Sprintf("https://www.openstreetmap.org/?mlat=%s&mlon=%s#map=16/%s/%s", url.QueryEscape(pl.lat()), url.QueryEscape(pl.lon()), pl.lat(), pl.lon())
		v.MapText = webtext.Get("page.place.map_osm")
	}
	if pl.Society() {
		revised := ""
		if m := revisedRE.FindStringSubmatch(pl.Layer.Attribution); m != nil {
			revised = m[1]
		}
		s := &societyView{URL: societyURL, Short: societyShort, From: webtext.Format("card.society.from", "society", societyName),
			Record: webtext.Format("card.society.record", "id", societyRecord(pl.ID)), Data: webtext.Format("card.society.data_undated", "society", societyName)}
		if revised != "" {
			s.Data = webtext.Format("card.society.data", "society", societyName, "date", revised)
		}
		v.Society = s
	} else if a := strings.TrimSpace(societyPartRE.ReplaceAllString(pl.Layer.Attribution, "")); a != "" {
		v.Data = webtext.Format("card.data", "attribution", a)
	}
	if ph != nil {
		v.ImageType = "image/jpeg"
		v.ImageAlt = webtext.Format("page.place.photo_alt", "name", pl.Name, "credit", clean(ph.Credit))
		before, _, _ := strings.Cut(ph.creditLine(), ph.licence())
		v.Photo = &photoView{Src: "/photos/" + ph.Key + "-d.jpg", Alt: v.ImageAlt, Credit: before, Licence: ph.licence(), LicenceURL: ph.LicenceURL(), W: ph.W, H: ph.H}
	}
	if geo != nil {
		title := geo.Title
		if title == "" {
			title = webtext.Get("page.place.geo_untitled")
		}
		v.Geograph = ""
		v.Geo = &geoView{Src: geo.Src, Page: geo.Page, W: geo.W, H: geo.H, Lead: ph == nil, Text: geo.Text,
			Alt: webtext.Format("page.place.photo_alt", "name", pl.Name, "credit", clean(geo.Artist)),
			Credit: linked("page.place.geo_credit", map[string]anchor{"title": {title, geo.Page}, "name": {clean(geo.Artist), ""},
				"licence": {geograph.Licence, geograph.LicenceURL}, "site": {geograph.Site, geo.Page}})}
		if geo.Text != "" {
			v.About = "" // the description on Geograph says what ours does, and more
		}
	}
	m := pageMap()
	x, y := m.frame.at(project(pl.Lat5, pl.Lon5))
	v.Outline, v.PinX, v.PinY = m.path, int(math.Round(x)), int(math.Round(y))
	return v
}

type anchor struct{ text, href string }

var holeRE = regexp.MustCompile(`\{(\w+)\}`)

// linked is a text of the catalogue with links in its places. Every text and address is escaped here.
func linked(key string, in map[string]anchor) template.HTML {
	text, at := webtext.Get(key), 0
	var b strings.Builder
	for _, m := range holeRE.FindAllStringSubmatchIndex(text, -1) {
		a := in[text[m[2]:m[3]]]
		b.WriteString(template.HTMLEscapeString(text[at:m[0]]))
		if a.href == "" {
			b.WriteString(template.HTMLEscapeString(a.text))
		} else {
			b.WriteString(`<a href="` + template.HTMLEscapeString(a.href) + `" rel="noopener">` + template.HTMLEscapeString(a.text) + `</a>`)
		}
		at = m[1]
	}
	b.WriteString(template.HTMLEscapeString(text[at:]))
	return template.HTML(b.String())
}

// The pages. The look is the website's (site/app/assets/site.css), cut to what these pages use; the colours are the
// app's tokens (mobile/app/assets/tokens.json), which a test compares. The fonts, the logo and the badges are the
// website's own files on the same address. No script.
var tpl = template.Must(template.New("").Funcs(template.FuncMap{"t": webtext.Get}).Parse(`
{{define "head"}}<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#a5442b">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/fonts/fonts.css">
<style>
:root{color-scheme:light;--bg:#eceeea;--panel:#f7f8f5;--ink:#1d2320;--muted:#5d665f;--rule:#d3d8d0;--edge:#757e77;--sand:#a5442b;--on-sand:#ffffff;
--serif:"Newsreader",Georgia,"Times New Roman",serif;--sans:"IBM Plex Sans",system-ui,sans-serif;--mono:"IBM Plex Mono",ui-monospace,Menlo,monospace;--pad:20px}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#151917;--panel:#1c211e;--ink:#e3e7e1;--muted:#9aa49c;--rule:#2e3631;--edge:#7d877f;--sand:#e07a5c;--on-sand:#151917}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:1rem/1.6 var(--sans)}
a{color:var(--sand)}
:focus-visible{outline:2px solid var(--sand);outline-offset:2px}
h1,h2{font-family:var(--serif);font-weight:600;letter-spacing:-.01em;line-height:1.15;margin:0;text-wrap:balance;overflow-wrap:anywhere}
p{margin:0 0 1em}
.wrap{max-width:60rem;margin:0 auto;padding:0 var(--pad)}
.skip{position:absolute;left:8px;top:0;transform:translateY(-120%);z-index:9;padding:10px 14px;background:var(--ink);color:var(--bg);border-radius:5px}
.skip:focus{transform:translateY(8px)}
.site-header{border-bottom:1px solid var(--rule)}
.site-header .wrap{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 12px;min-height:60px}
.brand{display:inline-flex;align-items:center;gap:10px;color:var(--ink);text-decoration:none;font:600 1.35rem/1.2 var(--serif);min-height:44px}
.site-header nav{display:flex;gap:4px}
.site-header nav a{display:inline-flex;align-items:center;min-height:44px;padding:4px 12px;border-radius:5px;color:var(--ink);text-decoration:none;font-weight:500;font-size:.95rem}
.site-header nav a:first-child{border:1px solid var(--edge)}
.site-header nav a:hover{background:var(--panel)}
main{padding:28px 0 48px}
.place{background:var(--panel);border:1px solid var(--rule);border-radius:10px;overflow:hidden}
figure{margin:0}
figure img{display:block;width:100%;height:auto;max-height:60vh;object-fit:contain;background:#111}
figcaption{padding:8px 24px;font-size:.8125rem;color:var(--muted);border-bottom:1px solid var(--rule)}
figcaption a{color:inherit}
figure.geo a.pic{display:block;background:#111}
figure.geo.more{margin:20px 0 0;border:1px solid var(--rule);border-radius:8px;overflow:hidden;max-width:26rem}
figure.geo.more figcaption{border:0;padding:8px 12px}
.told{margin:20px 0 0;padding:14px 16px;border-radius:8px;background:var(--bg);max-width:62ch}
.told h2{font:600 .95rem/1.4 var(--sans);letter-spacing:0;margin:0 0 6px}
.told p{margin:0;font-size:.95rem;white-space:pre-line;overflow-wrap:anywhere}
.in{padding:24px;display:grid;gap:8px 32px;grid-template-columns:minmax(0,1fr)}
.eyebrow{display:flex;align-items:center;gap:8px;margin:0 0 8px;font-size:.75rem;line-height:1.35;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.eyebrow::before{content:"";flex:none;width:10px;height:10px;border-radius:50%;background:var(--c)}
h1{font-size:clamp(1.75rem,5.5vw,2.6rem)}
.where{margin:8px 0 0;color:var(--muted);font-size:1.0625rem}
.about{margin:16px 0 0;max-width:62ch;overflow-wrap:anywhere}
.note{margin:10px 0 0;max-width:62ch;font-size:.9rem;color:var(--muted);overflow-wrap:anywhere}
.go{margin:20px 0 0;display:flex;flex-wrap:wrap;gap:8px 20px;align-items:center}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:10px 22px;border-radius:8px;background:var(--sand);color:var(--on-sand);text-decoration:none;font-weight:600;text-align:center}
.btn:hover{background:var(--ink);color:var(--bg)}
.only{margin:10px 0 0;font-size:.875rem;color:var(--muted);max-width:52ch}
.where-map{align-self:start;justify-self:center;width:min(60%,190px)}
.where-map svg{display:block;width:100%;height:auto;overflow:visible}
.land{fill:var(--rule)}
.halo{fill:var(--c);opacity:.25}
.ring{fill:#fff}
.dot{fill:var(--c)}
dl{margin:22px 0 0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 18px;align-items:baseline;font-size:.9rem}
dt{color:var(--muted)}
dd{margin:0;overflow-wrap:anywhere}
dd a{color:var(--ink)}
.mono{font-family:var(--mono);font-size:.85rem}
.data{margin:18px 0 0;font-size:.8125rem;color:var(--muted);max-width:62ch}
.society{margin:18px 0 0;display:flex;gap:12px;align-items:flex-start;padding:10px 12px;border:1px solid var(--rule);border-radius:8px;max-width:62ch}
.society .logo{flex:none;display:block;background:#fff;padding:3px;border-radius:4px;line-height:0}
.society>div{min-width:0;overflow-wrap:anywhere}
.society p{margin:0 0 4px;font-size:.875rem}
.society .small{font-size:.8125rem;color:var(--muted);margin:0}
.society .small a{color:inherit}
.what{margin:32px 0 0;text-align:center}
.what h2{font-size:1.6rem;margin-bottom:10px}
.what p{max-width:40em;margin:0 auto 20px;color:var(--muted)}
.badges{display:flex;flex-wrap:wrap;gap:14px;justify-content:center}
.badges a{display:block;line-height:0;border-radius:8px}
.badges img{display:block;height:56px;width:auto}
.lone{text-align:center;padding:56px 0 64px}
.lone h1{margin-bottom:12px}
.lone p{color:var(--muted)}
.site-footer{border-top:1px solid var(--rule);padding:20px 0 32px;font-size:.9rem;color:var(--muted)}
.site-footer p{margin:8px 0 0;font-size:.8125rem;max-width:60em}
.site-footer nav{display:flex;flex-wrap:wrap;gap:0 20px}
.site-footer nav a{display:inline-flex;align-items:center;min-height:44px;color:var(--ink)}
@media (min-width:44em){.in{grid-template-columns:minmax(0,1fr) 220px}.where-map{width:220px;grid-column:2;grid-row:1}}
@media (max-width:30em){:root{--pad:16px}main{padding-top:16px}.in{padding:18px}figcaption{padding:8px 18px}.badges img{height:48px}.badges{gap:12px}.brand{font-size:1.15rem}}
@media (max-width:20em){dl{grid-template-columns:minmax(0,1fr);gap:0}dd{margin:0 0 8px}}
</style>{{end}}

{{define "top"}}<a class="skip" href="#main">{{t "page.place.skip"}}</a>
<header class="site-header"><div class="wrap">
<a class="brand" href="/"><img src="/images/logo-mark.png" width="30" height="30" alt=""> <span>{{.Host}}</span></a>
<nav aria-label="{{t "page.place.nav"}}"><a href="/map/">{{t "page.place.nav_map"}}</a><a href="/credits/">{{t "page.place.nav_credits"}}</a></nav>
</div></header>{{end}}

{{define "badges"}}<div class="badges">
<a href="{{.IOSURL}}" rel="noopener"><img src="/images/badge-app-store.svg" alt="{{t "page.place.get_apple"}}" width="120" height="40"></a>
<a href="{{.PlayURL}}" rel="noopener"><img src="/images/badge-google-play.png" alt="{{t "page.place.get_google"}}" width="564" height="168"></a>
</div>{{end}}

{{define "foot"}}<footer class="site-footer"><div class="wrap">
<nav aria-label="{{t "page.place.foot_nav"}}"><a href="/map/">{{t "page.place.nav_map"}}</a><a href="/credits/">{{t "page.place.foot_credits"}}</a><a href="/support/">{{t "page.place.foot_support"}}</a><a href="/privacy">{{t "page.place.foot_privacy"}}</a></nav>
</div></footer>{{end}}

{{define "geo"}}<a class="pic" href="{{.Page}}" rel="noopener"><img src="{{.Src}}" alt="{{.Alt}}"{{if .W}} width="{{.W}}" height="{{.H}}"{{end}} referrerpolicy="origin" crossorigin="anonymous" style="image-orientation:none"></a><figcaption>{{.Credit}}</figcaption>{{end}}

{{define "place"}}<!DOCTYPE html>
<html lang="en-GB">
<head>
<title>{{.Title}} · {{.Host}}</title>
<meta name="description" content="{{.Description}}">
<link rel="canonical" href="{{.URL}}">
<meta property="og:site_name" content="{{.Host}}">
<meta property="og:type" content="website">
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
<meta name="twitter:title" content="{{.Title}}">
<meta name="twitter:description" content="{{.Description}}">
<meta name="twitter:image" content="{{.Image}}">
<meta name="twitter:image:alt" content="{{.ImageAlt}}">
{{template "head" .}}
</head>
<body>
{{template "top" .}}
<main id="main"><div class="wrap">
<article class="place" style="--c:{{.Color}}">
{{with .Photo}}<figure><img src="{{.Src}}" alt="{{.Alt}}" width="{{.W}}" height="{{.H}}"><figcaption>{{.Credit}}{{if .LicenceURL}}<a href="{{.LicenceURL}}" rel="license noopener">{{.Licence}}</a>{{else}}{{.Licence}}{{end}}</figcaption></figure>
{{end}}{{with .Geo}}{{if .Lead}}<figure class="geo">{{template "geo" .}}</figure>
{{end}}{{end}}<div class="in">
<div>
<p class="eyebrow">{{.Layer}}</p>
<h1>{{.Name}}</h1>
{{with .Where}}<p class="where">{{.}}</p>
{{end}}{{with .About}}<p class="about">{{.}}</p>
{{end}}{{with .Note}}<p class="note">{{.}}</p>
{{end}}<div class="go"><a class="btn" href="{{.MapPath}}">{{.MapText}}</a>{{with .Geograph}} <a href="{{.}}" rel="noopener">{{t "page.place.geograph"}}</a>{{end}}</div>
{{with .Geo}}{{if not .Lead}}<figure class="geo more">{{template "geo" .}}</figure>
{{end}}{{with .Text}}<section class="told" aria-labelledby="told-h"><h2 id="told-h">{{t "page.place.geo_text"}}</h2><p>{{.}}</p></section>
{{end}}{{end}}{{if .OnlyApp}}<p class="only">{{t "page.place.only_app"}}</p>
{{end}}<dl>
{{range .Facts}}<dt>{{.Label}}</dt><dd{{if .Mono}} class="mono"{{end}}>{{.Value}}{{range $i, $l := .Links}}{{if $i}}, {{end}}{{if $l.Href}}<a href="{{$l.Href}}" rel="noopener">{{$l.Text}}</a>{{else}}{{$l.Text}}{{end}}{{end}}</dd>
{{end}}</dl>
{{with .Society}}<aside class="society"><a class="logo" href="{{.URL}}" rel="noopener"><img src="/images/milestone-society-logo.png" alt="The Milestone Society" width="26" height="38"></a><div><p><strong>{{.From}}</strong>. {{.Record}}.</p><p class="small">{{.Data}} <a href="{{.URL}}" rel="noopener">{{.Short}}</a></p></div></aside>
{{end}}{{with .Data}}<p class="data">{{.}}</p>
{{end}}</div>
<div class="where-map"><svg viewBox="0 0 {{.MapW}} {{.MapH}}" role="img" aria-label="{{t "page.place.map_alt"}}"><path class="land" d="{{.Outline}}"/><circle class="halo" cx="{{.PinX}}" cy="{{.PinY}}" r="30"/><circle class="ring" cx="{{.PinX}}" cy="{{.PinY}}" r="15"/><circle class="dot" cx="{{.PinX}}" cy="{{.PinY}}" r="11"/></svg></div>
</div>
</article>
<section class="what" aria-labelledby="what-h">
<h2 id="what-h">{{t "page.place.what_head"}}</h2>
<p>{{.What}}</p>
{{template "badges" .}}
</section>
</div></main>
{{template "foot" .}}
</body>
</html>
{{end}}

{{define "missing"}}<!DOCTYPE html>
<html lang="en-GB">
<head>
<title>{{t "page.place.missing_title"}} · {{.Host}}</title>
<meta name="robots" content="noindex">
{{template "head" .}}
</head>
<body>
{{template "top" .}}
<main id="main"><div class="wrap"><div class="lone">
<h1>{{t "page.place.missing_title"}}</h1>
<p>{{t "page.place.missing_body"}}</p>
<a class="btn" href="{{.MapPath}}">{{.MapText}}</a>
</div></div></main>
{{template "foot" .}}
</body>
</html>
{{end}}

{{define "busy"}}<!DOCTYPE html>
<html lang="en-GB">
<head>
<title>{{t "page.place.busy_title"}} · {{.Host}}</title>
<meta name="robots" content="noindex">
{{template "head" .}}
</head>
<body>
{{template "top" .}}
<main id="main"><div class="wrap"><div class="lone">
<h1>{{t "page.place.busy_title"}}</h1>
<p>{{t "page.place.busy_body"}}</p>
<a class="btn" href="{{.MapPath}}">{{.MapText}}</a>
</div></div></main>
{{template "foot" .}}
</body>
</html>
{{end}}
`))
