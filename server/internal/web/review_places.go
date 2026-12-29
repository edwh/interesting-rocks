package web

import (
	"html/template"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"interestingrocks/internal/places"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/review"
	"interestingrocks/internal/webtext"
)

// The New places review page (docs/app/design/new-places.md 4.2 E44 and 4.5): /review/places, with the tabs Waiting
// and Accepted. Server rendered, no script, no image; every action a form POST to /review/places/decide with the
// CSRF field. A position opens in the reviewer's own map program by a geo: link (decision I-33).

// PlaceCardInput is one proposal as the server loaded it for the page.
type PlaceCardInput struct {
	Item    places.Item
	Author  string           // the review handle; "" once released
	History *places.History  // nil once released
	Others  []PlaceOtherView // other proposals within 150 m
	Held    bool             // held back by the rule of places.UnreviewedMax (decision I-92)
}

// PlaceOtherView is another proposal near one, with its sender's handle ("" once released).
type PlaceOtherView struct {
	places.Other
	Author string
}

// PlacePageInput is what the server loaded for /review/places.
type PlacePageInput struct {
	Accepted   bool // the Accepted tab
	CSRF, Done string
	Cards      []PlaceCardInput
	Pending    int
	NextURL    string
	Recent     []places.Item  // this reviewer's rejections that can still be undone
	HeldBy     map[string]int // accounts past places.UnreviewedMax, by review handle: how many of their places wait
}

// PlaceCard is one proposal as the page shows it.
type PlaceCard struct {
	Item, Heading, Ref, Author string
	Lines                      []string
	Links                      []FixLine
	NearHead                   string
	Near                       []string
	OthersHead                 string
	Others                     []string
	Name, Lat, Lon, About      string
	Layers, Reasons            []ReviewOption
	Accept, Reject, TakeDown   bool
	Undo                       bool
}

// PlaceRecent is a decision that can still be undone.
type PlaceRecent struct{ Text, Item string }

// PlacePage is /review/places.
type PlacePage struct {
	CSRF, Back, Title, Notice, Counts, Empty string
	WaitingURL, AcceptedURL                  string
	Cards                                    []PlaceCard
	NextURL                                  string
	Recent                                   []PlaceRecent
	T                                        map[string]string
	CommentsTab                              string   // the Comments tab while comments are on
	Held                                     []string // one line for each account past places.UnreviewedMax
}

func plt(key string) string { return webtext.Get("page.review.place." + key) }

func coord(x float64) string { return strconv.FormatFloat(x, 'f', -1, 64) }

// reasonLabel is a reason a place is not accepted or is taken off the map as the reviewer chooses it: the app's own
// place_mine.reason.* (the words its sender reads), with a capital letter.
func reasonLabel(reason string) string {
	w := webtext.Get("place_mine.reason." + reason)
	first, n := utf8.DecodeRuneInString(w)
	return string(unicode.ToUpper(first)) + w[n:]
}

func layerWord(layer string) string {
	if layer == "" {
		return plt("layer_none")
	}
	return layer
}

// DonePlaceCodes are the results a place decision form can end with, as the server names them in its redirect.
var DonePlaceCodes = []string{"saved", "undone", places.ErrCodeNotFound, places.ErrCodeNotPending, places.ErrCodeBadDecision,
	places.ErrCodeBadReason, places.ErrCodeBadLayer, places.ErrCodeBadName, places.ErrCodeOutside, places.ErrCodeTooFar,
	places.ErrCodeBadAbout, places.ErrCodeCannotUndo}

// DonePlaceNotice is the sentence for a result code of a place decision, or "" for anything that is not one.
func DonePlaceNotice(code string) string {
	switch code {
	case "saved":
		return rt("saved")
	case "undone":
		return plt("undone")
	case places.ErrCodeNotFound, places.ErrCodeNotPending:
		return plt("err_gone")
	case places.ErrCodeBadDecision:
		return plt("err_choice")
	case places.ErrCodeBadReason:
		return plt("err_reason")
	case places.ErrCodeBadLayer:
		return plt("err_layer")
	case places.ErrCodeBadName:
		return plt("err_name")
	case places.ErrCodeOutside:
		return plt("err_outside")
	case places.ErrCodeTooFar:
		return plt("err_far")
	case places.ErrCodeBadAbout:
		return plt("err_about")
	case places.ErrCodeCannotUndo:
		return plt("err_undo")
	}
	return ""
}

func placeCard(in PlaceCardInput, accepted bool) PlaceCard {
	it := in.Item
	name, layer := it.Shown()
	at := it.At()
	c := PlaceCard{Item: strconv.FormatInt(it.Seq, 10), Heading: name, Ref: webtext.Format("page.review.place_ref", "id", it.PlaceID()), Author: in.Author}
	author := in.Author
	if author == "" {
		c.Lines = append(c.Lines, plt("released"))
	}
	c.Lines = append(c.Lines, webtext.Format("page.review.place.meta", "day", it.SeenDay, "created", unixDay(it.CreatedAt), "author", author))
	if h := in.History; h != nil {
		c.Lines = append(c.Lines, webtext.Format("page.review.place.history", "author", author, "accepted", strconv.FormatInt(h.Accepted, 10),
			"rejected", strconv.FormatInt(h.Rejected, 10), "pending", strconv.FormatInt(h.Pending, 10),
			"reports", strconv.FormatInt(h.Reports, 10), "days", strconv.FormatInt(h.AccountDays, 10)))
	}
	if it.Layer != nil {
		c.Lines = append(c.Lines, webtext.Format("page.review.place.layer", "layer", *it.Layer))
	} else {
		c.Lines = append(c.Lines, plt("layer_unsure"))
	}
	if accepted {
		day := ""
		if it.DecidedAt != nil {
			day = unixDay(*it.DecidedAt)
		}
		if it.ExportedIn != nil {
			c.Lines = append(c.Lines, webtext.Format("page.review.place.exported", "day", day, "batch", strconv.FormatInt(*it.ExportedIn, 10)))
		} else {
			c.Lines = append(c.Lines, webtext.Format("page.review.place.not_exported", "day", day))
		}
		if it.About != nil {
			c.Lines = append(c.Lines, webtext.Format("page.review.place.about", "text", *it.About))
		}
	}
	sent := [2]float64{places.Deg(it.Lat5), places.Deg(it.Lon5)}
	if it.Method == "gps" && it.AccM != nil {
		c.Links = append(c.Links, FixLine{Text: webtext.Format("page.review.place.pos_gps", "accuracy", strconv.FormatInt(*it.AccM, 10),
			"lat", coord(sent[0]), "lon", coord(sent[1])), URL: MapURL(sent[0], sent[1])})
	} else {
		c.Links = append(c.Links, FixLine{Text: webtext.Format("page.review.place.pos_map", "lat", coord(sent[0]), "lon", coord(sent[1])), URL: MapURL(sent[0], sent[1])})
	}
	if f := it.Fix; f != nil {
		fix := [2]float64{places.Deg(f.Lat5), places.Deg(f.Lon5)}
		c.Links = append(c.Links, FixLine{Text: webtext.Format("page.review.place.fix",
			"distance", strconv.FormatInt(int64(reports.DistanceM(sent, fix)+0.5), 10), "direction", rt("dir."+review.Compass(review.Bearing(sent, fix))),
			"accuracy", strconv.FormatInt(f.AccM, 10)), URL: MapURL(fix[0], fix[1])})
	}
	version := "–"
	if it.DataVersion != nil {
		version = *it.DataVersion
	}
	if author != "" {
		c.NearHead = webtext.Format("page.review.place.near_head", "version", version)
		for _, n := range it.NearbyList() {
			c.Near = append(c.Near, webtext.Format("page.review.place.near_row_far", "name", n.Name, "layer", n.Layer, "distance", strconv.FormatInt(n.DistM, 10)))
		}
		if len(c.Near) == 0 {
			c.Near = []string{plt("near_none")}
		}
	}
	if len(in.Others) > 0 {
		c.OthersHead = plt("others_head")
		for _, o := range in.Others {
			oname, olayer := o.Shown()
			who := o.Author
			if who == "" {
				who = "–"
			}
			c.Others = append(c.Others, webtext.Format("page.review.place.others_row", "name", oname, "layer", layerWord(olayer),
				"distance", strconv.Itoa(o.DistanceM), "direction", rt("dir."+review.Compass(o.Bearing)), "state", plt("state_"+o.State), "author", who))
		}
	}
	if it.Note != nil {
		c.Lines = append(c.Lines, webtext.Format("page.review.place.note", "text", *it.Note))
		if fl := reports.TextFlags(*it.Note); fl != 0 {
			var words []string
			for _, f := range []struct {
				bit  int
				name string
			}{{reports.FlagURL, "url"}, {reports.FlagEmail, "email"}, {reports.FlagPhone, "phone"}} {
				if fl&f.bit != 0 {
					words = append(words, rt("flag."+f.name))
				}
			}
			c.Lines = append(c.Lines, webtext.Format("page.review.flags", "flags", strings.Join(words, ", ")))
		}
		// The note is the description unless the reviewer changes it (the owner, 10 December 2026: "Note when adding
		// will be public, may be edited"), but only for a place sent under rules that say so: under the first rules
		// the phone said the note itself would never be published.
		if !accepted {
			if it.Agreement >= places.NotePublicFrom {
				c.About = places.OneLine(*it.Note)
			} else {
				c.Lines = append(c.Lines, plt("note_first_rules"))
			}
		}
	}
	c.Reasons = []ReviewOption{{Value: "", Label: plt("no_reason"), Selected: true}}
	for _, r := range places.Reasons {
		c.Reasons = append(c.Reasons, ReviewOption{Value: r, Label: reasonLabel(r)})
	}
	if accepted {
		c.TakeDown = true
		c.Undo = it.ExportedIn == nil && it.UserID != nil
		return c
	}
	// Who sees it before you decide (decision I-92): on the map already, going out with the next update, or waiting
	switch {
	case it.Live():
		c.Lines = append([]string{plt("live.on_map")}, c.Lines...)
	case in.Held:
		c.Lines = append([]string{webtext.Format("page.review.place.live.held", "n", strconv.Itoa(places.UnreviewedMax))}, c.Lines...)
	case it.GoesUnchecked():
		c.Lines = append([]string{plt("live.goes")}, c.Lines...)
	default:
		c.Lines = append([]string{plt("live.waits")}, c.Lines...)
	}
	c.Accept, c.Reject = true, true
	c.Name, c.Lat, c.Lon = name, coord(at[0]), coord(at[1])
	c.Layers = []ReviewOption{{Value: "", Label: plt("layer_none"), Selected: layer == ""}}
	for _, l := range append(append([]string{}, places.OpenLayers...), places.ClosedLayers...) {
		c.Layers = append(c.Layers, ReviewOption{Value: l, Label: l, Selected: l == layer})
	}
	return c
}

// BuildPlacePage turns what was loaded into /review/places, on its Waiting or Accepted tab.
func BuildPlacePage(in PlacePageInput) PlacePage {
	p := PlacePage{CSRF: in.CSRF, Back: "waiting", Title: plt("title"), Notice: DonePlaceNotice(in.Done), NextURL: in.NextURL,
		WaitingURL: "/review/places", AcceptedURL: "/review/places?tab=accepted", T: map[string]string{}}
	for k, v := range map[string]string{
		"to_queue": rt("to_queue"), "to_suggestions": rt("to_suggestions"), "tab": plt("tab"), "waiting": plt("waiting"),
		"accepted_tab": plt("accepted_tab"), "mute": rt("mute"), "next": rt("next"), "recent": rt("recent"), "undo": plt("undo"),
		"fix_map": rt("fix_map"), "reason": plt("reason"), "accept": plt("accept"), "reject": plt("reject"), "take_down": plt("take_down"),
		"field_name": plt("field_name"), "field_layer": plt("field_layer"), "field_lat": plt("field_lat"), "field_lon": plt("field_lon"),
		"field_about": plt("field_about"), "signout": rt("signout"),
	} {
		p.T[k] = v
	}
	if in.Accepted {
		p.Back = "accepted"
		if len(in.Cards) == 0 {
			p.Empty = plt("accepted_empty")
		}
	} else {
		p.Counts = webtext.Format("page.review.place.counts", "n", strconv.Itoa(in.Pending))
		handles := make([]string, 0, len(in.HeldBy))
		for h := range in.HeldBy {
			handles = append(handles, h)
		}
		slices.Sort(handles)
		for _, h := range handles {
			p.Held = append(p.Held, webtext.Format("page.review.place.held_account", "author", h, "n", strconv.Itoa(in.HeldBy[h]), "max", strconv.Itoa(places.UnreviewedMax)))
		}
		if len(in.Cards) == 0 {
			p.Empty = plt("empty")
		}
	}
	for _, c := range in.Cards {
		p.Cards = append(p.Cards, placeCard(c, in.Accepted))
	}
	for _, r := range in.Recent {
		name, _ := r.Shown()
		day := ""
		if r.DecidedAt != nil {
			day = unixDay(*r.DecidedAt)
		}
		p.Recent = append(p.Recent, PlaceRecent{Item: strconv.FormatInt(r.Seq, 10), Text: webtext.Format("page.review.recent_item",
			"kind", plt("kind"), "place", name, "decision", rt("decision.rejected"), "day", day)})
	}
	return p
}

var placeTpl = template.Must(template.New("places").Parse(`<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}}</title>
<style>
body{margin:0;padding:24px 16px;background:#fff;color:#1b1b1b;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:17px;line-height:1.5}
main{max-width:52rem;margin:0 auto}
h1{font-size:1.4rem;margin:0 0 1rem}
h2{font-size:1.15rem;margin:0 0 .25rem}
h3{font-size:1rem;margin:.5rem 0 .25rem}
p{margin:0 0 .5rem}
ul{margin:0 0 .5rem;padding-left:1.25rem}
.item{border:1px solid #c9ced4;border-radius:8px;padding:.75rem 1rem;margin:0 0 1.5rem;overflow-wrap:anywhere}
.notice{font-weight:600}
label{display:block;font-weight:600;margin:.5rem 0 .25rem}
input[type=text],select{font:inherit;width:100%;box-sizing:border-box;padding:.4rem;border:1px solid #6b737c;border-radius:6px}
.row{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem;align-items:center}
.row label{display:inline;margin:0}
.row select{width:auto;max-width:100%}
button{font:inherit;font-weight:600;color:#fff;background:#1d4f91;border:0;border-radius:8px;padding:.5rem 1rem;min-height:44px;cursor:pointer}
button.quiet{background:#5b636b}
button:focus-visible,a:focus-visible{outline:3px solid #1b1b1b;outline-offset:2px}
a{color:#1d4f91}
@media (prefers-color-scheme:dark){body{background:#14181d;color:#eef0f2}.item{border-color:#3a434c}button{background:#8fb8f0;color:#10151a}button.quiet{background:#a9b2bb}a{color:#8fb8f0}input,select{background:#1d232a;color:#eef0f2}}
</style>
</head>
<body>
<main>
<h1>{{.Title}}</h1>
<p><a href="/review">{{.T.to_queue}}</a> · <a href="/review/suggestions">{{.T.to_suggestions}}</a> · <a href="/review/places">{{.T.tab}}</a>{{if .CommentsTab}} · <a href="/review/comments">{{.CommentsTab}}</a>{{end}}</p>
<p><a href="{{.WaitingURL}}">{{.T.waiting}}</a> · <a href="{{.AcceptedURL}}">{{.T.accepted_tab}}</a></p>
{{if .Notice}}<p class="notice" role="status">{{.Notice}}</p>
{{end}}{{range .Held}}<p class="notice">{{.}}</p>
{{end}}{{if .Counts}}<p>{{.Counts}}</p>
{{end}}{{if .Empty}}<p>{{.Empty}}</p>
{{end}}{{range .Cards}}<div class="item">
<h2>{{.Heading}}</h2>
<p class="ref">{{.Ref}}</p>
{{range .Lines}}<p>{{.}}</p>
{{end}}{{range .Links}}<p class="fix">{{.Text}} <a href="{{.URL}}" rel="noreferrer">{{$.T.fix_map}}</a></p>
{{end}}{{if .NearHead}}<h3>{{.NearHead}}</h3>
<ul>{{range .Near}}<li>{{.}}</li>{{end}}</ul>
{{end}}{{if .OthersHead}}<h3>{{.OthersHead}}</h3>
<ul>{{range .Others}}<li>{{.}}</li>{{end}}</ul>
{{end}}<form method="post" action="/review/places/decide">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="back" value="{{$.Back}}">
<input type="hidden" name="item" value="{{.Item}}">
{{if .Accept}}<label for="n-{{.Item}}">{{$.T.field_name}}</label>
<input type="text" id="n-{{.Item}}" name="name" value="{{.Name}}" maxlength="120">
<label for="l-{{.Item}}">{{$.T.field_layer}}</label>
<select id="l-{{.Item}}" name="layer">{{range .Layers}}<option value="{{.Value}}"{{if .Selected}} selected{{end}}>{{.Label}}</option>{{end}}</select>
<label for="la-{{.Item}}">{{$.T.field_lat}}</label>
<input type="text" id="la-{{.Item}}" name="lat" value="{{.Lat}}" inputmode="decimal">
<label for="lo-{{.Item}}">{{$.T.field_lon}}</label>
<input type="text" id="lo-{{.Item}}" name="lon" value="{{.Lon}}" inputmode="decimal">
<label for="a-{{.Item}}">{{$.T.field_about}}</label>
<input type="text" id="a-{{.Item}}" name="about" value="{{.About}}" maxlength="1000">
<div class="row"><button type="submit" name="decision" value="accept">{{$.T.accept}}</button></div>
{{end}}<div class="row"><label for="r-{{.Item}}">{{$.T.reason}}</label>
<select id="r-{{.Item}}" name="reason">{{range .Reasons}}<option value="{{.Value}}"{{if .Selected}} selected{{end}}>{{.Label}}</option>{{end}}</select>
{{if .Reject}}<button type="submit" name="decision" value="reject">{{$.T.reject}}</button>{{end}}{{if .TakeDown}}<button type="submit" name="decision" value="take_down">{{$.T.take_down}}</button>{{end}}{{if .Undo}}<button type="submit" name="decision" value="undo" class="quiet">{{$.T.undo}}</button>{{end}}
</div>
</form>
{{if .Author}}<form method="post" action="/review/mute" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="back" value="places">
<input type="hidden" name="author" value="{{.Author}}">
<button type="submit" class="quiet">{{$.T.mute}}</button>
</form>
{{end}}</div>
{{end}}{{if .NextURL}}<p><a href="{{.NextURL}}">{{.T.next}}</a></p>
{{end}}{{if .Recent}}<h2>{{.T.recent}}</h2>
{{range .Recent}}<div class="item">
<p>{{.Text}}</p>
<form method="post" action="/review/places/decide" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="back" value="{{$.Back}}">
<input type="hidden" name="item" value="{{.Item}}">
<button type="submit" name="decision" value="undo" class="quiet">{{$.T.undo}}</button>
</form>
</div>
{{end}}{{end}}<form method="post" action="/review/signout" class="row">
<input type="hidden" name="csrf" value="{{.CSRF}}">
<button type="submit" class="quiet">{{.T.signout}}</button>
</form>
</main>
</body>
</html>
`))

// RenderPlacePage writes /review/places.
func RenderPlacePage(w http.ResponseWriter, p PlacePage) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_ = placeTpl.Execute(w, p)
}
