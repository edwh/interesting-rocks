package web

import (
	"slices"
	"strconv"
	"strings"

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
	Sender     func(userID int64) Sender // what is known of a writer; nil on the reports page, which says it itself
	Places     *placecheck.Checker       // our own places data (decision I-80); nil or one without a database: none
	Open       map[int64]hiding.Open     // the open reports of the queue's comments, by number (decision I-92)
}

func ct(key string) string { return webtext.Get("page.review.comment." + key) }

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

func commentCard(it comments.Item, in CommentPageInput, back string) SentCard {
	c := sentCard(placecheck.Sent{ID: it.PlaceID, Layer: it.Layer, Name: it.PlaceName,
		Pos: [2]float64{float64(it.PlaceLat5) / 1e5, float64(it.PlaceLon5) / 1e5}, HasPos: true}, it.Key, in.Handle(it.UserID), ct("written"), it.Day, in.Places)
	c.Text = it.Body
	c.Action, c.CSRF, c.Back, c.MuteBack = "/review/comments/decide", in.CSRF, back, "comments"
	c.meta = webtext.Format("page.review.comment.meta", "day", it.Day, "created", unixDay(it.CreatedAt), "author", c.Author, "place", c.place)
	c.Facts = []Fact{{rt("fact.credit"), it.Credit}, {rt("fact.sent"), dayOf(it.CreatedAt)}}
	c.flagged = it.Flags != 0
	return c
}

// flagNotice says what the server's checks found in a text, none when nothing.
func flagNotice(flags int) []string {
	names := reports.FlagNames(flags)
	if len(names) == 0 {
		return nil
	}
	words := make([]string, len(names))
	for i, f := range names {
		words[i] = rt("flag." + f)
	}
	return []string{webtext.Format("page.review.flags", "flags", strings.Join(words, ", "))}
}

// BuildCommentPage turns what was loaded into /review/comments, on its Waiting or Reported tab.
func BuildCommentPage(in CommentPageInput) SentPage {
	p := SentPage{CSRF: in.CSRF, Back: "waiting", Title: ct("title"), Notice: DoneCommentNotice(in.Done),
		SubTabs: []SubTab{{"/review/comments", ct("waiting"), !in.Reported}, {"/review/comments?tab=reported", ct("reported_tab"), in.Reported}}}
	if in.Reported {
		p.Back = "reported"
		p.Counts = webtext.Plural("page.review.comment.flag_counts", len(in.Flagged))
		if len(in.Flagged) == 0 {
			p.Empty = ct("flag_empty")
		}
		for _, f := range in.Flagged {
			c := commentCard(f.Item, in, p.Back)
			c.Notices = flagNotice(f.Flags)
			c.reported(f.Hidden, f.Devices, f.Reasons, f.Notes, "comment")
			c.by(in.Sender, f.UserID)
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
			c := commentCard(it, in, p.Back)
			open := in.Open[it.Seq]
			var said []string
			c.By.Live, said = liveNow(hiding.Comments.ShownUnchecked(it.Agreement), it.Hidden, open, func(r string) string { return ct("flag." + r) })
			// what is in the text first, so that the reviewer sees at once why it stands at the top (decision I-92)
			c.Notices = append(flagNotice(it.Flags), said...)
			c.Seen = open.Seen
			c.by(in.Sender, it.UserID)
			c.Buttons = []ReviewButton{{"accept", ct("accept")}, {"reject", ct("reject")}}
			c.Reasons = []ReviewOption{{Value: "", Label: ct("no_reason"), Selected: true}}
			for _, r := range comments.RejectReasons {
				c.Reasons = append(c.Reasons, ReviewOption{Value: r, Label: reasonOption("comment.reason." + r)})
			}
			p.Cards = append(p.Cards, c)
		}
		if in.Next != 0 {
			p.NextURL = "/review/comments?cursor=" + strconv.FormatInt(in.Next, 10)
		}
	}
	p.Recent = UndoList{Body: ct("recent_body"), Action: "/review/comments/decide", CSRF: in.CSRF, Back: p.Back, Field: "key"}
	for _, r := range in.Recent {
		if (r.Decision == "kept") != in.Reported {
			continue // accepts and rejects on the Waiting tab, keeps on the Reported tab
		}
		decision := rt("decision." + r.Decision)
		if r.Decision == "kept" {
			decision = ct("decision.kept")
		}
		p.Recent.Lines = append(p.Recent.Lines, UndoLine{Key: r.Key, Text: webtext.Format("page.review.recent_item", "kind", ct("kind"),
			"place", r.PlaceName, "decision", decision, "day", unixDay(r.At))})
	}
	return p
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
