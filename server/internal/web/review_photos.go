package web

import (
	"math"
	"strconv"
	"time"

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
	Sender     func(userID int64) Sender // what is known of an author; nil on the reports page, which says it itself
	Places     *placecheck.Checker       // our own places data (decision I-80); nil or one without a database: none
	Open       map[int64]hiding.Open     // the open reports of the queue's photos, by number (decision I-92)
	UsedBytes  int64
	BudgetMB   int
}

func pt(key string) string { return webtext.Get("page.review.photo." + key) }

func unixDay(t int64) string { return time.Unix(t, 0).UTC().Format("2006-01-02") }

// SpaceLines are the photo space line and, from SpaceLowAt of the budget, the warning ("" when not shown).
func SpaceLines(used int64, budgetMB int) (space, low string) {
	space = webtext.Format("page.review.photo.space", "used", strconv.FormatInt(used>>20, 10), "budget", strconv.Itoa(budgetMB))
	if budgetMB > 0 && float64(used) >= SpaceLowAt*float64(int64(budgetMB)<<20) {
		low = webtext.Format("page.review.photo.space_low", "budget", strconv.Itoa(budgetMB))
	}
	return space, low
}

// photoWhere is where a photo was taken, seen from the place's pin (ours when our data has the place), and whether that is
// at the place. "" without a position.
func photoWhere(it photo.Item, pin [2]float64) (where string, near bool) {
	p := it.Pos
	if p == nil {
		return "", false
	}
	to := [2]float64{p.Lat, p.Lon}
	v := review.FixView{DistanceM: int64(math.Round(reports.DistanceM(pin, to))), Bearing: review.Bearing(pin, to)}
	near = v.DistanceM <= placecheck.PosWarnM
	if p.From == "file" {
		return webtext.Format("page.review.photo.pos_file", "distance", strconv.FormatInt(v.DistanceM, 10), "direction", rt("dir."+review.Compass(v.Bearing))), near
	}
	if p.AccuracyM != nil {
		v.AccuracyM = *p.AccuracyM
	}
	return fixText(v, "fix"), near
}

func photoCard(it photo.Item, in PhotoPageInput, back string) SentCard {
	sent := placecheck.Sent{ID: it.PlaceID, Layer: it.Layer, Name: it.PlaceName, Pos: it.PlacePos, HasPos: true}
	c := sentCard(sent, it.Key, in.Handle(it.UserID), pt("taken"), it.TakenDay, in.Places)
	c.Alt, c.ImageURL, c.W, c.H = webtext.Format("page.review.photo.alt", "place", c.place), "/review/photos/"+it.Key+"/d", it.W, it.H
	c.Action, c.CSRF, c.Back, c.MuteBack = "/review/photos/decide", in.CSRF, back, back
	c.meta = webtext.Format("page.review.photo.meta", "created", unixDay(it.CreatedAt), "author", c.Author, "place", c.place, "day", it.TakenDay)
	c.By.Where, c.By.Near = photoWhere(it, in.Places.Check(sent).Pos)
	where := c.By.Where
	if where == "" {
		where = pt("pos_none")
	}
	c.Facts = []Fact{{rt("fact.credit"), it.Credit}, {rt("fact.source"), pt("source." + it.Source)}, {rt("fact.phone"), where}, {rt("fact.sent"), dayOf(it.CreatedAt)}}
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
func BuildPhotoPage(in PhotoPageInput) SentPage {
	p := SentPage{CSRF: in.CSRF, Back: "photos", Title: pt("title"), Notice: DonePhotoNotice(in.Done)}
	p.Space, p.SpaceLow = SpaceLines(in.UsedBytes, in.BudgetMB)
	if in.Flags {
		p.Back, p.Title = "flags", pt("to_flags")
		p.Counts = webtext.Plural("page.review.photo.flag_counts", len(in.Flagged))
		if len(in.Flagged) == 0 {
			p.Empty = pt("flag_empty")
		}
		for _, f := range in.Flagged {
			c := photoCard(f.Item, in, p.Back)
			c.reported(f.Hidden, f.Devices, f.Reasons, f.Notes, "photo")
			c.by(in.Sender, f.UserID)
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
			c := photoCard(q.Item, in, p.Back)
			open := in.Open[q.Seq]
			c.By.Live, c.Notices = liveNow(hiding.Photos.ShownUnchecked(q.Agreement), q.Hidden, open, func(r string) string { return pt("flag." + r) })
			c.Seen = open.Seen
			visit := pt("no_visit")
			if w, ok := webtext.Lookup("page.review.photo.outcome." + q.Outcome); ok && q.Outcome != "" {
				visit = w
			}
			c.Facts = append(c.Facts, Fact{rt("fact.visit"), visit})
			c.by(in.Sender, q.UserID)
			c.Buttons = []ReviewButton{{"accept", pt("accept")}, {"reject", pt("reject")}}
			c.Reasons = []ReviewOption{{Value: "", Label: pt("no_reason"), Selected: true}}
			for _, r := range photo.RejectReasons {
				c.Reasons = append(c.Reasons, ReviewOption{Value: r, Label: reasonOption("photo.reason." + r)})
			}
			p.Cards = append(p.Cards, c)
		}
		if in.Next != 0 {
			p.NextURL = "/review/photos?cursor=" + strconv.FormatInt(in.Next, 10)
		}
	}
	p.Recent = UndoList{Body: pt("recent_body"), Action: "/review/photos/decide", CSRF: in.CSRF, Back: p.Back, Field: "key"}
	for _, r := range in.Recent {
		decision := rt("decision.accepted")
		if r.Decision == "kept" {
			decision = pt("decision.kept")
		}
		if (r.Decision == "kept") != in.Flags {
			continue // accepts on the photos page, keeps on the reported photos page
		}
		p.Recent.Lines = append(p.Recent.Lines, UndoLine{Key: r.Key, Text: webtext.Format("page.review.recent_item", "kind", pt("kind"),
			"place", r.PlaceName, "decision", decision, "day", unixDay(r.At))})
	}
	return p
}
