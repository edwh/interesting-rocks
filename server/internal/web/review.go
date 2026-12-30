package web

import (
	"html/template"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"interestingrocks/internal/review"
	"interestingrocks/internal/webtext"
)

// The review pages (api.md section 16, design server.md 8.1): server rendered, no script, every action a form
// POST carrying the CSRF field. Every word comes from webtext (page.review.*).

// ReviewButton is one submit button of an item's form.
type ReviewButton struct{ Value, Label string }

// ReviewItem is one part as the page shows it.
type ReviewItem struct {
	Item, ReportID, Part, Author string
	Lines                        []string
	Text                         string // the editable wording (details and notes)
	Editable                     bool
	Buttons                      []ReviewButton
	Change                       *ReviewChange // what accepting it does to the map, nil for a note
	Fix                          *FixLine      // where the report's phone was, if it says (decision I-31) and the card has not said it
}

// FixLine is a sentence about where a phone was. URL, on the new places page alone, is a geo: link that opens that
// position in the reviewer's own map: a computer has nothing to open one with, so the other pages show the place's own
// page in a pop-up instead (decision I-96).
type FixLine struct {
	Text string
	URL  template.URL
}

// FixGroup is a place's found-it positions: whether they agree with the pin, their middle, and the newest of them.
type FixGroup struct {
	Lines []string
	Items []FixLine
}

// ReviewGroup is one visit: what one person left at one place on one day, on one card with one form that accepts or
// refuses all of it (decision I-90). Do lists exactly what the card shows, so that the form decides that and nothing
// that came in since; the separate forms of each thing stay in the card, folded away.
type ReviewGroup struct {
	Heading   string
	Ref       string   // the place id and source, which the heading's name does not say
	Warnings  []string // what the phone sent about the place that differs from our data (decision I-80)
	Fixes     *FixGroup
	Who       string // who visited, and when
	Sender    string // since when they have an account, and how much it has sent (ShowSenders)
	Pop       *PlacePop
	PinStays  bool   // the card says where the phone was, and nothing on it moves the pin
	Author    string // the handle the mute form names
	Items     []ReviewItem
	Photos    []PhotoCard   // the visit's photos that wait to be checked (AddPhotos)
	Comments  []CommentCard // the visit's comments that wait (AddComments)
	Do        []string      // the things the one form decides: VisitReport, VisitPhoto, VisitComment
	MapChange bool          // a part that changes the map is on the card

	user                         int64
	visit                        string // the person, the place id and the day
	day, author, band, placeName string // what Who says, so that the things on the card do not say it again
	hasReport                    bool
}

// who is the card's line: who visited, on which day and, from a report, where the phone was.
func (g *ReviewGroup) who() {
	if g.band != "" {
		g.Who = webtext.Format("page.review.visit.who_band", "day", dayWords(g.day), "author", g.author, "band", webtext.Get("page.review.band."+g.band))
		return
	}
	g.Who = webtext.Format("page.review.visit.who", "day", dayWords(g.day), "author", g.author)
}

// without is lines less the one that equals line.
func without(lines []string, line string) []string {
	out := lines[:0:0]
	for _, l := range lines {
		if l != line {
			out = append(out, l)
		}
	}
	return out
}

// The things of a visit's form, one "do" field each: what each names is checked by the server, and decided through
// the same function as its own form.
func VisitReport(item, part, reportID string) string {
	return "r|" + item + "|" + part + "|" + reportID
}

// With seen, the newest open report the card showed: accepting answers those reports and leaves later ones open
// (decision I-92).
func VisitPhoto(key string, seen int64) string   { return "p|" + key + seenPart(seen) }
func VisitComment(key string, seen int64) string { return "c|" + key + seenPart(seen) }

func seenPart(seen int64) string {
	if seen > 0 {
		return "|" + strconv.FormatInt(seen, 10)
	}
	return ""
}

func visitKey(user int64, place, day string) string {
	return strconv.FormatInt(user, 10) + "\x00" + place + "\x00" + day
}

func reportKey(user int64, reportID string) string {
	return strconv.FormatInt(user, 10) + "\x00" + reportID
}

// visit finds the card of a visit, or starts one with make.
func (p *ReviewPage) visit(key string, make func() ReviewGroup) *ReviewGroup {
	if i, ok := p.visits[key]; ok {
		return &p.Groups[i]
	}
	if p.visits == nil {
		p.visits = map[string]int{}
	}
	g := make()
	g.visit = key
	if g.Pop != nil {
		g.Pop.ID = "see-visit-" + strconv.Itoa(len(p.Groups))
	}
	if g.Fixes != nil {
		if p.fixed[g.Ref] {
			g.Fixes = nil // a place's found-it positions are listed once, on its first card
		} else {
			if p.fixed == nil {
				p.fixed = map[string]bool{}
			}
			p.fixed[g.Ref] = true
		}
	}
	p.visits[key] = len(p.Groups)
	p.Groups = append(p.Groups, g)
	return &p.Groups[len(p.Groups)-1]
}

// ReviewOption is one choice of the kind filter.
type ReviewOption struct {
	Value, Label string
	Selected     bool
}

// RecentLine is one of the reviewer's recent decisions with its undo form.
type RecentLine struct {
	Text, Item, ReportID, Part string
}

// ReviewPage is the queue page.
type ReviewPage struct {
	CSRF    string
	Notice  string // the result of the last form ("" for none)
	Counts  string
	Empty   string
	Kinds   []ReviewOption
	Groups  []ReviewGroup
	NextURL string
	Recent  []RecentLine
	T       map[string]string
	// PhotoTabs, set only while photos are on, adds the tabs of the photo pages and, from SpaceLowAt of the budget,
	// the warning that photo space is nearly full. Nil leaves the page exactly as it was before photos.
	PhotoTabs *PhotoTabs
	// PlacesTab, set only while places are on, is the tab of the new places page ("" leaves the page as it was).
	PlacesTab string
	// CommentsTab, set only while comments are on, is the tab of the comments page ("" leaves the page as it was).
	CommentsTab string

	// Set by AddPhotos: the photos that wait stand here with the reports they came with, because a visit is looked at as one.
	CheckHead   string
	Check       []string
	PhotoRecent []PhotoRecent
	// PlacesHeld says how many new places the rule of places.UnreviewedMax holds back for the owner ("" for none).
	PlacesHeld string
	// Set by AddComments: the comments that wait stand on their visit's card too.
	CommentRecent []CommentRecent

	pending, waiting, photos, comments int
	visits                             map[string]int // the card of each visit
	reports                            map[string]int // the card of each report, by account and report id
	fixed                              map[string]bool
}

// count says how much waits on the page, and how much is held back from it: "Waiting here: 1 item from a report and 1 photo."
func (p *ReviewPage) count() {
	var parts []string
	var what, more string
	if p.pending > 0 {
		parts = append(parts, webtext.Plural("mail.notice.items", p.pending))
	}
	if p.photos > 0 {
		parts = append(parts, webtext.Plural("mail.notice.photos", p.photos))
	}
	if p.comments > 0 {
		parts = append(parts, webtext.Plural("mail.notice.comments", p.comments))
	}
	switch len(parts) {
	case 0:
	case 1:
		what = parts[0]
	default:
		what = webtext.Format("mail.notice.list", "items", strings.Join(parts[:len(parts)-1], ", "), "last", parts[len(parts)-1])
	}
	if what != "" {
		what = webtext.Format("page.review.here", "what", what)
	}
	if p.waiting > 0 {
		more = webtext.Format("page.review.held", "n", strconv.Itoa(p.waiting))
	}
	p.Counts = strings.TrimSpace(what + " " + more)
}

// AddPhotos puts the first photos of the queue on the page: each with what its place's reports say, or under its place's
// name when nothing else waits there (Edward, 28 December 2026, of this page with his visit on it: "doesn't show photo").
func (p *ReviewPage) AddPhotos(in PhotoPageInput) {
	photos := BuildPhotoPage(in)
	p.PhotoRecent = photos.Recent
	if len(photos.Cards) == 0 {
		return
	}
	p.Empty, p.CheckHead, p.Check = "", photos.CheckHead, photos.Check
	p.photos = in.Pending
	p.count()
	p.T["reason"] = pt("reason")
	for i, c := range photos.Cards {
		it := in.Queue[i].Item
		// A photo that names its report goes with that report's card, whatever day it was taken; else with the visit
		// of its person, place and day.
		var g *ReviewGroup
		if at, ok := p.reports[reportKey(it.UserID, deref(it.Report))]; ok && it.Report != nil {
			g = &p.Groups[at]
		} else {
			g = p.visit(visitKey(it.UserID, it.PlaceID, it.TakenDay), func() ReviewGroup {
				w := c.Warnings
				c.Warnings = nil // said once, under the heading
				g := ReviewGroup{Heading: c.Heading, Ref: c.Ref, Warnings: w, Author: c.Author, Pop: c.Pop, user: it.UserID, day: c.day, author: c.Author, placeName: c.place}
				g.who()
				return g
			})
		}
		c.Warnings = newWarnings(c.Warnings, g.Warnings)
		// Leave out what the card's line says: the sender, place and day (how it was taken stays), and "no visit log"
		// when the card has the visit's report.
		if c.Author == g.author && c.day == g.day && c.place == g.placeName {
			at := slices.Index(c.Lines, c.meta)
			if at >= 0 {
				c.Lines = slices.Clone(c.Lines)
				c.Lines[at] = webtext.Get("page.review.visit.source." + c.source)
			}
		}
		if g.hasReport && c.noVisit != "" {
			c.Lines = without(c.Lines, c.noVisit)
		}
		g.Photos = append(g.Photos, c)
		g.Do = append(g.Do, VisitPhoto(c.Key, c.Seen))
	}
}

// AddComments puts the first comments that wait on the page, each on its visit's card (decision I-90): the visit of its
// writer, place and day, or a card of its own.
func (p *ReviewPage) AddComments(in CommentPageInput) {
	page := BuildCommentPage(in)
	for _, r := range page.Recent {
		p.CommentRecent = append(p.CommentRecent, r)
	}
	if len(page.Cards) == 0 {
		return
	}
	p.Empty = ""
	p.comments = in.Pending
	p.count()
	p.T["comment_reason"] = ct("reason")
	for i, c := range page.Cards {
		it := in.Queue[i]
		g := p.visit(visitKey(it.UserID, it.PlaceID, it.Day), func() ReviewGroup {
			w := c.Warnings
			c.Warnings = nil
			g := ReviewGroup{Heading: c.Heading, Ref: c.Ref, Warnings: w, Author: c.Author, Pop: c.pop, user: it.UserID, day: c.day, author: c.Author, placeName: c.place}
			g.who()
			return g
		})
		c.Warnings = newWarnings(c.Warnings, g.Warnings)
		if c.Author == g.author && c.day == g.day && c.place == g.placeName {
			c.Lines = without(c.Lines, c.meta)
		}
		g.Comments = append(g.Comments, c)
		g.Do = append(g.Do, VisitComment(c.Key, c.Seen))
	}
	// A visit with a comment the server's checks flagged comes first: it is shown already, and the reviewer should
	// see it soonest (decision I-92). The cards' indexes are not used after this.
	slices.SortStableFunc(p.Groups, func(a, b ReviewGroup) int { return cmpBool(flagged(b), flagged(a)) })
}

func flagged(g ReviewGroup) bool {
	return slices.ContainsFunc(g.Comments, func(c CommentCard) bool { return c.flagged })
}

// newWarnings are the warnings of a thing that its card does not already give under its heading.
func newWarnings(own, card []string) []string {
	var out []string
	for _, w := range own {
		if !slices.Contains(card, w) {
			out = append(out, w)
		}
	}
	return out
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// Waiting are the counts the tabs of the queue page show beside their names, for what waits on the other pages.
type Waiting struct{ Suggestions, Photos, Flags, Places, Comments int }

// ShowWaiting writes them there, and says on a page with nothing on it when something waits on another.
func (p *ReviewPage) ShowWaiting(n Waiting) {
	tab := func(label *string, n int) {
		if n > 0 && *label != "" {
			*label = webtext.Format("page.review.tab_count", "tab", *label, "n", strconv.Itoa(n))
		}
	}
	suggestions := p.T["to_suggestions"]
	tab(&suggestions, n.Suggestions)
	p.T["to_suggestions"] = suggestions
	if p.PhotoTabs != nil {
		tab(&p.PhotoTabs.Photos, n.Photos)
		tab(&p.PhotoTabs.Flags, n.Flags)
	}
	tab(&p.PlacesTab, n.Places)
	tab(&p.CommentsTab, n.Comments)
	if p.Empty != "" && n.Suggestions+n.Flags+n.Places+n.Comments > 0 {
		p.Empty = rt("empty_here")
	}
}

// PlacesTab is the words of the New places tab on every review page while places are on, else "".
func PlacesTab(on bool) string {
	if !on {
		return ""
	}
	return webtext.Get("page.review.place.tab")
}

// CommentsTab is the words of the Comments tab on every review page while comments are on, else "".
func CommentsTab(on bool) string {
	if !on {
		return ""
	}
	return webtext.Get("page.review.comment.tab")
}

// PhotoTabs are the links to the photo review pages, and the space warning ("" for none).
type PhotoTabs struct{ Photos, Flags, SpaceLow string }

// NewPhotoTabs is the tabs, with the space warning for used bytes of a budget.
func NewPhotoTabs(used int64, budgetMB int) *PhotoTabs {
	_, low := SpaceLines(used, budgetMB)
	return &PhotoTabs{Photos: pt("to_photos"), Flags: pt("to_flags"), SpaceLow: low}
}

var reviewTpl = withPop("review", `<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.T.title}}</title>
<style>
body{margin:0;padding:24px 16px;background:#fff;color:#1b1b1b;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:17px;line-height:1.5}
main{max-width:52rem;margin:0 auto}
h1{font-size:1.4rem;margin:0 0 1rem}
h2{font-size:1.15rem;margin:2rem 0 .5rem;border-bottom:1px solid #c9ced4;padding-bottom:.25rem}
h3{font-size:1rem;margin:.75rem 0 .25rem}
.fixes ul{margin:0 0 1rem;padding-left:1.25rem}
p{margin:0 0 .5rem}
.item{border:1px solid #c9ced4;border-radius:8px;padding:.75rem 1rem;margin:0 0 1rem}
.visit{border:1px solid #c9ced4;border-radius:8px;padding:.25rem 1rem .75rem;margin:0 0 1.5rem;overflow-wrap:anywhere}
.visit h2{border:0;margin:.5rem 0 .25rem;padding:0}
.thing{border-top:1px solid #c9ced4;padding:.5rem 0 0;margin:.5rem 0}
.text{white-space:pre-line;border-left:4px solid #c9ced4;padding:.25rem .75rem;margin:.5rem 0}
.main{margin:1rem 0 .5rem}.main button{flex:1 1 8rem;min-height:48px}
.kind{font-weight:600}
label{display:block;font-weight:600;margin:.5rem 0 .25rem}
textarea,input[type=text],input[type=email],select{font:inherit;width:100%;box-sizing:border-box;padding:.4rem;border:1px solid #6b737c;border-radius:6px}
textarea{min-height:4.5rem}
.row{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem;align-items:center}
button{font:inherit;font-weight:600;color:#fff;background:#1d4f91;border:0;border-radius:8px;padding:.5rem 1rem;min-height:44px;cursor:pointer}
button.quiet{background:#5b636b}
button:focus-visible,a:focus-visible{outline:3px solid #1b1b1b;outline-offset:2px}
a{color:#1d4f91}
.notice,.change{font-weight:600}
form.inline{display:inline}
.photo img{display:block;max-width:100%;max-height:75vh;width:auto;height:auto;margin:.5rem 0;background:#e6e8eb}
.row label{margin:0}.row select{width:auto;max-width:100%}
dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:.25rem 1rem;margin:0 0 .5rem}dt{color:#5b636b}dd{margin:0}dd.new{font-weight:600}
details{margin:0 0 1rem}summary{font-weight:600;cursor:pointer;color:#1d4f91;padding:.6rem 0}
@media (prefers-color-scheme:dark){body{background:#14181d;color:#eef0f2}.item,h2,.visit,.thing,.text{border-color:#3a434c}button{background:#8fb8f0;color:#10151a}button.quiet{background:#a9b2bb}a,summary{color:#8fb8f0}dt{color:#a9b2bb}textarea,input,select{background:#1d232a;color:#eef0f2}}
`+popCSS+`</style>
</head>
<body>
<main>
<h1>{{.T.title}}</h1>
<p><a href="/review/suggestions">{{.T.to_suggestions}}</a>{{with .PhotoTabs}} · <a href="/review/photos">{{.Photos}}</a> · <a href="/review/flags">{{.Flags}}</a>{{end}}{{if .PlacesTab}} · <a href="/review/places">{{.PlacesTab}}</a>{{end}}{{if .CommentsTab}} · <a href="/review/comments">{{.CommentsTab}}</a>{{end}}</p>
{{with .PhotoTabs}}{{if .SpaceLow}}<p class="notice">{{.SpaceLow}}</p>
{{end}}{{end}}{{if .PlacesHeld}}<p class="notice"><a href="/review/places">{{.PlacesHeld}}</a></p>
{{end}}{{if .Notice}}<p class="notice" role="status">{{.Notice}}</p>
{{end}}<form method="get" action="/review" class="row">
<label for="kind">{{.T.show}}</label>
<select id="kind" name="kind">{{range .Kinds}}<option value="{{.Value}}"{{if .Selected}} selected{{end}}>{{.Label}}</option>{{end}}</select>
<button type="submit" class="quiet">{{.T.show}}</button>
</form>
{{with .Counts}}<p>{{.}}</p>
{{end}}{{if .Empty}}<p>{{.Empty}}</p>{{end}}{{if .Check}}<details><summary>{{.CheckHead}}</summary><ul>{{range .Check}}<li>{{.}}</li>{{end}}</ul></details>{{end}}
{{range .Groups}}<div class="visit">
<h2>{{.Heading}}</h2>
<p class="ref">{{.Ref}}</p>
{{with .Pop}}{{template "pop" .}}
{{end}}{{range .Warnings}}<p class="notice">{{.}}</p>
{{end}}{{with .Fixes}}<div class="fixes">
<h3>{{$.T.fixes_head}}</h3>
{{range .Lines}}<p>{{.}}</p>
{{end}}<ul>{{range .Items}}<li>{{.Text}}</li>{{end}}</ul>
</div>
{{end}}<p class="who">{{.Who}}{{with .Sender}} {{.}}{{end}}</p>
{{range .Photos}}<div class="thing">
{{range .Warnings}}<p class="notice">{{.}}</p>
{{end}}<p class="kind">{{$.T.photo_kind}}</p>
<a class="photo" href="{{.ImageURL}}"><img src="{{.ImageURL}}" alt="{{.Alt}}" width="{{.W}}" height="{{.H}}"></a>
{{range .Lines}}<p>{{.}}</p>
{{end}}{{with .Fix}}<p class="fix">{{.Text}}</p>
{{end}}</div>
{{end}}{{range .Comments}}<div class="thing">
{{range .Warnings}}<p class="notice">{{.}}</p>
{{end}}<p class="kind">{{$.T.comment_kind}}</p>
<p class="text" dir="auto">{{.Text}}</p>
{{range .Lines}}<p>{{.}}</p>
{{end}}</div>
{{end}}{{range .Items}}<div class="thing">
<p class="kind">{{index .Lines 0}}</p>
{{with .Change}}<dl>{{with .Now}}<dt>{{$.T.change_now}}</dt><dd>{{.}}</dd>{{end}}<dt>{{$.T.change_new}}</dt><dd class="new">{{.New}}</dd></dl>
{{with .Note}}<p class="change">{{.}}</p>
{{end}}{{with .Said}}<p>{{.}}</p>
{{end}}{{end}}{{range $i, $l := .Lines}}{{if $i}}<p>{{$l}}</p>
{{end}}{{end}}{{with .Fix}}<p class="fix">{{.Text}}</p>
{{end}}</div>
{{end}}{{if .PinStays}}<p class="fix">{{$.T.pin_stays}}</p>
{{end}}<form method="post" action="/review/visit" class="row main">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
{{range .Do}}<input type="hidden" name="do" value="{{.}}">
{{end}}<button type="submit" name="decision" value="accept">{{if .MapChange}}{{$.T.visit_accept_map}}{{else}}{{$.T.visit_accept}}{{end}}</button>
</form>
<details><summary>{{$.T.visit_each}}</summary>
{{range .Photos}}<div class="item">
<p class="kind">{{$.T.photo_kind}}</p>
<form method="post" action="/review/photos/decide">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="back" value="queue">
<input type="hidden" name="key" value="{{.Key}}">{{if .Seen}}
<input type="hidden" name="seen" value="{{.Seen}}">{{end}}
<div class="row"><button type="submit" name="decision" value="accept">{{(index .Buttons 0).Label}}</button></div>
<div class="row"><label for="r-{{.Key}}">{{$.T.reason}}</label>
<select id="r-{{.Key}}" name="reason">{{range .Reasons}}<option value="{{.Value}}"{{if .Selected}} selected{{end}}>{{.Label}}</option>{{end}}</select>
<button type="submit" name="decision" value="reject" class="quiet">{{(index .Buttons 1).Label}}</button></div>
</form>
</div>
{{end}}{{range .Comments}}<div class="item">
<p class="kind">{{$.T.comment_kind}}</p>
<form method="post" action="/review/comments/decide">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="back" value="queue">
<input type="hidden" name="key" value="{{.Key}}">{{if .Seen}}
<input type="hidden" name="seen" value="{{.Seen}}">{{end}}
<div class="row"><button type="submit" name="decision" value="accept">{{(index .Buttons 0).Label}}</button></div>
<div class="row"><label for="c-{{.Key}}">{{$.T.comment_reason}}</label>
<select id="c-{{.Key}}" name="reason">{{range .Reasons}}<option value="{{.Value}}"{{if .Selected}} selected{{end}}>{{.Label}}</option>{{end}}</select>
<button type="submit" name="decision" value="reject" class="quiet">{{(index .Buttons 1).Label}}</button></div>
</form>
</div>
{{end}}{{range .Items}}<div class="item">
<p class="kind">{{index .Lines 0}}</p>
<form method="post" action="/review/decide">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="reportId" value="{{.ReportID}}">
<input type="hidden" name="part" value="{{.Part}}">
<input type="hidden" name="item" value="{{.Item}}">
{{if .Editable}}<label for="t-{{.Item}}-{{.Part}}">{{$.T.text}}</label>
<textarea id="t-{{.Item}}-{{.Part}}" name="text">{{.Text}}</textarea>
{{end}}<div class="row">{{range .Buttons}}<button type="submit" name="decision" value="{{.Value}}">{{.Label}}</button>{{end}}</div>
</form>
</div>
{{end}}</details>
<form method="post" action="/review/mute" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="author" value="{{.Author}}">
<button type="submit" class="quiet">{{$.T.mute}}</button>
</form>
</div>
{{end}}
{{if .NextURL}}<p><a href="{{.NextURL}}">{{.T.next}}</a></p>{{end}}
{{if or .Recent .PhotoRecent .CommentRecent}}<h2>{{.T.recent}}</h2>
<p>{{.T.recent_body}}</p>
{{range .PhotoRecent}}<div class="item">
<p>{{.Text}}</p>
<form method="post" action="/review/photos/decide" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="back" value="queue">
<input type="hidden" name="key" value="{{.Key}}">
<button type="submit" name="decision" value="undo" class="quiet">{{$.T.undo}}</button>
</form>
</div>
{{end}}{{range .CommentRecent}}<div class="item">
<p>{{.Text}}</p>
<form method="post" action="/review/comments/decide" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="back" value="queue">
<input type="hidden" name="key" value="{{.Key}}">
<button type="submit" name="decision" value="undo" class="quiet">{{$.T.undo}}</button>
</form>
</div>
{{end}}{{range .Recent}}<div class="item">
<p>{{.Text}}</p>
<form method="post" action="/review/decide" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="reportId" value="{{.ReportID}}">
<input type="hidden" name="part" value="{{.Part}}">
<input type="hidden" name="item" value="{{.Item}}">
<button type="submit" name="decision" value="undo" class="quiet">{{$.T.undo}}</button>
</form>
</div>
{{end}}{{end}}<h2>{{.T.unmute}}</h2>
<form method="post" action="/review/unmute" class="row">
<input type="hidden" name="csrf" value="{{.CSRF}}">
<label for="author">{{.T.author}}</label>
<input type="text" id="author" name="author" maxlength="6" autocomplete="off">
<button type="submit" class="quiet">{{.T.unmute}}</button>
</form>
<form method="post" action="/review/signout" class="row">
<input type="hidden" name="csrf" value="{{.CSRF}}">
<button type="submit" class="quiet">{{.T.signout}}</button>
</form>
</main>
</body>
</html>
`)

func rt(key string) string { return webtext.Get("page.review." + key) }

func coords(p any) string {
	var v [2]float64
	switch x := p.(type) {
	case [2]float64:
		v = x
	default:
		return ""
	}
	return strconv.FormatFloat(v[0], 'f', -1, 64) + ", " + strconv.FormatFloat(v[1], 'f', -1, 64)
}

func bandWords(it review.Item) string {
	band, ok := webtext.Lookup("page.review.band." + it.Band())
	if !ok {
		band = it.Band()
	}
	return band
}

func metaLine(it review.Item) string {
	return webtext.Format("page.review.meta", "day", it.Day, "author", it.Author, "band", bandWords(it), "created", it.CreatedDay)
}

func itemLines(it review.Item) []string {
	lines := []string{webtext.Get("page.review.kind." + it.Kind())}
	switch it.Kind() {
	case "note":
		lines = append(lines, toString(it.Payload["text"]))
	}
	lines = append(lines, metaLine(it))
	if it.CorroboratedBy > 0 {
		lines = append(lines, webtext.Format("page.review.agree", "n", strconv.Itoa(it.CorroboratedBy)))
	}
	if len(it.Flags) > 0 {
		words := make([]string, len(it.Flags))
		for i, f := range it.Flags {
			words[i] = rt("flag." + f)
		}
		lines = append(lines, webtext.Format("page.review.flags", "flags", strings.Join(words, ", ")))
	}
	if it.NameChangesID {
		lines = append(lines, rt("name_change"))
	}
	return lines
}

// MapURL is a geo: link (RFC 5870) that opens a position in the reviewer's own map program. It is never the address
// of a web map: the position would then reach that site's servers, and the privacy notice says only the reviewer
// sees it, on our pages (decision I-33, review 3 WS-03). template.URL because html/template allows only http, https
// and mailto links by itself; the text is built here from two numbers, so it can hold nothing else.
func MapURL(lat, lon float64) template.URL {
	return template.URL("geo:" + strconv.FormatFloat(lat, 'f', -1, 64) + "," + strconv.FormatFloat(lon, 'f', -1, 64))
}

// fixText says where a fix is from the pin: "{distance} m {direction}", or at the pin under a metre.
func fixText(v review.FixView, key string, extra ...string) string {
	acc := strconv.FormatInt(v.AccuracyM, 10)
	if v.DistanceM < 1 {
		return webtext.Format("page.review."+key+"_at", append([]string{"accuracy", acc}, extra...)...)
	}
	return webtext.Format("page.review."+key, append([]string{"distance", strconv.FormatInt(v.DistanceM, 10),
		"direction", rt("dir." + review.Compass(v.Bearing)), "accuracy", acc}, extra...)...)
}

// FixKey names a place for the found-it positions of BuildReviewPage: its id, whatever layer a phone gave.
func FixKey(placeID string) string { return placeID }

func fixGroup(pf review.PlaceFixes) *FixGroup {
	if pf.N == 0 {
		return nil
	}
	g := &FixGroup{Lines: []string{webtext.Format("page.review.fixes_count", "n", strconv.Itoa(pf.N), "agree", strconv.Itoa(pf.Agree))}}
	if m := pf.Middle; m != nil {
		if m.DistanceM < 1 {
			g.Lines = append(g.Lines, rt("fixes_middle_at"))
		} else {
			g.Lines = append(g.Lines, webtext.Format("page.review.fixes_middle", "distance", strconv.FormatInt(m.DistanceM, 10), "direction", rt("dir."+review.Compass(m.Bearing))))
		}
	}
	if pf.N > len(pf.Fixes) {
		g.Lines = append(g.Lines, webtext.Format("page.review.fixes_more", "n", strconv.Itoa(len(pf.Fixes))))
	}
	for _, f := range pf.Fixes {
		g.Items = append(g.Items, FixLine{Text: fixText(f.FixView, "fixes_item", "day", f.Day)})
	}
	return g
}

func toString(v any) string {
	s, _ := v.(string)
	return s
}

func toInt(v any) int64 {
	n, _ := v.(int64)
	return n
}

// BuildReviewPage turns a queue into the page: parts of the same place under one heading, in queue order of each
// place's first part.
//
// done is the result of the last form as the server's redirect named it: "saved", "undone" or an E23 item error;
// anything else shows nothing. recent are the reviewer's own decisions that can still be undone. fixes are the found-it
// positions of the page's places by FixKey (decision I-31); a place without any shows none.
func BuildReviewPage(q review.Queue, kind, csrf, done string, recent []review.Recent, fixes map[string]review.PlaceFixes) ReviewPage {
	p := ReviewPage{CSRF: csrf, T: map[string]string{}}
	for _, k := range []string{"title", "show", "text", "mute", "unmute", "author", "next", "signout", "to_suggestions", "recent", "recent_body", "undo", "fixes_head", "pin_stays"} {
		p.T[k] = rt(k)
	}
	p.T["change_now"], p.T["change_new"] = rt("change.now"), rt("change.new")
	for _, k := range []string{"accept", "accept_map", "each"} {
		p.T["visit_"+k] = rt("visit." + k)
	}
	p.T["photo_kind"], p.T["comment_kind"] = pt("kind"), ct("kind")
	p.Notice = DoneNotice(done)
	for _, r := range recent {
		decision := r.Review
		switch {
		case r.Review == "rejected":
		case r.Kind() == "note" && r.Publish:
			decision = "published"
		case r.Kind() == "note":
			decision = "kept"
		}
		p.Recent = append(p.Recent, RecentLine{Item: r.Item, ReportID: r.ReportID, Part: r.Part, Text: webtext.Format("page.review.recent_item",
			"kind", rt("kind."+r.Kind()), "place", r.PlaceName, "decision", rt("decision."+decision), "day", r.DecidedDay)})
	}
	p.Kinds = []ReviewOption{{Value: "", Label: rt("all"), Selected: kind == ""}}
	for _, k := range []string{"gone", "position", "access", "detail", "note"} {
		p.Kinds = append(p.Kinds, ReviewOption{Value: k, Label: rt("kind." + k), Selected: kind == k})
	}
	p.pending, p.waiting = q.Pending, q.Waiting
	p.count()
	if len(q.Items) == 0 {
		p.Empty = rt("empty")
	}
	p.reports = map[string]int{}
	for _, it := range q.Items {
		// One card for each visit: the person, the place id and the day (decision I-90). A report's source id is part
		// of which record it means, so two reports for one id with different sources are not one visit.
		g := p.visit(visitKey(it.UserID(), it.PlaceID+"\x00"+it.PlaceSrc, it.Day), func() ReviewGroup {
			ref := webtext.Format("page.review.place_ref", "id", it.PlaceID)
			if it.PlaceSrc != "" {
				ref = webtext.Format("page.review.place_ref_src", "id", it.PlaceID, "src", it.PlaceSrc)
			}
			g := ReviewGroup{Heading: it.PlaceName + " (" + it.Layer + ")", Ref: ref, Fixes: fixGroup(fixes[FixKey(it.PlaceID)]),
				Author: it.Author, user: it.UserID(), day: it.Day, author: it.Author, band: it.Band(), placeName: it.PlaceName, hasReport: true}
			g.who()
			if it.PlaceCheck != nil {
				g.Warnings = PlaceWarnings(*it.PlaceCheck)
				g.Pop = placePop(*it.PlaceCheck, "")
			}
			return g
		})
		i := slices.IndexFunc(p.Groups, func(x ReviewGroup) bool { return x.visit == g.visit })
		p.reports[reportKey(it.UserID(), it.ReportID)] = i
		// Photos and comments name a place by its id alone: they join the visit under that id too.
		if _, ok := p.visits[visitKey(it.UserID(), it.PlaceID, it.Day)]; !ok {
			p.visits[visitKey(it.UserID(), it.PlaceID, it.Day)] = i
		}
		g.Do = append(g.Do, VisitReport(it.ItemID, it.Part, it.ReportID))
		change := itemChange(it)
		if change != nil && change.OnMap {
			g.MapChange = true
		}
		ri := ReviewItem{Item: it.ItemID, ReportID: it.ReportID, Part: it.Part, Author: it.Author, Lines: itemLines(it), Change: change}
		if it.Day == g.day && it.Author == g.author && it.Band() == g.band {
			ri.Lines = without(ri.Lines, metaLine(it)) // the card's line says it
		}
		if f := it.Fix; f != nil {
			// Said once for the parts of a report; a second report of the same day may have another position.
			if text := fixText(*f, "fix"); !slices.ContainsFunc(g.Items, func(x ReviewItem) bool { return x.Fix != nil && x.Fix.Text == text }) {
				ri.Fix = &FixLine{Text: text}
			}
		}
		switch it.Kind() {
		case "note":
			ri.Editable, ri.Text = true, toString(it.Payload["text"])
			ri.Buttons = []ReviewButton{{"publish", rt("publish")}, {"keep", rt("keep")}, {"reject", rt("reject")}}
		case "detail":
			ri.Editable, ri.Text = true, toString(it.Payload["text"])
			ri.Buttons = []ReviewButton{{"accept", rt("accept")}, {"reject", rt("reject")}}
		default:
			ri.Buttons = []ReviewButton{{"accept", rt("accept")}, {"reject", rt("reject")}}
		}
		g.Items = append(g.Items, ri)
	}
	for i := range p.Groups {
		g := &p.Groups[i]
		g.PinStays = slices.ContainsFunc(g.Items, func(x ReviewItem) bool { return x.Fix != nil }) &&
			!slices.ContainsFunc(g.Items, func(x ReviewItem) bool { return x.Part == "position" })
	}
	if q.Next != nil {
		p.NextURL = "/review?cursor=" + url.QueryEscape(*q.Next)
		if kind != "" {
			p.NextURL += "&kind=" + kind
		}
	}
	return p
}

// DoneCodes are the results a decision form can end with, as the server names them in its redirect.
var DoneCodes = []string{"saved", "undone", "not_found", "not_pending", "bad_decision", "already_exported", "bad_text", "ambiguous"}

// DoneVisitCodes are the results of a visit's one form (decision I-90): all accepted, some not (already decided
// elsewhere, or gone), none.
var DoneVisitCodes = []string{"visit_saved", "visit_some", "visit_none"}

// CommentDone goes before the result of a comment's form that returns to the queue page.
const CommentDone = "comment_"

// PhotoDone goes before the result of a photo's form that returns to the queue page.
const PhotoDone = "photo_"

// DoneNotice is the sentence for a result code, or "" for anything that is not one.
func DoneNotice(code string) string {
	if of, ok := strings.CutPrefix(code, PhotoDone); ok {
		return DonePhotoNotice(of)
	}
	if of, ok := strings.CutPrefix(code, CommentDone); ok {
		return DoneCommentNotice(of)
	}
	switch code {
	case "visit_saved":
		return rt("saved")
	case "visit_some", "visit_none":
		return rt("visit." + strings.TrimPrefix(code, "visit_"))
	case "saved", "undone":
		return rt(code)
	case "not_found", "not_pending", "bad_decision", "already_exported", "bad_text", "ambiguous":
		return rt("error." + code)
	}
	return ""
}

// RenderReview writes the queue page with its own content security policy: our place pages in the pop-ups, and images
// while photos are on.
func RenderReview(w http.ResponseWriter, p ReviewPage) {
	policy := "default-src 'none'" + reviewPolicyRest
	if p.PhotoTabs != nil {
		policy = PhotoPageCSP
	}
	w.Header().Set("Content-Security-Policy", policy)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_ = reviewTpl.Execute(w, p)
}

// ReviewSignInForm is the page that asks for the reviewer's address; with done it shows the neutral answer instead.
func ReviewSignInForm(w http.ResponseWriter, done bool) {
	if done {
		Render(w, http.StatusOK, Page{Title: rt("signin_title"), Paragraphs: []string{rt("neutral")}})
		return
	}
	emailForm(w, http.StatusOK, rt("signin_body"))
}

func emailForm(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = emailFormTpl.Execute(w, map[string]string{"title": rt("signin_title"), "body": body, "email": rt("email"), "send": rt("send")})
}

var emailFormTpl = template.Must(template.New("emailform").Parse(`<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.title}}</title>
<style>
body{margin:0;padding:24px 16px;background:#fff;color:#1b1b1b;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:18px;line-height:1.5}
main{max-width:34rem;margin:0 auto}
h1{font-size:1.4rem;line-height:1.25;margin:0 0 1rem}
p{margin:0 0 1rem}
label{display:block;font-weight:600;margin:0 0 .25rem}
input{font:inherit;width:100%;box-sizing:border-box;padding:.5rem;border:1px solid #6b737c;border-radius:6px;margin:0 0 1rem}
button{font:inherit;font-weight:600;color:#fff;background:#1d4f91;border:0;border-radius:8px;padding:.75rem 1.25rem;min-height:48px;cursor:pointer}
button:focus-visible{outline:3px solid #1b1b1b;outline-offset:2px}
@media (prefers-color-scheme:dark){body{background:#14181d;color:#eef0f2}button{background:#8fb8f0;color:#10151a}input{background:#1d232a;color:#eef0f2}}
</style>
</head>
<body>
<main>
<h1>{{.title}}</h1>
<p>{{.body}}</p>
<form method="post" action="/review/signin">
<label for="email">{{.email}}</label>
<input type="email" id="email" name="email" autocomplete="email" required>
<button type="submit">{{.send}}</button>
</form>
</main>
</body>
</html>
`))

// ReviewSignedIn is the answer to a review link that worked: a page that goes on to the reviews by itself. It is a page
// and not a redirect because the session cookie is SameSite=Strict: a browser leaves such a cookie out of a redirect that
// began on another site, which is what a tap on a link in web mail is, but sends it when our own page moves on.
// to is where it goes: the caller passes only one of review.Landings.
func ReviewSignedIn(w http.ResponseWriter, to string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_ = signedInTpl.Execute(w, map[string]string{"title": rt("signin_title"), "body": rt("session_open"), "go": rt("session_go"), "to": to})
}

var signedInTpl = template.Must(template.New("signedin").Parse(`<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="0;url={{.to}}">
<title>{{.title}}</title>
<style>
body{margin:0;padding:24px 16px;background:#fff;color:#1b1b1b;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:18px;line-height:1.5}
main{max-width:34rem;margin:0 auto}
a{color:#1d4f91}
@media (prefers-color-scheme:dark){body{background:#14181d;color:#eef0f2}a{color:#8fb8f0}}
</style>
</head>
<body>
<main>
<p>{{.body}} <a href="{{.to}}">{{.go}}</a></p>
</main>
</body>
</html>
`))

// ReviewSessionFailed is the one page for every refused review link: it says so and asks for the address again.
func ReviewSessionFailed(w http.ResponseWriter, status int) {
	emailForm(w, status, rt("session_failed"))
}

// ReviewExpired is the page for a review form without a valid CSRF field or from another origin.
func ReviewExpired(w http.ResponseWriter) {
	Render(w, http.StatusForbidden, Page{Title: rt("title"), Paragraphs: []string{rt("expired")}})
}
