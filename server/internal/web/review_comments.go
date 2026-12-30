package web

import (
	"html/template"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"interestingrocks/internal/comments"
	"interestingrocks/internal/hiding"
	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/webtext"
)

// The comments review page (docs/app/design/comments.md 4.2 E52 and 4.6): /review/comments, with the tabs Waiting and
// Reported. Server rendered, no script, no image; every action a form POST to /review/comments/decide with the CSRF
// field. A comment's text is a text node in a block that keeps its line breaks (white-space: pre-line, dir="auto"):
// html/template escapes it, and nothing in it is ever made a link. There is no field to change the text.

// CommentCard is one comment as the page shows it.
type CommentCard struct {
	Seen                            int64 // on the reported list, the newest report shown
	Key, Heading, Ref, Author, Text string
	Warnings                        []string // what the writer's phone sent about the place that differs from our data (decision I-80)
	Lines                           []string
	Buttons                         []ReviewButton
	Reasons                         []ReviewOption // the choices of "Do not use"; none on the Reported tab

	Loud             []string // the lines the visit card shows; it folds the others away
	Head             PlaceHead
	flagText         string
	facts            []Fact    // the visit card's details
	pop              *PlacePop // the place's page, for the visit card
	meta, place, day string    // what the review page's visit card compares with its own line (decision I-90)
	flagged          bool      // the server's checks found a web or email address or a phone number in it
}

// CommentRecent is a decision that can still be undone.
type CommentRecent struct{ Text, Key string }

// CommentPage is /review/comments.
type CommentPage struct {
	CSRF, Back, Title, Notice, Counts, Empty string
	WaitingURL, ReportedURL                  string
	Check                                    []string
	CheckHead                                string
	Cards                                    []CommentCard
	NextURL                                  string
	Recent                                   []CommentRecent
	RecentBody                               string
	T                                        map[string]string
	PhotoTabs                                *PhotoTabs // the photo tabs while photos are on
	PlacesTab                                string     // the New places tab while places are on
}

// CommentPageInput is what the server loaded for /review/comments.
type CommentPageInput struct {
	Reported   bool // the Reported tab
	CSRF, Done string
	Queue      []comments.Item
	Next       int64
	Pending    int
	Flagged    []comments.Flagged
	Recent     []comments.Recent
	Handle     func(userID int64) string // the review handle of a writer
	Places     *placecheck.Checker       // our own places data (decision I-80); nil or one without a database: none
	Open       map[int64]hiding.Open     // the open reports of the queue's comments, by number (decision I-92)
}

func ct(key string) string { return webtext.Get("page.review.comment." + key) }

// commentReasonLabel is a reason a comment is not used as the reviewer chooses it: the app's own comment.reason.*
// (the words its writer reads), with a capital letter.
func commentReasonLabel(reason string) string {
	w := webtext.Get("comment.reason." + reason)
	first, n := utf8.DecodeRuneInString(w)
	return string(unicode.ToUpper(first)) + w[n:]
}

// DoneCommentCodes are the results a comment decision form can end with, as the server names them in its redirect.
var DoneCommentCodes = []string{"saved", "undone", comments.ErrCodeNotFound, comments.ErrCodeNotPending, comments.ErrCodeBadDecision,
	comments.ErrCodeBadReason, comments.ErrCodeCannotUndo}

// DoneCommentNotice is the sentence for a result code of a comment decision, or "" for anything that is not one.
func DoneCommentNotice(code string) string {
	switch code {
	case "saved":
		return rt("saved")
	case "undone":
		return ct("undone")
	case comments.ErrCodeNotFound, comments.ErrCodeNotPending, comments.ErrCodeBadDecision, comments.ErrCodeBadReason, comments.ErrCodeCannotUndo:
		return ct("error." + code)
	}
	return ""
}

// commentCard is a comment under its place as our own data has it, with a warning where the writer's phone's differs
// (decision I-80): the comment is published on the place id, so the reviewer judges it by that place.
func commentCard(it comments.Item, handle func(int64) string, places *placecheck.Checker) CommentCard {
	pl := places.Check(placecheck.Sent{ID: it.PlaceID, Layer: it.Layer, Name: it.PlaceName,
		Pos: [2]float64{float64(it.PlaceLat5) / 1e5, float64(it.PlaceLon5) / 1e5}, HasPos: true})
	c := CommentCard{Key: it.Key, Heading: pl.Name + " (" + pl.Layer + ")", Ref: webtext.Format("page.review.place_ref", "id", it.PlaceID),
		Warnings: PlaceWarnings(pl), Author: handle(it.UserID), Text: it.Body}
	c.meta = webtext.Format("page.review.comment.meta", "day", it.Day, "created", unixDay(it.CreatedAt), "author", c.Author, "place", pl.Name)
	c.Head, c.facts = placeHead(pl.Name, pl.Layer, &pl), []Fact{{rt("fact.place"), it.PlaceID}}
	c.pop = placePop(pl, "")
	c.place, c.day = pl.Name, it.Day
	c.Lines = append(c.Lines, c.meta,
		webtext.Format("page.review.comment.credit", "credit", it.Credit))
	if names := reports.FlagNames(it.Flags); len(names) > 0 {
		words := make([]string, len(names))
		for i, f := range names {
			words[i] = rt("flag." + f)
		}
		// first, so that the reviewer sees at once why it stands at the top (decision I-92)
		c.flagText = webtext.Format("page.review.flags", "flags", strings.Join(words, ", "))
		c.Lines = append([]string{c.flagText}, c.Lines...)
		c.flagged = true
	}
	return c
}

// BuildCommentPage turns what was loaded into /review/comments, on its Waiting or Reported tab.
func BuildCommentPage(in CommentPageInput) CommentPage {
	p := CommentPage{CSRF: in.CSRF, Back: "waiting", Title: ct("title"), Notice: DoneCommentNotice(in.Done), RecentBody: ct("recent_body"),
		WaitingURL: "/review/comments", ReportedURL: "/review/comments?tab=reported", T: map[string]string{}}
	for k, v := range map[string]string{
		"to_queue": rt("to_queue"), "to_suggestions": rt("to_suggestions"), "tab": ct("tab"), "waiting": ct("waiting"),
		"reported_tab": ct("reported_tab"), "mute": rt("mute"), "next": rt("next"), "recent": rt("recent"), "undo": rt("undo"),
		"reason": ct("reason"), "signout": rt("signout"),
	} {
		p.T[k] = v
	}
	if in.Reported {
		p.Back = "reported"
		p.Counts = webtext.Plural("page.review.comment.flag_counts", len(in.Flagged))
		if len(in.Flagged) == 0 {
			p.Empty = ct("flag_empty")
		}
		for _, f := range in.Flagged {
			c := commentCard(f.Item, in.Handle, in.Places)
			if f.Hidden {
				c.Lines = append(c.Lines, ct("hidden"))
			}
			reasons := make([]string, len(f.Reasons))
			for i, r := range f.Reasons {
				reasons[i] = ct("flag." + r)
			}
			c.Lines = append(c.Lines, webtext.Format("page.review.comment.flag_meta", "count", strconv.Itoa(f.Devices), "day", unixDay(f.Latest),
				"reasons", strings.Join(reasons, ", ")))
			for _, n := range f.Notes {
				c.Lines = append(c.Lines, webtext.Format("page.review.comment.flag_note", "note", n))
			}
			c.Seen = f.Seen
			c.Buttons = []ReviewButton{{"keep", ct("keep")}, {"take_down", ct("take_down")}}
			p.Cards = append(p.Cards, c)
		}
	} else {
		// Comments the server's checks flagged are shown at once like any other, so they come first on the page:
		// the reviewer sees them soonest (decision I-92).
		slices.SortStableFunc(in.Queue, func(a, b comments.Item) int { return cmpBool(b.Flags != 0, a.Flags != 0) })
		p.Counts = webtext.Plural("page.review.comment.counts", in.Pending)
		if len(in.Queue) == 0 {
			p.Empty = ct("empty")
		}
		p.CheckHead = ct("check_head")
		for _, k := range []string{"place", "people", "content", "safe", "copy"} {
			p.Check = append(p.Check, ct("check_"+k))
		}
		for _, it := range in.Queue {
			c := commentCard(it, in.Handle, in.Places)
			open := in.Open[it.Seq]
			c.Lines = append(liveLines(hiding.Comments.ShownUnchecked(it.Agreement), it.Hidden, open, func(r string) string { return ct("flag." + r) }), c.Lines...)
			c.Seen = open.Seen
			c.Buttons = []ReviewButton{{"accept", ct("accept")}, {"reject", ct("reject")}}
			c.Reasons = []ReviewOption{{Value: "", Label: ct("no_reason"), Selected: true}}
			for _, r := range comments.RejectReasons {
				c.Reasons = append(c.Reasons, ReviewOption{Value: r, Label: commentReasonLabel(r)})
			}
			p.Cards = append(p.Cards, c)
		}
		if in.Next != 0 {
			p.NextURL = "/review/comments?cursor=" + strconv.FormatInt(in.Next, 10)
		}
	}
	for _, r := range in.Recent {
		if (r.Decision == "kept") != in.Reported {
			continue // accepts and rejects on the Waiting tab, keeps on the Reported tab
		}
		decision := rt("decision." + r.Decision)
		if r.Decision == "kept" {
			decision = ct("decision.kept")
		}
		p.Recent = append(p.Recent, CommentRecent{Key: r.Key, Text: webtext.Format("page.review.recent_item", "kind", ct("kind"),
			"place", r.PlaceName, "decision", decision, "day", unixDay(r.At))})
	}
	return p
}

var commentTpl = template.Must(template.New("comments").Parse(`<!DOCTYPE html>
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
.text{white-space:pre-line;border-left:4px solid #c9ced4;padding:.25rem .75rem;margin:.5rem 0}
.notice{font-weight:600}
label{font-weight:600}
select{font:inherit;padding:.4rem;border:1px solid #6b737c;border-radius:6px;max-width:100%}
.row{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem;align-items:center}
button{font:inherit;font-weight:600;color:#fff;background:#1d4f91;border:0;border-radius:8px;padding:.5rem 1rem;min-height:44px;cursor:pointer}
button.quiet{background:#5b636b}
button:focus-visible,a:focus-visible{outline:3px solid #1b1b1b;outline-offset:2px}
a{color:#1d4f91}
@media (prefers-color-scheme:dark){body{background:#14181d;color:#eef0f2}.item,.text{border-color:#3a434c}button{background:#8fb8f0;color:#10151a}button.quiet{background:#a9b2bb}a{color:#8fb8f0}select{background:#1d232a;color:#eef0f2}}
</style>
</head>
<body>
<main>
<h1>{{.Title}}</h1>
<p><a href="/review">{{.T.to_queue}}</a> · <a href="/review/suggestions">{{.T.to_suggestions}}</a>{{with .PhotoTabs}} · <a href="/review/photos">{{.Photos}}</a> · <a href="/review/flags">{{.Flags}}</a>{{end}}{{if .PlacesTab}} · <a href="/review/places">{{.PlacesTab}}</a>{{end}} · <a href="/review/comments">{{.T.tab}}</a></p>
<p><a href="{{.WaitingURL}}">{{.T.waiting}}</a> · <a href="{{.ReportedURL}}">{{.T.reported_tab}}</a></p>
{{if .Notice}}<p class="notice" role="status">{{.Notice}}</p>
{{end}}<p>{{.Counts}}</p>
{{if .Empty}}<p>{{.Empty}}</p>
{{end}}{{range .Cards}}<div class="item">
<h2>{{.Heading}}</h2>
<p class="ref">{{.Ref}}</p>
{{range .Warnings}}<p class="notice">{{.}}</p>
{{end}}{{if $.Check}}<h3>{{$.CheckHead}}</h3>
<ul>{{range $.Check}}<li>{{.}}</li>{{end}}</ul>
{{end}}<p class="text" dir="auto">{{.Text}}</p>
{{range .Lines}}<p>{{.}}</p>
{{end}}<form method="post" action="/review/comments/decide" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="back" value="{{$.Back}}">
<input type="hidden" name="key" value="{{.Key}}">{{if .Seen}}
<input type="hidden" name="seen" value="{{.Seen}}">{{end}}
{{if .Reasons}}<label for="r-{{.Key}}">{{$.T.reason}}</label>
<select id="r-{{.Key}}" name="reason">{{range .Reasons}}<option value="{{.Value}}"{{if .Selected}} selected{{end}}>{{.Label}}</option>{{end}}</select>
{{end}}{{range .Buttons}}<button type="submit" name="decision" value="{{.Value}}">{{.Label}}</button>{{end}}
</form>
<form method="post" action="/review/mute" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="back" value="comments">
<input type="hidden" name="author" value="{{.Author}}">
<button type="submit" class="quiet">{{$.T.mute}}</button>
</form>
</div>
{{end}}{{if .NextURL}}<p><a href="{{.NextURL}}">{{.T.next}}</a></p>
{{end}}{{if .Recent}}<h2>{{.T.recent}}</h2>
<p>{{.RecentBody}}</p>
{{range .Recent}}<div class="item">
<p>{{.Text}}</p>
<form method="post" action="/review/comments/decide" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="back" value="{{$.Back}}">
<input type="hidden" name="key" value="{{.Key}}">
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

// RenderCommentPage writes /review/comments, under the pages' own content security policy (default-src 'none').
func RenderCommentPage(w http.ResponseWriter, p CommentPage) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_ = commentTpl.Execute(w, p)
}

// cmpBool orders false before true.
func cmpBool(a, b bool) int {
	switch {
	case a == b:
		return 0
	case a:
		return 1
	}
	return -1
}
