package api

import (
	"errors"
	"net/http"
	"slices"
	"strconv"

	"interestingrocks/internal/accounts"
	"interestingrocks/internal/comments"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/review"
	"interestingrocks/internal/web"
	"interestingrocks/internal/webtext"
)

// The review of comments, build step 3 of docs/app/design/comments.md (4.2 E50 to E52, 4.6): the reviewer's JSON
// lists and decisions, and the page /review/comments with its tabs Waiting and Reported. Mute is E24, by handle, as
// for reports. With COMMENTS_ENABLED empty none of these routes exists.
func init() {
	RegisterFeature("comment_review", func(s *Server) []Route {
		if !s.Cfg.CommentsEnabled {
			return nil
		}
		return []Route{
			{Pattern: "GET /v1/review/comments", Who: Reviewer, Handler: s.reviewCommentsJSON},
			{Pattern: "GET /v1/review/comment-flags", Who: Reviewer, Handler: s.reviewCommentFlagsJSON},
			{Pattern: "POST /v1/review/comments/decisions", Who: Reviewer, BodyCap: commentDecisionBodyMax, Handler: s.reviewCommentDecision},
			{Pattern: "GET /review/comments", Who: Anyone, Page: true, Handler: s.reviewCommentsPage},
			{Pattern: "POST /review/comments/decide", Who: Anyone, Page: true, Handler: s.reviewForm(s.reviewCommentDecideForm)},
		}
	})
}

// Sizes of the comment review lists.
const (
	commentPageSize        = 20  // comments on one page of /review/comments
	commentQueueDefault    = 50  // E50's default page
	commentQueueMax        = 100 // E50's largest page
	commentFlaggedListMax  = 100 // comments with open reports listed at once
	commentDecisionBodyMax = 1 << 10
)

// reviewCommentItem is a comment as the reviewer sees it in E50: the writer's review handle, the place and its pin
// as our own data has it, with what the phone sent where it differs (decision I-80), the days written and sent, the
// text and its flags by name, and whether reports hide it.
func (s *Server) reviewCommentItem(it comments.Item, places *placecheck.Checker) map[string]any {
	pl := places.Check(placecheck.Sent{ID: it.PlaceID, Layer: it.Layer, Name: it.PlaceName,
		Pos: [2]float64{float64(it.PlaceLat5) / 1e5, float64(it.PlaceLon5) / 1e5}, HasPos: true})
	return map[string]any{
		"key": it.Key, "author": s.handle(it.UserID), "credit": it.Credit,
		"place": placeJSON(it.PlaceID, pl),
		"day":   it.Day, "createdDay": comments.DayOf(it.CreatedAt), "text": it.Body, "flags": it.FlagNames(), "hidden": it.Hidden,
	}
}

// reviewCommentsJSON is E50's queue: pending comments of writers neither muted nor the store reviewer's, oldest first.
func (s *Server) reviewCommentsJSON(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, err := intParam(q.Get("limit"), commentQueueDefault, 1, commentQueueMax, "limit")
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	var after int64
	if c := q.Get("cursor"); c != "" {
		n, e := strconv.ParseInt(c, 10, 64)
		if e != nil || n < 1 {
			s.WriteError(w, r, BadRequest("cursor", "cursor is not one this server gave."))
			return
		}
		after = n
	}
	items, next, pending, err := comments.Queue(r.Context(), s.DB, after, limit)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	out := make([]any, len(items))
	places := s.placeChecker(r.Context())
	for i, it := range items {
		m := s.reviewCommentItem(it, places)
		m["shown"] = it.OwnState() == "shown" // everyone can see it already (decision I-92)
		out[i] = m
	}
	var nextV any
	if next != 0 {
		nextV = strconv.FormatInt(next, 10)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"comments": out, "next": nextV, "pending": pending})
}

// reviewCommentFlagsJSON is E50's reported list: accepted comments with open reports, grouped by comment, the longest
// waiting first, at most 100.
func (s *Server) reviewCommentFlagsJSON(w http.ResponseWriter, r *http.Request) {
	list, err := comments.Flags(r.Context(), s.DB, commentFlaggedListMax)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	out := make([]any, len(list))
	places := s.placeChecker(r.Context())
	for i, f := range list {
		m := s.reviewCommentItem(f.Item, places)
		notes := f.Notes
		if notes == nil {
			notes = []string{}
		}
		m["devices"], m["reasons"], m["notes"], m["firstDay"], m["latestDay"], m["seen"] = f.Devices, f.Reasons, notes, comments.DayOf(f.First), comments.DayOf(f.Latest), f.Seen
		out[i] = m
	}
	WriteJSON(w, http.StatusOK, map[string]any{"comments": out})
}

// decideComment applies a decision; code is "" or an item error of comments.
func (s *Server) decideComment(r *http.Request, reviewerID int64, key, decision, reason string, seen int64) (comments.Item, string, error) {
	it, err := comments.Decide(r.Context(), s.DB, s.Clock.Now(), reviewerID, key, decision, reason, seen)
	var de *comments.DecisionError
	if errors.As(err, &de) {
		return comments.Item{}, de.Code, nil
	}
	return it, "", err
}

// reviewCommentDecision is E51: one decision on one comment. 200 with the new state, or with the item error. The
// body has no field for a text: the reviewer accepts a comment as written or not at all.
func (s *Server) reviewCommentDecision(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	var b photoDecisionBody // { key, decision, reason }: the same shape as E37's
	if err := ReadJSON(r, &b); err != nil {
		s.WriteError(w, r, err)
		return
	}
	switch {
	case b.Key == nil || *b.Key == "":
		s.WriteError(w, r, BadRequest("key", "key is required."))
		return
	case b.Decision == nil:
		s.WriteError(w, r, BadRequest("decision", "decision is required."))
		return
	}
	reason := ""
	if b.Reason != nil {
		reason = *b.Reason
	}
	it, code, err := s.decideComment(r, acc.UserID, *b.Key, *b.Decision, reason, b.Seen)
	switch {
	case err != nil:
		s.WriteError(w, r, err)
	case code != "":
		WriteJSON(w, http.StatusOK, map[string]any{"key": *b.Key, "error": code})
	default:
		WriteJSON(w, http.StatusOK, map[string]any{"key": it.Key, "state": it.State, "reason": it.Reason, "hidden": it.Hidden})
	}
}

// reviewCommentsPage is /review/comments: the Waiting tab (the queue, 20 a page, with the checklist and the
// reviewer's accepts and rejections to undo) or, with tab=reported, the Reported tab (Keep it shown, Take it down,
// and the keeps to undo).
func (s *Server) reviewCommentsPage(w http.ResponseWriter, r *http.Request) {
	sess, acc, ok := s.session(r)
	if !ok {
		toSignIn(w, r)
		return
	}
	ctx := r.Context()
	q := r.URL.Query()
	in := web.CommentPageInput{Reported: q.Get("tab") == "reported", CSRF: review.CSRF(s.Secret, sess.Cookie), Done: q.Get("done"), Handle: s.handle, Places: s.placeChecker(r.Context())}
	var err error
	if in.Reported {
		in.Flagged, err = comments.Flags(ctx, s.DB, commentFlaggedListMax)
	} else {
		var after int64
		if n, e := strconv.ParseInt(q.Get("cursor"), 10, 64); e == nil && n > 0 {
			after = n // a cursor this server did not give: the first page
		}
		in.Queue, in.Next, in.Pending, err = comments.Queue(ctx, s.DB, after, commentPageSize)
		if err == nil {
			in.Open, err = openComments(ctx, s, in.Queue)
		}
	}
	if err == nil {
		in.Recent, err = comments.RecentDecisions(ctx, s.DB, s.Clock.Now(), acc.UserID)
	}
	var used int64
	if err == nil && s.Cfg.PhotosEnabled {
		used, err = photo.Used(ctx, s.DB.R)
	}
	if err != nil {
		s.log.Error("comment review page failed", "req", RequestID(ctx), "err", err.Error())
		web.Render(w, http.StatusInternalServerError, web.Page{Title: webtext.Get("page.review.comment.title")})
		return
	}
	page := web.BuildCommentPage(in)
	if s.Cfg.PhotosEnabled {
		page.PhotoTabs = web.NewPhotoTabs(used, s.Cfg.PhotoBudgetMB)
	}
	page.PlacesTab = web.PlacesTab(s.Cfg.PlacesEnabled)
	web.RenderCommentPage(w, page)
}

// reviewCommentDecideForm is the form of /review/comments: E51 by a form post, then back to the tab with the result.
// The redirect is built from the server's own names and result codes only (design 13).
func (s *Server) reviewCommentDecideForm(w http.ResponseWriter, r *http.Request, _ review.Session, acc accounts.Account) {
	back, sep, prefix := "/review/comments", "?", ""
	switch r.PostForm.Get("back") {
	case "reported":
		back, sep = "/review/comments?tab=reported", "&"
	case "queue":
		back, prefix = "/review", web.CommentDone // a comment on its visit's card (decision I-90)
	}
	decision := r.PostForm.Get("decision")
	_, code, err := s.decideComment(r, acc.UserID, r.PostForm.Get("key"), decision, r.PostForm.Get("reason"), seenOf(r))
	if err != nil {
		s.log.Error("comment decision failed", "req", RequestID(r.Context()), "err", err.Error())
		http.Redirect(w, r, back, http.StatusSeeOther)
		return
	}
	done := "saved"
	switch {
	case code != "":
		done = code
	case decision == "undo":
		done = "undone"
	}
	if !slices.Contains(web.DoneCommentCodes, done) {
		http.Redirect(w, r, back, http.StatusSeeOther)
		return
	}
	http.Redirect(w, r, back+sep+"done="+prefix+done, http.StatusSeeOther)
}
