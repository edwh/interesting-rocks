package web

import (
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"interestingrocks/internal/hiding"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/review"
	"interestingrocks/internal/webtext"
)

// The photo review pages (docs/app/design/photos.md 6.2 E38, 6.4 and 11): /review/photos, the pending photos with
// the checklist above each, and /review/flags, the accepted photos people reported. Server rendered, no script;
// every action a form POST to /review/photos/decide with the CSRF field. Each photo is drawn from
// /review/photos/{key}/d under the review session, so these two pages alone allow img-src 'self'.

// PhotoPageCSP is the content security policy of the pages that show photos: the pages' own (default-src 'none')
// with images from this server only, and our own place pages in the pop-up.
const PhotoPageCSP = "default-src 'none'; img-src 'self'" + reviewPolicyRest

// SpaceLowAt is the share of PHOTO_BUDGET_MB from which the review pages warn that photo space is nearly full.
const SpaceLowAt = 0.8

// PhotoCard is one photo as a photo review page shows it.
type PhotoCard struct {
	Seen                           int64 // on the reported list, the newest report shown
	Key, Heading, Ref, Alt, Author string
	Warnings                       []string // what the phone sent about the place that differs from our data (decision I-80)
	ImageURL                       string
	W, H                           int
	Lines                          []string
	Fix                            *FixLine
	Loud                           []string // the lines the visit card shows; it folds the others away
	Head                           PlaceHead
	facts                          []Fact    // the visit card's details
	Pop                            *PlacePop // the place's page on our site, nil when it has none
	Buttons                        []ReviewButton
	Reasons                        []ReviewOption // the reject choices; none on the flags page

	// What the review page's visit card compares with its own line, to leave out what it would repeat (decision I-90).
	meta, place, day, source, noVisit string
}

// PhotoRecent is one decision that can still be undone.
type PhotoRecent struct{ Text, Key string }

// PhotoPage is /review/photos or /review/flags.
type PhotoPage struct {
	CSRF, Back                   string // Back is "photos" or "flags": where a form returns to
	Title, Notice, Counts, Empty string
	Space, SpaceLow              string
	Check                        []string // the checklist (photos page only)
	CheckHead                    string
	Cards                        []PhotoCard
	NextURL                      string
	Recent                       []PhotoRecent
	RecentBody                   string
	T                            map[string]string
	PlacesTab                    string // the New places tab while places are on
	CommentsTab                  string // the Comments tab while comments are on
}

// PhotoPageInput is what the server loaded for a photo review page.
type PhotoPageInput struct {
	Flags      bool // the reported photos page
	CSRF, Done string
	Queue      []photo.Queued
	Next       int64
	Pending    int
	Flagged    []photo.Flagged
	Recent     []photo.Recent
	Handle     func(userID int64) string // the review handle of an author
	Places     *placecheck.Checker       // our own places data (decision I-80); nil or one without a database: none
	Open       map[int64]hiding.Open     // the open reports of the queue's photos, by number (decision I-92)
	UsedBytes  int64
	BudgetMB   int
}

func pt(key string) string { return webtext.Get("page.review.photo." + key) }

// rejectLabel is a reason a photo is not used as the reviewer chooses it: the app's own photo.reason.* (the words its
// sender reads after "It was not used because"), one key for both, with a capital letter.
func rejectLabel(reason string) string {
	w := webtext.Get("photo.reason." + reason)
	first, n := utf8.DecodeRuneInString(w)
	return string(unicode.ToUpper(first)) + w[n:]
}

func unixDay(t int64) string { return time.Unix(t, 0).UTC().Format("2006-01-02") }

// SpaceLines are the photo space line and, from SpaceLowAt of the budget, the warning ("" when not shown).
func SpaceLines(used int64, budgetMB int) (space, low string) {
	space = webtext.Format("page.review.photo.space", "used", strconv.FormatInt(used>>20, 10), "budget", strconv.Itoa(budgetMB))
	if budgetMB > 0 && float64(used) >= SpaceLowAt*float64(int64(budgetMB)<<20) {
		low = webtext.Format("page.review.photo.space_low", "budget", strconv.Itoa(budgetMB))
	}
	return space, low
}

// photoPosLine is where a photo was taken, seen from the place's pin (ours when our data has the place);
// nil without a position.
func photoPosLine(it photo.Item, pin [2]float64) (string, *FixLine) {
	p := it.Pos
	if p == nil {
		return pt("pos_none"), nil
	}
	to := [2]float64{p.Lat, p.Lon}
	dist := int64(math.Round(reports.DistanceM(pin, to)))
	dir := rt("dir." + review.Compass(review.Bearing(pin, to)))
	var text string
	if p.From == "file" {
		text = webtext.Format("page.review.photo.pos_file", "distance", strconv.FormatInt(dist, 10), "direction", dir)
	} else {
		var acc int64
		if p.AccuracyM != nil {
			acc = *p.AccuracyM
		}
		text = webtext.Format("page.review.photo.pos_phone", "distance", strconv.FormatInt(dist, 10), "direction", dir, "accuracy", strconv.FormatInt(acc, 10))
	}
	return "", &FixLine{Text: text}
}

// photoCard is a photo under its place as our own data has it, with a warning where the phone's differs (decision
// I-80): the photo is published on the place id, so the reviewer judges it by that place.
func photoCard(it photo.Item, handle func(int64) string, places *placecheck.Checker) PhotoCard {
	pl := places.Check(placecheck.Sent{ID: it.PlaceID, Layer: it.Layer, Name: it.PlaceName, Pos: it.PlacePos, HasPos: true})
	c := PhotoCard{
		Key: it.Key, Heading: pl.Name + " (" + pl.Layer + ")", Ref: webtext.Format("page.review.place_ref", "id", it.PlaceID), Warnings: PlaceWarnings(pl),
		Alt: webtext.Format("page.review.photo.alt", "place", pl.Name), Author: handle(it.UserID), ImageURL: "/review/photos/" + it.Key + "/d", W: it.W, H: it.H,
	}
	c.meta = webtext.Format("page.review.photo.meta", "created", unixDay(it.CreatedAt), "author", c.Author, "place", pl.Name,
		"day", it.TakenDay, "source", pt("source."+it.Source))
	c.Head, c.facts = placeHead(pl.Name, pl.Layer, &pl), []Fact{{rt("fact.place"), it.PlaceID}}
	c.Pop = placePop(pl, "see-"+it.Key)
	c.place, c.day, c.source = pl.Name, it.TakenDay, it.Source
	c.Lines = append(c.Lines, c.meta,
		webtext.Format("page.review.photo.credit", "credit", it.Credit))
	if none, fix := photoPosLine(it, pl.Pos); fix != nil {
		c.Fix = fix
	} else {
		c.Lines = append(c.Lines, none)
	}
	return c
}

// DonePhotoCodes are the results a photo decision form can end with, as the server names them in its redirect.
var DonePhotoCodes = []string{"saved", "undone", photo.ErrCodeNotFound, photo.ErrCodeNotPending, photo.ErrCodeBadDecision, photo.ErrCodeBadReason, photo.ErrCodeCannotUndo}

// DonePhotoNotice is the sentence for a result code of a photo decision, or "" for anything that is not one.
func DonePhotoNotice(code string) string {
	switch code {
	case "saved":
		return rt("saved")
	case "undone":
		return pt("undone")
	case photo.ErrCodeNotFound:
		return pt("error.not_found")
	case photo.ErrCodeNotPending:
		return pt("error.not_pending")
	case photo.ErrCodeBadDecision:
		return pt("error.bad_decision")
	case photo.ErrCodeBadReason:
		return pt("error.bad_reason")
	case photo.ErrCodeCannotUndo:
		return pt("error.cannot_undo")
	}
	return ""
}

// BuildPhotoPage turns what was loaded into /review/photos or, with in.Flags, /review/flags.
func BuildPhotoPage(in PhotoPageInput) PhotoPage {
	p := PhotoPage{CSRF: in.CSRF, Back: "photos", Title: pt("title"), Notice: DonePhotoNotice(in.Done), T: map[string]string{}}
	for k, v := range map[string]string{
		"to_queue": rt("to_queue"), "to_suggestions": rt("to_suggestions"), "to_photos": pt("to_photos"), "to_flags": pt("to_flags"),
		"mute": rt("mute"), "next": rt("next"), "recent": rt("recent"), "undo": rt("undo"),
		"reason": pt("reason"), "signout": rt("signout"),
	} {
		p.T[k] = v
	}
	p.Space, p.SpaceLow = SpaceLines(in.UsedBytes, in.BudgetMB)
	p.RecentBody = pt("recent_body")
	if in.Flags {
		p.Back, p.Title = "flags", pt("to_flags")
		p.Counts = webtext.Plural("page.review.photo.flag_counts", len(in.Flagged))
		if len(in.Flagged) == 0 {
			p.Empty = pt("flag_empty")
		}
		for _, f := range in.Flagged {
			c := photoCard(f.Item, in.Handle, in.Places)
			if f.Hidden {
				c.Lines = append(c.Lines, pt("hidden"))
			}
			reasons := make([]string, len(f.Reasons))
			for i, r := range f.Reasons {
				reasons[i] = pt("flag." + r)
			}
			c.Lines = append(c.Lines, webtext.Format("page.review.photo.flag_meta", "count", strconv.Itoa(f.Devices), "day", unixDay(f.Latest),
				"reasons", strings.Join(reasons, ", ")))
			for _, n := range f.Notes {
				c.Lines = append(c.Lines, webtext.Format("page.review.photo.flag_note", "note", n))
			}
			c.Seen = f.Seen
			c.Buttons = []ReviewButton{{"keep", pt("keep")}, {"take_down", pt("take_down")}}
			p.Cards = append(p.Cards, c)
		}
	} else {
		p.Counts = webtext.Plural("page.review.photo.counts", in.Pending)
		if len(in.Queue) == 0 {
			p.Empty = pt("empty")
		}
		p.CheckHead = pt("check_head")
		for _, k := range []string{"place", "faces", "plates", "private", "content", "copy", "abuse"} {
			p.Check = append(p.Check, pt("check_"+k))
		}
		for _, q := range in.Queue {
			c := photoCard(q.Item, in.Handle, in.Places)
			open := in.Open[q.Seq]
			c.Lines = append(liveLines(hiding.Photos.ShownUnchecked(q.Agreement), q.Hidden, open, func(r string) string { return pt("flag." + r) }), c.Lines...)
			c.Seen = open.Seen
			if w, ok := webtext.Lookup("page.review.photo.outcome." + q.Outcome); ok && q.Outcome != "" {
				c.Lines = append(c.Lines, webtext.Format("page.review.photo.visit", "outcome", w))
			} else {
				c.noVisit = pt("no_visit")
				c.Lines = append(c.Lines, c.noVisit)
			}
			c.Buttons = []ReviewButton{{"accept", pt("accept")}, {"reject", pt("reject")}}
			c.Reasons = []ReviewOption{{Value: "", Label: pt("no_reason"), Selected: true}}
			for _, r := range photo.RejectReasons {
				c.Reasons = append(c.Reasons, ReviewOption{Value: r, Label: rejectLabel(r)})
			}
			p.Cards = append(p.Cards, c)
		}
		if in.Next != 0 {
			p.NextURL = "/review/photos?cursor=" + strconv.FormatInt(in.Next, 10)
		}
	}
	for _, r := range in.Recent {
		decision := rt("decision.accepted")
		if r.Decision == "kept" {
			decision = pt("decision.kept")
		}
		if (r.Decision == "kept") != in.Flags {
			continue // accepts on the photos page, keeps on the reported photos page
		}
		p.Recent = append(p.Recent, PhotoRecent{Key: r.Key, Text: webtext.Format("page.review.recent_item", "kind", pt("kind"),
			"place", r.PlaceName, "decision", decision, "day", unixDay(r.At))})
	}
	return p
}

var photoTpl = withPop("photos", `<!DOCTYPE html>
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
.photo img{display:block;max-width:100%;height:auto;margin:.5rem 0;background:#e6e8eb}
.notice{font-weight:600}
label{font-weight:600}
select{font:inherit;padding:.4rem;border:1px solid #6b737c;border-radius:6px;max-width:100%}
.row{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem;align-items:center}
button{font:inherit;font-weight:600;color:#fff;background:#1d4f91;border:0;border-radius:8px;padding:.5rem 1rem;min-height:44px;cursor:pointer}
button.quiet{background:#5b636b}
button:focus-visible,a:focus-visible{outline:3px solid #1b1b1b;outline-offset:2px}
a{color:#1d4f91}
@media (prefers-color-scheme:dark){body{background:#14181d;color:#eef0f2}.item{border-color:#3a434c}button{background:#8fb8f0;color:#10151a}button.quiet{background:#a9b2bb}a{color:#8fb8f0}select{background:#1d232a;color:#eef0f2}}
`+popCSS+`</style>
</head>
<body>
<main>
<h1>{{.Title}}</h1>
<p><a href="/review">{{.T.to_queue}}</a> · <a href="/review/suggestions">{{.T.to_suggestions}}</a> · <a href="/review/photos">{{.T.to_photos}}</a> · <a href="/review/flags">{{.T.to_flags}}</a>{{if .PlacesTab}} · <a href="/review/places">{{.PlacesTab}}</a>{{end}}{{if .CommentsTab}} · <a href="/review/comments">{{.CommentsTab}}</a>{{end}}</p>
{{if .Notice}}<p class="notice" role="status">{{.Notice}}</p>
{{end}}{{if .SpaceLow}}<p class="notice">{{.SpaceLow}}</p>
{{end}}<p>{{.Space}}</p>
<p>{{.Counts}}</p>
{{if .Empty}}<p>{{.Empty}}</p>
{{end}}{{range .Cards}}<div class="item">
<h2>{{.Heading}}</h2>
<p class="ref">{{.Ref}}</p>
{{with .Pop}}{{template "pop" .}}
{{end}}{{range .Warnings}}<p class="notice">{{.}}</p>
{{end}}{{if $.Check}}<h3>{{$.CheckHead}}</h3>
<ul>{{range $.Check}}<li>{{.}}</li>{{end}}</ul>
{{end}}<a class="photo" href="{{.ImageURL}}"><img src="{{.ImageURL}}" alt="{{.Alt}}" width="{{.W}}" height="{{.H}}" loading="lazy"></a>
{{range .Lines}}<p>{{.}}</p>
{{end}}{{with .Fix}}<p class="fix">{{.Text}}</p>
{{end}}<form method="post" action="/review/photos/decide" class="row">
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
<input type="hidden" name="back" value="{{$.Back}}">
<input type="hidden" name="author" value="{{.Author}}">
<button type="submit" class="quiet">{{$.T.mute}}</button>
</form>
</div>
{{end}}{{if .NextURL}}<p><a href="{{.NextURL}}">{{.T.next}}</a></p>
{{end}}{{if .Recent}}<h2>{{.T.recent}}</h2>
<p>{{.RecentBody}}</p>
{{range .Recent}}<div class="item">
<p>{{.Text}}</p>
<form method="post" action="/review/photos/decide" class="row">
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
`)

// RenderPhotoPage writes a photo review page with its own content security policy (images from this server).
func RenderPhotoPage(w http.ResponseWriter, p PhotoPage) {
	w.Header().Set("Content-Security-Policy", PhotoPageCSP)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_ = photoTpl.Execute(w, p)
}
