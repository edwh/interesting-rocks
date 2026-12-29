package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"interestingrocks/internal/comments"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/tokens"
)

// Comments on a place, build step 2 of docs/app/design/comments.md (section 4.2): E45 write, E46 a place's accepted
// comments, E47 one's own, E48 removal, E49 a report. The rules and the store are in package comments; this file
// decodes, calls and encodes. With COMMENTS_ENABLED empty none of these routes exists (404).
func init() {
	RegisterLimiter("comment_user", fixed(10, 1.0/60))
	RegisterFeature("comments", func(s *Server) []Route {
		if !s.Cfg.CommentsEnabled {
			return nil
		}
		return []Route{
			{Pattern: "POST /v1/comments", Stores: true, Who: Account, Limits: []Limit{{"comment_user", ByAccount}}, Handler: s.writeComment},
			{Pattern: "GET /v1/places/{placeId}/comments", Who: Device, Handler: s.placeComments},
			{Pattern: "GET /v1/me/comments", Who: Account, Handler: s.myComments},
			{Pattern: "DELETE /v1/comments/{id}", Who: Account, Handler: s.removeComment},
			// flag_device is the one limiter of reports, photos and comments together (comments.md 4.4).
			{Pattern: "POST /v1/comments/{key}/flags", Stores: true, Who: Device, BodyCap: 4 << 10, Limits: []Limit{{"flag_device", ByDevice}, {"flag_ip", ByIP}}, Handler: s.flagComment},
		}
	})
	// The prune runs whatever COMMENTS_ENABLED says (finding P6 of the review of 10 December 2026), so rows and reports
	// left from a time comments were on go as the privacy notice promises.
	RegisterPrune("comments", func(ctx context.Context, s *Server) error {
		expired, removed, flags, err := comments.Prune(ctx, s.DB, s.Clock.Now())
		s.log.Info("pruned", "step", "comments", "expired", expired, "removed_rows", removed, "flags", flags)
		return err
	})
}

// The page size of E47.
const (
	myCommentsDefault = 100
	myCommentsMax     = 500
)

func commentFault(f *reports.Fault) *Error {
	msg := "The comment breaks a rule."
	switch {
	case f.Status == http.StatusBadRequest:
		msg = "The comment is missing a field or a field has the wrong type."
	case f.Code == CodeAgreementOutdated:
		msg = "The agreement for comments has changed: agree to the new one first."
	}
	return &Error{Status: f.Status, Code: f.Code, Message: msg, Field: f.Field, Reason: f.Reason}
}

// writeComment is E45: checked against the shared fixtures' rules, idempotent on the account and the client id (201
// first, 200 on the same record, 409 id_conflict for other content), then the limits, in one transaction. A muted
// writer is answered exactly the same.
func (s *Server) writeComment(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	var raw json.RawMessage
	if err := ReadJSON(r, &raw); err != nil {
		s.WriteError(w, r, err)
		return
	}
	now := s.Clock.Now()
	rec, fault := comments.ValidateRecord(raw, now, int64(s.Cfg.CommentAgreementMin), int64(s.Cfg.CommentAgreement))
	if fault != nil {
		s.WriteError(w, r, commentFault(fault))
		return
	}
	it, created, err := comments.Create(r.Context(), s.DB, now, acc.UserID, rec, tokens.New(16))
	var lim *comments.LimitError
	var daily *comments.DailyLimitError
	switch {
	case errors.Is(err, comments.ErrIDConflict):
		s.WriteError(w, r, Errf(http.StatusConflict, CodeIDConflict, "A comment with this id already exists with other content."))
	case errors.Is(err, comments.ErrExists):
		s.WriteError(w, r, Errf(http.StatusConflict, CodeCommentExists, "You already wrote this about this place."))
	case errors.As(err, &lim):
		s.WriteError(w, r, &Error{Status: http.StatusConflict, Code: CodeCommentLimit, Message: "The account holds as many comments as it may.", Reason: lim.Reason})
	case errors.As(err, &daily):
		s.WriteError(w, r, RateLimited(daily.RetryAfterS))
	case err != nil:
		s.WriteError(w, r, err)
	case created:
		WriteJSON(w, http.StatusCreated, map[string]any{"comment": it.Own()})
	default:
		WriteJSON(w, http.StatusOK, map[string]any{"comment": it.Own()})
	}
}

// placeComments is E46: what everyone sees of a place's comments. No id, position, address or review handle; author
// is the one of E33 for the same account.
func (s *Server) placeComments(w http.ResponseWriter, r *http.Request) {
	place := r.PathValue("placeId")
	if !reports.PlaceIDRE.MatchString(place) {
		s.WriteError(w, r, BadRequest("placeId", "placeId is not a place id."))
		return
	}
	items, more, err := comments.OfPlace(r.Context(), s.DB, place)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	out := make([]any, len(items))
	for i, it := range items {
		out[i] = map[string]any{"key": it.Key, "text": it.Body, "credit": it.Credit, "licence": it.Licence, "day": it.Day, "author": s.publicAuthor(it.UserID)}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"comments": out, "more": more, "day": s.Clock.Now().UTC().Format("2006-01-02")})
}

// myComments is E47: the caller's own comments in every state, newest first.
func (s *Server) myComments(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	q := r.URL.Query()
	limit, err := intParam(q.Get("limit"), myCommentsDefault, 1, myCommentsMax, "limit")
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	var before int64
	if c := q.Get("cursor"); c != "" {
		n, e := strconv.ParseInt(c, 10, 64)
		if e != nil || n < 1 {
			s.WriteError(w, r, BadRequest("cursor", "cursor is not one this server gave."))
			return
		}
		before = n
	}
	items, next, err := comments.ListOwn(r.Context(), s.DB, acc.UserID, before, limit)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	out := make([]any, len(items))
	for i, it := range items {
		out[i] = it.Own()
	}
	var nextV any
	if next != 0 {
		nextV = strconv.FormatInt(next, 10)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"comments": out, "next": nextV})
}

// removeComment is E48: the writer removes a comment in any state; idempotent (200 with the removed item while the
// row is kept); an unknown id or another account's is 404, which the phone treats as done.
func (s *Server) removeComment(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	it, err := comments.Remove(r.Context(), s.DB, s.Clock.Now(), acc.UserID, r.PathValue("id"))
	if errors.Is(err, comments.ErrNotFound) {
		s.WriteError(w, r, NotFound())
		return
	}
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"comment": it.Own()})
}

// flagComment is E49: a device, signed in or not, reports an accepted comment. One report per device and comment (a
// repeat is 200 and changes nothing); three devices' open reports hide the comment until the reviewer decides. 404
// for any key that is not an accepted comment, the same for every reason.
func (s *Server) flagComment(w http.ResponseWriter, r *http.Request) {
	dev, _ := DeviceFrom(r.Context())
	key := r.PathValue("key")
	if !keyRE.MatchString(key) {
		s.WriteError(w, r, NotFound())
		return
	}
	reason, note, err := readFlagBody(r, comments.FlagReasons)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	_, err = comments.Flag(r.Context(), s.DB, s.Clock.Now(), key, dev.ID, reason, note)
	switch {
	case errors.Is(err, comments.ErrNotFound):
		s.WriteError(w, r, NotFound())
	case err != nil:
		s.WriteError(w, r, err)
	default:
		WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
	}
}
