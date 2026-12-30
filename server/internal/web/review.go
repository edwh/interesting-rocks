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
	Title, Icon                  string // what it is about
	Lines                        []string
	Text                         string // the editable wording (details and notes)
	Editable                     bool
	Buttons                      []ReviewButton
	Change                       *ReviewChange // what accepting it does to the map, nil for a note
}

// FixGroup is a place's found-it positions: whether they agree with the pin, their middle, and the newest of them.
type FixGroup struct {
	Lines []string
	Items []string
}

// ReviewGroup is one visit: what one person left at one place on one day, on one card with one form that accepts or
// refuses all of it (decision I-90). Do lists exactly what the card shows, so that the form decides that and nothing
// that came in since; the separate forms of each thing stay in the card, folded away.
type ReviewGroup struct {
	Head     PlaceHead
	Facts    []Fact   // the details: the place's id, the sender's answers, where their phone was (decision I-31), who they are
	Warnings []string // what the phone sent about the place that differs from our data (decision I-80)
	Fixes    *FixGroup
	You      bool // the reviewer's own visit (ShowSenders)
	Pop      *PlacePop
	Author   string // the handle the mute form names
	Items    []ReviewItem
	Photos   []SentCard // the visit's photos that wait to be checked (AddPhotos)
	Comments []SentCard // the visit's comments that wait (AddComments)
	Do       []string   // the things the one form decides: VisitReport, VisitPhoto, VisitComment

	user                         int64
	visit                        string // the person, the place id and the day
	ref                          string // the place id and source: a place's found-it positions are listed on one card only
	day, author, band, placeName string // what the card says, so that the things on the card do not say it again
	hasReport                    bool
}

// By is the card's line: who visited, on which day and, from a report, where the phone was.
func (g ReviewGroup) By() By {
	b := By{Author: g.Author, You: g.You, On: rt("fact.visited"), Day: dayWords(g.day)}
	if g.band != "" {
		b.Where, b.Near = webtext.Get("page.review.band."+g.band), g.band == "at"
	}
	return b
}

// Many says that the card holds more than one thing.
func (g ReviewGroup) Many() bool { return len(g.Do) > 1 }

// Only is the card's one thing when that is a part of a report: it is refused with no reason to choose, so its Reject
// stands beside Accept. Nil for any other card.
func (g ReviewGroup) Only() *ReviewItem {
	if len(g.Do) == 1 && len(g.Items) == 1 {
		return &g.Items[0]
	}
	return nil
}

// Forms says whether the details hold forms: not when the buttons on the card already say it all.
func (g ReviewGroup) Forms() bool { o := g.Only(); return o == nil || o.Editable }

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
		if p.fixed[g.ref] {
			g.Fixes = nil // a place's found-it positions are listed once, on its first card
		} else {
			if p.fixed == nil {
				p.fixed = map[string]bool{}
			}
			p.fixed[g.ref] = true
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
	CSRF     string
	Notice   string // the result of the last form ("" for none)
	Counts   string
	Empty    string
	Kinds    []ReviewOption
	Filter   bool // the filter by kind is shown: not for a single thing
	Groups   []ReviewGroup
	NextURL  string
	Recent   []RecentLine
	T        map[string]string
	Tabs     []ReviewTab // set by ShowWaiting
	Photos   bool        // photos are on: the page may show images
	SpaceLow string      // the warning that photo space is nearly full ("" for none)

	// Set by AddPhotos: the photos that wait stand here with the reports they came with, because a visit is looked at as one.
	CheckHead   string
	Check       []string
	PhotoRecent []UndoLine
	// PlacesHeld says how many new places the rule of places.UnreviewedMax holds back for the owner ("" for none).
	PlacesHeld string
	// Set by AddComments: the comments that wait stand on their visit's card too.
	CommentRecent []UndoLine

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
	p.PhotoRecent = photos.Recent.Lines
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
			g = p.visit(visitKey(it.UserID, it.PlaceID, it.TakenDay), func() ReviewGroup { return c.visit(it.UserID) })
		}
		c.Warnings = newWarnings(c.Warnings, g.Warnings)
		if c.Author != g.author || c.day != g.day || c.place != g.placeName {
			c.Notices = append(c.Notices, c.meta) // not what the card's line says
		}
		if g.hasReport { // the visit's log is on this card
			c.Facts = slices.DeleteFunc(c.Facts, func(f Fact) bool { return f == Fact{rt("fact.visit"), pt("no_visit")} })
		}
		g.Photos = append(g.Photos, c)
		g.Do = append(g.Do, VisitPhoto(c.Key, c.Seen))
	}
}

// AddComments puts the first comments that wait on the page, each on its visit's card (decision I-90): the visit of its
// writer, place and day, or a card of its own.
func (p *ReviewPage) AddComments(in CommentPageInput) {
	page := BuildCommentPage(in)
	p.CommentRecent = page.Recent.Lines
	if len(page.Cards) == 0 {
		return
	}
	p.Empty = ""
	p.comments = in.Pending
	p.count()
	p.T["comment_reason"] = ct("reason")
	for i, c := range page.Cards {
		it := in.Queue[i]
		g := p.visit(visitKey(it.UserID, it.PlaceID, it.Day), func() ReviewGroup { return c.visit(it.UserID) })
		c.Warnings = newWarnings(c.Warnings, g.Warnings)
		if c.Author != g.author || c.day != g.day || c.place != g.placeName {
			c.Notices = append(c.Notices, c.meta)
		}
		g.Comments = append(g.Comments, c)
		g.Do = append(g.Do, VisitComment(c.Key, c.Seen))
	}
	// A visit with a comment the server's checks flagged comes first: it is shown already, and the reviewer should
	// see it soonest (decision I-92). The cards' indexes are not used after this.
	slices.SortStableFunc(p.Groups, func(a, b ReviewGroup) int { return cmpBool(flagged(b), flagged(a)) })
}

func flagged(g ReviewGroup) bool {
	return slices.ContainsFunc(g.Comments, func(c SentCard) bool { return c.flagged })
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

// ShowWaiting puts the bar of tabs on the page, and says on a page with nothing on it when something waits on another.
func (p *ReviewPage) ShowWaiting(n Waiting) {
	p.Tabs = n.Tabs("/review")
	if p.Empty != "" && n.Suggestions+n.Flags+n.Places+n.Comments > 0 {
		p.Empty = rt("empty_here")
	}
}

var reviewTpl = reviewTemplate("review", `{{template "start" .T.title}}{{template "tabs" .Tabs}}{{if .SpaceLow}}<p class="notice">{{.SpaceLow}}</p>
{{end}}{{if .PlacesHeld}}<p class="notice"><a href="/review/places">{{.PlacesHeld}}</a></p>
{{end}}{{if .Notice}}<p class="notice" role="status">{{.Notice}}</p>
{{end}}{{if .Filter}}<form method="get" action="/review" class="row">
<label for="kind">{{.T.show}}</label>
<select id="kind" name="kind">{{range .Kinds}}<option value="{{.Value}}"{{if .Selected}} selected{{end}}>{{.Label}}</option>{{end}}</select>
<button type="submit" class="quiet">{{.T.show}}</button>
</form>
{{end}}{{with .Counts}}<p class="small">{{.}}</p>
{{end}}{{if .Empty}}<p>{{.Empty}}</p>{{end}}{{if .Check}}<details><summary>{{.CheckHead}}</summary><ul>{{range .Check}}<li>{{.}}</li>{{end}}</ul></details>{{end}}
{{range $g := .Groups}}<div class="visit">
{{template "top" .}}{{template "by" .By}}{{template "notices" .Warnings}}{{range .Photos}}<div class="thing">
{{template "notices" .Warnings}}<p class="kind">{{icon "camera"}} {{$.T.photo_kind}} {{with .By.Live}}{{template "pill" .}}{{end}}</p>
<a class="photo" href="{{.ImageURL}}"><img src="{{.ImageURL}}" alt="{{.Alt}}" width="{{.W}}" height="{{.H}}"></a>
{{template "notices" .Notices}}</div>
{{end}}{{range .Comments}}<div class="thing">
{{template "notices" .Warnings}}<p class="kind">{{icon "note"}} {{$.T.comment_kind}} {{with .By.Live}}{{template "pill" .}}{{end}}</p>
<p class="text" dir="auto">{{.Text}}</p>
{{template "notices" .Notices}}</div>
{{end}}{{range .Items}}<div class="thing">
<p class="kind">{{icon .Icon}} {{.Title}}</p>
{{with .Change}}<div class="swap">{{with .Old}}<span class="hide">{{$.T.change_now}}:</span>{{end}}{{if .Old}}<span class="old{{if .None}} none{{end}}">{{.Old}}</span>{{end}}<span class="to">{{if .Old}}{{icon "arrow"}}{{end}}<span class="hide">{{$.T.change_new}}:</span><span class="new">{{if .Turn}}<span style="display:inline-block;transform:rotate({{.Turn}}deg)">{{icon "north"}}</span> {{end}}{{.New}}</span></span></div>
{{with .Extra}}<p class="small said">{{.}}</p>
{{end}}{{with .Note}}<p class="small said">{{.}}</p>
{{end}}{{else}}<p class="text" dir="auto">{{.Text}}</p>
{{end}}{{range .Lines}}<p class="small said">{{.}}</p>
{{end}}</div>
{{end}}<form method="post" action="/review/visit" class="row main">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
{{range .Do}}<input type="hidden" name="do" value="{{.}}">
{{end}}{{with .Only}}<input type="hidden" name="reportId" value="{{.ReportID}}">
<input type="hidden" name="part" value="{{.Part}}">
<input type="hidden" name="item" value="{{.Item}}">
{{end}}<button type="submit" name="decision" value="accept">{{icon "check"}}{{if .Many}}{{$.T.visit_accept_all}}{{else}}{{$.T.visit_accept}}{{end}}</button>
{{if .Only}}<button type="submit" name="decision" value="reject" formaction="/review/decide" class="no">{{icon "cross"}}{{$.T.reject}}</button>
{{end}}</form>
<details class="more"><summary>{{if .Forms}}{{$.T.visit_each}}{{else}}{{$.T.visit_details}}{{end}}</summary>
{{template "facts" .Facts}}{{with .Fixes}}<div class="fixes">
<h3>{{$.T.fixes_head}}</h3>
{{range .Lines}}<p>{{.}}</p>
{{end}}<ul>{{range .Items}}<li>{{.}}</li>{{end}}</ul>
</div>
{{end}}{{if .Forms}}{{range .Photos}}<div class="item">
<p class="kind">{{icon "camera"}} {{$.T.photo_kind}}</p>
{{template "facts" .Facts}}<form method="post" action="/review/photos/decide">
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
<p class="kind">{{icon "note"}} {{$.T.comment_kind}}</p>
{{template "facts" .Facts}}<form method="post" action="/review/comments/decide">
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
<p class="kind">{{icon .Icon}} {{.Title}}</p>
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
{{end}}{{end}}<form method="post" action="/review/mute" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="author" value="{{.Author}}">
<button type="submit" class="quiet">{{icon "mute"}}{{$.T.mute}}</button>
</form>
</details>
</div>
{{end}}
{{if .NextURL}}<p><a href="{{.NextURL}}">{{.T.next}}</a></p>{{end}}
{{if or .Recent .PhotoRecent .CommentRecent}}<h2>{{.T.recent}}</h2>
<p class="small">{{.T.recent_body}}</p>
{{range .PhotoRecent}}<div class="done">
<p>{{.Text}}</p>
<form method="post" action="/review/photos/decide" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="back" value="queue">
<input type="hidden" name="key" value="{{.Key}}">
<button type="submit" name="decision" value="undo" class="quiet">{{$.T.undo}}</button>
</form>
</div>
{{end}}{{range .CommentRecent}}<div class="done">
<p>{{.Text}}</p>
<form method="post" action="/review/comments/decide" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="back" value="queue">
<input type="hidden" name="key" value="{{.Key}}">
<button type="submit" name="decision" value="undo" class="quiet">{{$.T.undo}}</button>
</form>
</div>
{{end}}{{range .Recent}}<div class="done">
<p>{{.Text}}</p>
<form method="post" action="/review/decide" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="reportId" value="{{.ReportID}}">
<input type="hidden" name="part" value="{{.Part}}">
<input type="hidden" name="item" value="{{.Item}}">
<button type="submit" name="decision" value="undo" class="quiet">{{$.T.undo}}</button>
</form>
</div>
{{end}}{{end}}<details><summary>{{.T.unmute}}</summary>
<form method="post" action="/review/unmute" class="row">
<input type="hidden" name="csrf" value="{{.CSRF}}">
<label for="author">{{.T.author}}</label>
<input type="text" id="author" name="author" maxlength="6" autocomplete="off">
<button type="submit" class="quiet">{{.T.unmute}}</button>
</form>
</details>
{{template "end" .CSRF}}`)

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
	var lines []string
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
		g.Items = append(g.Items, fixText(f.FixView, "fixes_item", "day", f.Day))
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
	for _, k := range []string{"title", "show", "text", "mute", "unmute", "author", "next", "recent", "recent_body", "undo", "fixes_head"} {
		p.T[k] = rt(k)
	}
	p.T["change_now"], p.T["change_new"], p.T["reject"] = rt("change.now"), rt("change.new"), rt("reject")
	for _, k := range []string{"accept", "accept_all", "each", "details"} {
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
	p.Filter = q.Pending > 1 || kind != ""
	p.count()
	if len(q.Items) == 0 {
		p.Empty = rt("empty")
	}
	p.reports = map[string]int{}
	for _, it := range q.Items {
		// One card for each visit: the person, the place id and the day (decision I-90). A report's source id is part
		// of which record it means, so two reports for one id with different sources are not one visit.
		g := p.visit(visitKey(it.UserID(), it.PlaceID+"\x00"+it.PlaceSrc, it.Day), func() ReviewGroup {
			ref, facts := it.PlaceID+"\x00"+it.PlaceSrc, []Fact{{rt("fact.place"), it.PlaceID}}
			if it.PlaceSrc != "" {
				facts = append(facts, Fact{rt("fact.source"), it.PlaceSrc})
			}
			g := ReviewGroup{Head: placeHead(it.PlaceName, it.Layer, it.PlaceCheck), Facts: facts, ref: ref, Fixes: fixGroup(fixes[FixKey(it.PlaceID)]),
				Author: it.Author, user: it.UserID(), day: it.Day, author: it.Author, band: it.Band(), placeName: it.PlaceName, hasReport: true}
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
		change, facts := itemChange(it)
		title, icon := itemTitle(it)
		ri := ReviewItem{Item: it.ItemID, ReportID: it.ReportID, Part: it.Part, Author: it.Author, Title: title, Icon: icon, Lines: itemLines(it), Change: change}
		if it.Day == g.day && it.Author == g.author && it.Band() == g.band {
			ri.Lines = without(ri.Lines, metaLine(it)) // the card's line says it
		}
		if f := it.Fix; f != nil {
			// Said once for the parts of a report; a second report of the same day may have another position.
			facts = append(facts, Fact{rt("fact.phone"), fixText(*f, "fix")})
		}
		for _, f := range facts {
			if !slices.Contains(g.Facts, f) {
				g.Facts = append(g.Facts, f)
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
	if q.Next != nil {
		p.NextURL = "/review?cursor=" + url.QueryEscape(*q.Next)
		if kind != "" {
			p.NextURL += "&kind=" + kind
		}
	}
	return p
}

// DoneCodes are the results a decision form can end with, as the server names them in its redirect.
var DoneCodes = []string{"saved", "undone", "not_found", "not_pending", "bad_decision", "bad_text", "ambiguous"}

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
	case "not_found", "not_pending", "bad_decision", "bad_text", "ambiguous":
		return rt("error." + code)
	}
	return ""
}

// RenderReview writes the queue page with its own content security policy: our place pages in the pop-ups, and images
// while photos are on.
func RenderReview(w http.ResponseWriter, p ReviewPage) {
	policy := ReviewPageCSP
	if p.Photos {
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
