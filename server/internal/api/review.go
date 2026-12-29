package api

import (
	"errors"
	"net/http"

	"interestingrocks/internal/review"
)

// Review: E22 to E24 (api.md section 13), for accounts on the allow-list. The HTML pages (review_pages.go) call the
// same functions of package review.
func init() {
	RegisterFeature("review", func(s *Server) []Route {
		return []Route{
			{Pattern: "GET /v1/review/queue", Who: Reviewer, Handler: s.reviewQueue},
			{Pattern: "POST /v1/review/decisions", Who: Reviewer, BodyCap: 16 << 10, Handler: s.reviewDecisions},
			{Pattern: "POST /v1/review/mute", Who: Reviewer, BodyCap: 1 << 10, Handler: s.reviewMute(true)},
			{Pattern: "POST /v1/review/unmute", Who: Reviewer, BodyCap: 1 << 10, Handler: s.reviewMute(false)},
		}
	})
}

// reviewQueue is E22.
func (s *Server) reviewQueue(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, err := intParam(q.Get("limit"), 50, 1, 100, "limit")
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	after, err := review.ParseCursor(q.Get("cursor"))
	if err != nil {
		s.WriteError(w, r, BadRequest("cursor", "cursor is not one this server gave."))
		return
	}
	kind := q.Get("kind")
	if kind != "" && !review.ValidKind(kind) {
		s.WriteError(w, r, BadRequest("kind", "kind is not a part kind."))
		return
	}
	res, err := review.LoadQueue(r.Context(), s.DB, s.Secret, s.reviewTrust(), kind, after, limit)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	review.CheckPlaces(res.Items, s.placeChecker(r.Context())) // each place as our own data has it (decision I-80)
	WriteJSON(w, http.StatusOK, res)
}

type decisionsBody struct {
	Decisions []review.Decision `json:"decisions"`
}

// reviewDecisions is E23: one result per decision, in order.
func (s *Server) reviewDecisions(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	var b decisionsBody
	if err := ReadJSON(r, &b); err != nil {
		s.WriteError(w, r, err)
		return
	}
	if b.Decisions == nil || len(b.Decisions) > review.MaxDecisions {
		s.WriteError(w, r, BadRequest("decisions", "Send 1 to 50 decisions."))
		return
	}
	results := review.Decide(r.Context(), s.DB, s.Clock.Now(), acc.UserID, b.Decisions)
	WriteJSON(w, http.StatusOK, map[string]any{"results": results})
}

type muteBody struct {
	Author *string `json:"author"`
}

// reviewMute is E24.
func (s *Server) reviewMute(mute bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var b muteBody
		if err := ReadJSON(r, &b); err != nil {
			s.WriteError(w, r, err)
			return
		}
		if b.Author == nil {
			s.WriteError(w, r, BadRequest("author", "author is required."))
			return
		}
		err := review.Mute(r.Context(), s.DB, s.Secret, s.Clock.Now(), *b.Author, mute)
		switch {
		case errors.Is(err, review.ErrNotFound):
			s.WriteError(w, r, NotFound())
		case errors.Is(err, review.ErrAmbiguousHandle):
			s.WriteError(w, r, BadRequest("author", "That author handle belongs to more than one account, so nobody was changed."))
		case err != nil:
			s.WriteError(w, r, err)
		default:
			WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
		}
	}
}
