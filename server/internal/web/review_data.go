package web

import (
	"fmt"
	"html/template"
	"net/http"
	"strconv"

	"interestingrocks/internal/datareview"
	"interestingrocks/internal/webtext"
)

// The page of data changes the weekly source check kept back for the owner (/review/data, decision I-93): one card for
// each change, or for each group of changes held back for the same reason, with Yes and No, the suggested one first.
// Answered ones fold away under Answered, where the answer can be changed. No script. Everything an item says but its
// key, version, kind and layer came from outside: html/template escapes it, and only an https address checked by
// datareview.GoodURL becomes a link. Every word comes from webtext (page.review.data.*).

func dt(key string) string { return webtext.Get("page.review.data." + key) }

// DataButton is one answer button.
type DataButton struct {
	Value, Label string
	Main         bool // the suggested one: first and prominent
}

// DataLink is a link to a map or to the source.
type DataLink struct{ Href, Label string }

// DataCard is one change, or one group of changes, as the page shows it.
type DataCard struct {
	Layer, Name, NowCalled, Why, Suggestion string
	Moved                                   string
	Links                                   []DataLink
	Members                                 []string // a group's names
	More                                    string   // "and 12 more"
	Yes, No                                 string   // what each answer does
	Said                                    string   // on an answered card: what he said and when
	Buttons                                 []DataButton
	// The form: a single change names its key and version; a group its name, the digest of what the card listed, and
	// which part of the page it was in.
	Key, Version, Group, Digest, Set string
	CSRF                             string
}

// DataPage is the whole page.
type DataPage struct {
	CSRF, Notice, Intro, Empty, AnsweredHead string
	Open, Answered                           []DataCard
	T                                        map[string]string
}

// DataTab is the words of the tab of this page, with the count of what waits, or "" while there is nothing to show.
func DataTab(items []datareview.Held) string {
	if len(items) == 0 {
		return ""
	}
	if n := datareview.Open(items); n > 0 {
		return webtext.Format("page.review.tab_count", "tab", dt("tab"), "n", strconv.Itoa(n))
	}
	return dt("tab")
}

// DataDone are the result codes of the form, the only values the redirect after it may carry.
var DataDone = []string{"yes", "no", "stale", "error"}

// groupShown is the most names a group card lists.
const groupShown = 30

func mapLink(ll *[2]float64, label string) DataLink {
	lat, lon := strconv.FormatFloat(ll[0], 'f', 6, 64), strconv.FormatFloat(ll[1], 'f', 6, 64)
	return DataLink{Href: "https://www.openstreetmap.org/?mlat=" + lat + "&mlon=" + lon + "#map=17/" + lat + "/" + lon, Label: label}
}

func buttons(suggested, current string) []DataButton {
	yes := DataButton{Value: "yes", Label: dt("yes"), Main: suggested == "yes"}
	no := DataButton{Value: "no", Label: dt("no"), Main: suggested == "no"}
	switch {
	case current == "yes":
		return []DataButton{{Value: "no", Label: dt("change_no")}}
	case current == "no":
		return []DataButton{{Value: "yes", Label: dt("change_yes")}}
	case suggested == "no":
		return []DataButton{no, yes}
	}
	return []DataButton{yes, no}
}

func said(h datareview.Held) string {
	return webtext.Format("page.review.data.said_"+h.Answer, "day", h.At.UTC().Format("2 January"))
}

func layerOf(it datareview.Item) string {
	if it.LayerName != "" {
		return it.LayerName
	}
	return it.Layer
}

func nameOf(it datareview.Item) string {
	switch {
	case it.Name != "":
		return it.Name
	case it.Kind == "layer":
		return webtext.Format("page.review.data.whole_layer", "layer", layerOf(it))
	case it.ID != "":
		return it.ID
	}
	return dt("no_name")
}

func singleCard(h datareview.Held) DataCard {
	c := DataCard{Layer: layerOf(h.Item), Name: nameOf(h.Item), Why: h.Why, Key: h.Key, Version: h.Version,
		Yes: dt("yes_" + h.Kind), No: dt("no_does")}
	if h.Now != "" {
		c.NowCalled = webtext.Format("page.review.data.now_called", "name", h.Now)
	}
	if h.Suggestion != "" {
		c.Suggestion = webtext.Format("page.review.data.suggestion", "suggestion", h.Suggestion)
	}
	if h.LL != nil && h.LLNow != nil {
		if h.DistanceM != nil {
			c.Moved = webtext.Format("page.review.data.moved", "m", strconv.FormatFloat(*h.DistanceM, 'f', 0, 64))
		} else {
			c.Moved = dt("moved_some")
		}
		c.Links = append(c.Links, mapLink(h.LL, dt("map_was")), mapLink(h.LLNow, dt("map_now")))
	} else if h.LL != nil {
		c.Links = append(c.Links, mapLink(h.LL, dt("map")))
	}
	if datareview.GoodURL(h.URL) {
		c.Links = append(c.Links, DataLink{Href: h.URL, Label: dt("source")})
	}
	if h.Answer != "" {
		c.Said = said(h)
	}
	c.Buttons = buttons(h.Suggested, h.Answer)
	return c
}

func groupCard(group string, members []datareview.Held, answered bool) DataCard {
	n := strconv.Itoa(len(members))
	c := DataCard{Name: webtext.Format("page.review.data.group_head", "n", n), Why: group, Group: group,
		Digest: datareview.Digest(members), Set: "open",
		Yes: webtext.Format("page.review.data.group_yes", "n", n), No: dt("group_no")}
	layers := map[string]bool{}
	suggested := members[0].Suggested
	for i, h := range members {
		layers[layerOf(h.Item)] = true
		if h.Suggested != suggested {
			suggested = ""
		}
		if i < groupShown {
			name := nameOf(h.Item)
			if h.Now != "" {
				name = webtext.Format("page.review.data.member_now", "name", name, "now", h.Now)
			}
			c.Members = append(c.Members, name)
		}
	}
	if len(layers) == 1 {
		c.Layer = layerOf(members[0].Item)
	}
	if len(members) > groupShown {
		c.More = webtext.Format("page.review.data.more", "n", strconv.Itoa(len(members)-groupShown))
	}
	if s := members[0].Suggestion; s != "" {
		same := true
		for _, h := range members {
			same = same && h.Suggestion == s
		}
		if same {
			c.Suggestion = webtext.Format("page.review.data.suggestion", "suggestion", s)
		}
	}
	current := ""
	if answered {
		c.Set = "answered"
		current = members[0].Answer
		for _, h := range members {
			if h.Answer != current {
				current = "mixed"
			}
		}
		if current == "mixed" {
			c.Said = dt("said_mixed")
			c.Buttons = []DataButton{{Value: "yes", Label: dt("all_yes")}, {Value: "no", Label: dt("all_no")}}
			return c
		}
		c.Said = said(members[0])
	}
	c.Buttons = buttons(suggested, current)
	return c
}

// cards turns one part of the page (open or answered) into cards in the list's order, a group where its first member is.
func cards(items []datareview.Held, answered bool) []DataCard {
	var out []DataCard
	done := map[string]bool{}
	for _, h := range items {
		if (h.Answer != "") != answered {
			continue
		}
		if h.Group == "" {
			out = append(out, singleCard(h))
			continue
		}
		if done[h.Group] {
			continue
		}
		done[h.Group] = true
		members := datareview.GroupMembers(items, h.Group, answered)
		if len(members) == 1 {
			c := singleCard(h) // a group of one is answered as itself
			out = append(out, c)
			continue
		}
		out = append(out, groupCard(h.Group, members, answered))
	}
	return out
}

// BuildDataPage turns the list into the page. done is one of DataDone or "".
func BuildDataPage(items []datareview.Held, done, csrf string) DataPage {
	p := DataPage{CSRF: csrf, Intro: dt("intro"), T: map[string]string{"title": dt("title"), "to_queue": rt("to_queue"), "tab": dt("tab")}}
	switch done {
	case "yes", "no", "stale", "error":
		p.Notice = dt("done_" + done)
	}
	p.Open = cards(items, false)
	p.Answered = cards(items, true)
	for i := range p.Open {
		p.Open[i].CSRF = csrf
	}
	for i := range p.Answered {
		p.Answered[i].CSRF = csrf
	}
	if len(p.Open) == 0 {
		p.Empty = dt("empty")
	}
	if n := len(items) - datareview.Open(items); n > 0 {
		p.AnsweredHead = webtext.Format("page.review.data.answered", "n", fmt.Sprint(n))
	}
	return p
}

var dataTpl = template.Must(template.New("data").Parse(`<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.T.title}}</title>
<style>
body{margin:0;padding:20px 14px;background:#fff;color:#1b1b1b;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:17px;line-height:1.45}
main{max-width:40rem;margin:0 auto}
h1{font-size:1.35rem;margin:0 0 .75rem}
h2{font-size:1.15rem;margin:0 0 .35rem}
p,ul{margin:0 0 .5rem}
ul{padding-left:1.2rem}
.item{border:1px solid #c9ced4;border-radius:10px;padding:.8rem .9rem;margin:0 0 1rem;overflow-wrap:anywhere}
.layer{font-size:.9rem;color:#4f5861;margin:0 0 .2rem}
.notice{font-weight:600}
.does{font-size:.95rem;color:#3a4148;margin:0 0 .25rem}
.said{font-weight:600}
.links{display:flex;flex-wrap:wrap;gap:.25rem 1rem}
.row{display:flex;gap:.6rem;flex-wrap:wrap;margin-top:.6rem}
button{font:inherit;font-weight:600;color:#1d4f91;background:#fff;border:2px solid #1d4f91;border-radius:10px;padding:.55rem 1.1rem;min-height:48px;min-width:6.5rem;cursor:pointer}
button.main{color:#fff;background:#1d4f91;flex:1 1 auto}
button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid #1b1b1b;outline-offset:2px}
a{color:#1d4f91}
details{margin:1.5rem 0 0}
summary{font-weight:600;font-size:1.1rem;cursor:pointer;padding:.5rem 0;min-height:44px}
@media (prefers-color-scheme:dark){body{background:#14181d;color:#eef0f2}.item{border-color:#3a434c}.layer{color:#aab3bc}.does{color:#c9d0d6}button{background:#14181d;color:#8fb8f0;border-color:#8fb8f0}button.main{background:#8fb8f0;color:#10151a}a{color:#8fb8f0}button:focus-visible,a:focus-visible,summary:focus-visible{outline-color:#eef0f2}}
</style>
</head>
<body>
<main>
<h1>{{.T.title}}</h1>
<p><a href="/review">{{.T.to_queue}}</a> · <a href="/review/data">{{.T.tab}}</a></p>
{{if .Notice}}<p class="notice" role="status">{{.Notice}}</p>
{{end}}<p>{{.Intro}}</p>
{{if .Empty}}<p>{{.Empty}}</p>
{{end}}{{range .Open}}{{template "card" .}}{{end}}
{{if .AnsweredHead}}<details>
<summary>{{.AnsweredHead}}</summary>
{{range .Answered}}{{template "card" .}}{{end}}</details>
{{end}}</main>
</body>
</html>
{{define "card"}}<div class="item">
{{if .Layer}}<p class="layer">{{.Layer}}</p>
{{end}}<h2>{{.Name}}</h2>
{{if .NowCalled}}<p>{{.NowCalled}}</p>
{{end}}{{if .Members}}<ul>{{range .Members}}<li>{{.}}</li>{{end}}{{if .More}}<li>{{.More}}</li>{{end}}</ul>
{{end}}{{if .Why}}<p>{{.Why}}</p>
{{end}}{{if .Suggestion}}<p>{{.Suggestion}}</p>
{{end}}{{if .Moved}}<p>{{.Moved}}</p>
{{end}}{{if .Links}}<p class="links">{{range .Links}}<a href="{{.Href}}" rel="noreferrer">{{.Label}}</a>{{end}}</p>
{{end}}{{if .Said}}<p class="said">{{.Said}}</p>
{{end}}<p class="does">{{.Yes}}</p>
<p class="does">{{.No}}</p>
<form method="post" action="/review/data" class="row">
<input type="hidden" name="csrf" value="{{.CSRF}}">
{{if .Group}}<input type="hidden" name="group" value="{{.Group}}">
<input type="hidden" name="digest" value="{{.Digest}}">
<input type="hidden" name="set" value="{{.Set}}">
{{else}}<input type="hidden" name="key" value="{{.Key}}">
<input type="hidden" name="version" value="{{.Version}}">
{{end}}{{range .Buttons}}<button type="submit" name="answer" value="{{.Value}}"{{if .Main}} class="main"{{end}}>{{.Label}}</button>{{end}}
</form>
</div>
{{end}}`))

// RenderData writes the page.
func RenderData(w http.ResponseWriter, p DataPage) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_ = dataTpl.Execute(w, p)
}
