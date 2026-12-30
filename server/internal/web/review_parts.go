package web

import (
	"html/template"
	"strconv"
	"strings"
	"time"

	"interestingrocks/internal/hiding"
	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/webtext"
)

// What all the review pages are drawn with: one look, one bar of tabs and the same card, on the reports page (decision
// I-96) and on those of photos, comments, new places and data sources (decision I-98). A card says at a glance what it is
// about, who sent it and who can see it; what is out of the ordinary stays in sight and the rest is under Details.

// Fact is a line of a card's folded details.
type Fact struct{ Label, Value string }

// By is a card's line of icons: who sent it, which day, and where they were when that is known.
type By struct {
	Author, On, Day, Where string // On says what happened that day
	You, Near              bool   // the reviewer's own; Where is at the place
	Live                   *Pill
}

// Pill is a state in a word or two. Kind is its colour: on (people see it), wait (it waits for the reviewer) or off.
type Pill struct{ Kind, Icon, Word, Title string }

// ReviewTab is a tab of the bar on every review page.
type ReviewTab struct {
	URL, Label string
	On         bool // the page it is on
}

// SubTab is a tab within a page.
type SubTab = ReviewTab

// Waiting are what waits on each review page, for the numbers on the tabs, and which of the optional pages there are.
type Waiting struct {
	Reports, Suggestions, Photos, Flags, Places, Comments int
	PhotosOn, PlacesOn, CommentsOn                        bool
}

// Tabs is the bar on the page at url.
func (n Waiting) Tabs(url string) []ReviewTab {
	var tabs []ReviewTab
	add := func(shown bool, u, label string, n int) {
		if !shown {
			return
		}
		if n > 0 {
			label = webtext.Format("page.review.tab_count", "tab", label, "n", strconv.Itoa(n))
		}
		tabs = append(tabs, ReviewTab{URL: u, Label: label, On: u == url})
	}
	add(true, "/review", rt("to_queue"), n.Reports)
	add(n.PhotosOn, "/review/photos", pt("to_photos"), n.Photos)
	add(n.PhotosOn, "/review/flags", pt("to_flags"), n.Flags)
	add(n.CommentsOn, "/review/comments", ct("tab"), n.Comments)
	add(n.PlacesOn, "/review/places", plt("tab"), n.Places)
	add(true, "/review/suggestions", rt("to_suggestions"), n.Suggestions)
	return tabs
}

// UndoList is the reviewer's recent decisions on a page, each with its Undo.
type UndoList struct {
	Body, Action, CSRF, Back, Field string // Field names what Lines' Key is in the form
	Lines                           []UndoLine
}

// UndoLine is one of them.
type UndoLine struct{ Text, Key string }

// Sender is what a card says of the account it came from.
type Sender struct {
	JoinedAt, Reports int64
	You               bool // the reviewer's own account
}

func (s Sender) facts() []Fact {
	if s.You || s.JoinedAt == 0 {
		return nil
	}
	return []Fact{{rt("fact.joined"), dayOf(s.JoinedAt)}, {rt("fact.reports"), strconv.FormatInt(s.Reports, 10)}}
}

const cardDay = "2 Jan 2006"

// dayOf is the day of a time as a card shows it.
func dayOf(unix int64) string { return time.Unix(unix, 0).UTC().Format(cardDay) }

// dayWords is a day of a report (2026-12-30) as a card shows it.
func dayWords(day string) string {
	if d, err := time.Parse("2006-01-02", day); err == nil {
		return d.Format(cardDay)
	}
	return day
}

// liveNow is who can see a photo or comment that waits (decision I-92), and what its open reports say. flagWords turns a
// report's reason into words.
func liveNow(shown, hidden bool, open hiding.Open, flagWords func(string) string) (p *Pill, notices []string) {
	switch {
	case hidden:
		p = hiddenPill()
		notices = append(notices, rt("live.hidden"))
	case shown:
		p = &Pill{"on", "eye", rt("live.pill_shown"), rt("live.shown")}
	default:
		p = &Pill{"wait", "lock", rt("live.pill_waiting"), rt("live.waiting")}
	}
	if open.Count > 0 {
		words := make([]string, len(open.Reasons))
		for i, r := range open.Reasons {
			words[i] = flagWords(r)
		}
		notices = append(notices, webtext.Format(pluralKey("page.review.live.reports", open.Count), "n", strconv.Itoa(open.Count), "reasons", strings.Join(words, ", ")))
	}
	return p, notices
}

func hiddenPill() *Pill { return &Pill{"off", "lock", rt("live.pill_hidden"), ""} }

// PlaceHead is a place at the top of a card: its layer as our own data names and colours it, else as the phone said it.
type PlaceHead struct {
	Name, Layer string
	Color       template.CSS
}

func layerCSS(color string) template.CSS {
	if layerColour.MatchString(color) {
		return template.CSS(color)
	}
	return "#757e77"
}

func placeHead(name, layer string, r *placecheck.Result) PlaceHead {
	h := PlaceHead{Name: name, Layer: layer, Color: layerCSS("")}
	if r != nil && r.Place != nil {
		h.Name, h.Layer, h.Color = r.Name, r.Place.Layer.Name, layerCSS(r.Place.Layer.Color)
	}
	return h
}

// reviewCSS is the look of the review pages.
const reviewCSS = `:root{--bg:#f4f5f7;--card:#fff;--ink:#1b1b1b;--muted:#5b636b;--rule:#dde1e6;--edge:#6b737c;--go:#1d4f91;--on-go:#fff;--new:#e3f3e8;--new-ink:#14532d;--new-edge:#7cc096;--old:#eef0f3;--warn:#fff4d6;--warn-ink:#6b4700;--no:#a32619;--off:#fbe4e1}
@media (prefers-color-scheme:dark){:root{--bg:#14181d;--card:#1d232a;--ink:#eef0f2;--muted:#a9b2bb;--rule:#313a43;--edge:#7f8993;--go:#8fb8f0;--on-go:#10151a;--new:#17382a;--new-ink:#b5ebc9;--new-edge:#3f8a5f;--old:#2a323b;--warn:#3b3012;--warn-ink:#ffdf94;--no:#ff9d90;--off:#43211d}}
body{margin:0;padding:24px 16px;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:16px;line-height:1.5}
main{max-width:46rem;margin:0 auto}
h1{font-size:1.4rem;margin:0 0 .75rem}
h2{font-size:1rem;margin:2rem 0 .5rem}
h3{font-size:.85rem;margin:.75rem 0 .25rem}
p{margin:0 0 .5rem}
a{color:var(--go)}
.small{color:var(--muted);font-size:.85rem}
.hide{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.tabs{display:flex;flex-wrap:wrap;gap:.4rem;margin:0 0 1rem}
.tabs a{padding:.35rem .8rem;border:1px solid var(--rule);border-radius:99px;background:var(--card);font-size:.9rem;text-decoration:none}
.tabs a.on{background:var(--go);border-color:var(--go);color:var(--on-go);font-weight:600}
.tabs.sub{gap:1.25rem;border-bottom:1px solid var(--rule)}
.tabs.sub a{padding:.35rem 0;border:0;border-bottom:3px solid transparent;border-radius:0;background:none}
.tabs.sub a.on{border-color:var(--go);color:var(--ink)}
.visit{background:var(--card);border:1px solid var(--rule);border-radius:12px;padding:1.1rem 1.25rem;margin:0 0 1.25rem;overflow-wrap:anywhere;box-shadow:0 1px 3px rgba(0,0,0,.06)}
.top{display:flex;gap:1rem;align-items:flex-start;justify-content:space-between}
.top>:last-child:not(:first-child){flex:none}
.top h2{margin:.1rem 0 0;font-size:1.25rem;line-height:1.3}
.layer{display:flex;align-items:center;gap:.4rem;margin:0;color:var(--muted);font-size:.75rem;font-weight:600;letter-spacing:.06em;text-transform:uppercase}
.layer::before,.near b::before{content:"";flex:none;width:.65rem;height:.65rem;border-radius:50%;background:var(--c)}
.by{display:flex;flex-wrap:wrap;align-items:center;gap:.25rem 1.1rem;margin:.5rem 0 1rem;color:var(--muted);font-size:.9rem}
.by span{display:inline-flex;align-items:center;gap:.35rem}
.by code,.near code{color:var(--ink);font:600 .9rem ui-monospace,Menlo,Consolas,monospace}
.by .at{color:var(--new-ink)}
.you{padding:0 .5rem;border-radius:99px;background:var(--old);color:var(--ink);font-weight:600}
.pill{display:inline-flex;align-items:center;gap:.35rem;padding:.05rem .6rem;border-radius:99px;font-size:.85rem;font-weight:600}
.pill.on{background:var(--new);color:var(--new-ink)}.pill.wait{background:var(--warn);color:var(--warn-ink)}.pill.off{background:var(--off);color:var(--no)}
.thing{padding:1rem 0 0;margin:0 0 1rem;border-top:1px solid var(--rule)}
.kind{display:flex;flex-wrap:wrap;align-items:center;gap:.45rem;margin:0 0 .5rem;font-weight:600}.kind>.i{color:var(--muted)}
.swap{display:flex;flex-wrap:wrap;align-items:center;gap:.6rem}
.swap .to{display:inline-flex;align-items:center;gap:.6rem}.swap .old,.swap .new{padding:.45rem .85rem;border-radius:8px}
.swap .old{background:var(--old);color:var(--muted)}
.swap .none{background:none;border:1px dashed var(--edge);font-style:italic}
.swap .new{background:var(--new);color:var(--new-ink);border:1px solid var(--new-edge);font-size:1.1rem;font-weight:700}
.to>.i{color:var(--muted)}
.said{margin:.5rem 0 0}
.text{white-space:pre-line;margin:0 0 .75rem;padding:.6rem .9rem;border-radius:8px;background:var(--old)}
.notice{padding:.5rem .8rem;border-radius:8px;background:var(--warn);color:var(--warn-ink);font-weight:600}
.photo img{display:block;max-width:100%;max-height:75vh;width:auto;height:auto;margin:0 0 .75rem;border-radius:8px;background:var(--old)}
.near{margin:0 0 .75rem;padding:0;list-style:none;font-size:.9rem}
.near li{display:flex;flex-wrap:wrap;align-items:center;gap:.1rem .75rem;padding:.35rem 0;border-top:1px solid var(--rule)}
.near b{display:inline-flex;align-items:center;gap:.45rem}.near .far{margin-left:auto;color:var(--muted)}
.near .see{min-height:36px;padding:.1rem .7rem;font-size:.85rem}
.row{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem;align-items:center}
.main{margin:0}
.main button{flex:1 1 8rem;min-height:48px;font-size:1.05rem}.main .no{flex:0 1 9rem}
.act{display:flex;flex-wrap:wrap;gap:.6rem;align-items:flex-start}
.act>button{flex:1 1 11rem;min-height:48px;font-size:1.05rem}
.act details{flex:1 1 100%;margin:0}
.refuse{display:flex;flex:2 1 17rem;min-width:0;gap:.5rem}.refuse select{flex:1 1 0;width:0;min-width:0}.refuse button{min-height:48px;white-space:nowrap}
button{display:inline-flex;align-items:center;justify-content:center;gap:.4rem;font:inherit;font-weight:600;color:var(--on-go);background:var(--go);border:1px solid var(--go);border-radius:8px;padding:.4rem 1rem;min-height:44px;cursor:pointer}
button.quiet,button.no{background:none;border-color:var(--edge);color:var(--ink)}button.no{color:var(--no)}
button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
label{display:block;font-weight:600;margin:.5rem 0 .25rem}
textarea,input[type=text],select{font:inherit;width:100%;box-sizing:border-box;padding:.4rem;border:1px solid var(--edge);border-radius:6px;background:var(--card);color:var(--ink)}
textarea{min-height:4.5rem}
.two{display:flex;gap:.75rem}.two>div{flex:1}
.row label{margin:0}.row select,.row input[type=text]{width:auto;max-width:100%}
details{margin:.75rem 0 0}.check{margin:0 0 1rem}summary{width:fit-content;padding:.35rem 0;color:var(--muted);font-size:.9rem;font-weight:600;cursor:pointer}
dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:.3rem 1.25rem;margin:.25rem 0 1rem;font-size:.9rem}dt{color:var(--muted)}dd{margin:0}
.fixes{font-size:.9rem}.fixes ul{margin:0 0 1rem;padding-left:1.25rem}
.item{padding:.75rem 0;border-top:1px solid var(--rule)}
.done{display:flex;gap:1rem;align-items:center;justify-content:space-between;padding:.5rem 0;border-top:1px solid var(--rule);font-size:.9rem}.done p,.done form{margin:0}
.i{width:1.15em;height:1.15em;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;vertical-align:-.2em}
.see{flex:none;white-space:nowrap}
.pop{width:min(60rem,94vw);height:88vh;box-sizing:border-box;padding:0;border:1px solid #6b737c;border-radius:10px;background:#fff;color:#1b1b1b;overflow:hidden}
.pop:popover-open{display:flex;flex-direction:column}
.pop::backdrop{background:rgba(0,0,0,.55)}
.pop .bar{display:flex;gap:1rem;align-items:center;padding:.5rem .75rem;border-bottom:1px solid #c9ced4}
.pop .bar b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pop iframe{flex:1;width:100%;border:0}
@media (prefers-color-scheme:dark){.pop{background:#14181d;color:#eef0f2}.pop .bar{border-color:#3a434c}}
`

// reviewParts are the parts the pages share, each a template: the start of a page (its title), the two bars of tabs, the
// top of a card, its line of icons, its folded facts, Mute, the decisions to undo and the end of a page (the CSRF field).
const reviewParts = `{{define "start"}}<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.}}</title>
<style>
` + reviewCSS + `</style>
</head>
<body>
<main>
<h1>{{.}}</h1>
{{end}}
{{define "tabs"}}<nav class="tabs">{{range .}}<a href="{{.URL}}"{{if .On}} class="on" aria-current="page"{{end}}>{{.Label}}</a>{{end}}</nav>
{{end}}
{{define "subtabs"}}<nav class="tabs sub">{{range .}}<a href="{{.URL}}"{{if .On}} class="on" aria-current="page"{{end}}>{{.Label}}</a>{{end}}</nav>
{{end}}
{{define "pop"}}<button type="button" class="quiet see" popovertarget="{{.ID}}">{{icon "map"}}{{.See}}</button>
<div popover id="{{.ID}}" class="pop" role="dialog" aria-label="{{.Name}}">
<div class="bar"><b>{{.Name}}</b><a href="{{.URL}}" target="_blank" rel="noopener">{{.Tab}}</a><button type="button" class="quiet" popovertarget="{{.ID}}" popovertargetaction="hide">{{.Close}}</button></div>
<iframe src="{{.Framed}}" title="{{.Name}}" loading="lazy"></iframe>
</div>{{end}}
{{define "pill"}}<span class="pill {{.Kind}}"{{with .Title}} title="{{.}}"{{end}}>{{icon .Icon}}{{.Word}}</span>{{end}}
{{define "top"}}<div class="top"><div><p class="layer" style="--c:{{.Head.Color}}">{{.Head.Layer}}</p>
<h2>{{.Head.Name}}</h2></div>{{with .Pop}}<div>{{template "pop" .}}</div>{{end}}</div>
{{end}}
{{define "by"}}<p class="by">{{if .Author}}<span title="{{rt "fact.user"}}">{{icon "user"}}<span class="hide">{{rt "fact.user"}}</span><code>{{.Author}}</code>{{if .You}}<span class="you">{{rt "visit.you"}}</span>{{end}}</span>
{{end}}<span title="{{.On}}">{{icon "calendar"}}<span class="hide">{{.On}}</span>{{.Day}}</span>{{if .Where}}
<span{{if .Near}} class="at"{{end}}>{{icon "pin"}}{{.Where}}</span>{{end}}{{with .Live}}
{{template "pill" .}}{{end}}</p>
{{end}}
{{define "notices"}}{{range .}}<p class="notice">{{icon "alert"}} {{.}}</p>
{{end}}{{end}}
{{define "facts"}}<dl>{{range .}}<dt>{{.Label}}</dt><dd>{{.Value}}</dd>{{end}}</dl>
{{end}}
{{define "undo"}}{{if .Lines}}<h2>{{rt "recent"}}</h2>
{{with .Body}}<p class="small">{{.}}</p>
{{end}}{{$l := .}}{{range .Lines}}<div class="done">
<p>{{.Text}}</p>
<form method="post" action="{{$l.Action}}">
<input type="hidden" name="csrf" value="{{$l.CSRF}}">
<input type="hidden" name="back" value="{{$l.Back}}">
<input type="hidden" name="{{$l.Field}}" value="{{.Key}}">
<button type="submit" name="decision" value="undo" class="quiet">{{rt "undo"}}</button>
</form>
</div>
{{end}}{{end}}{{end}}
{{define "end"}}<form method="post" action="/review/signout" class="row">
<input type="hidden" name="csrf" value="{{.}}">
<button type="submit" class="quiet">{{rt "signout"}}</button>
</form>
</main>
</body>
</html>
{{end}}`

// reviewTemplate is a review page's template with the parts all of them share.
func reviewTemplate(name, page string) *template.Template {
	t := template.New(name).Funcs(template.FuncMap{"icon": icon, "rt": rt})
	template.Must(t.New("parts").Parse(reviewParts))
	return template.Must(t.Parse(page))
}
