package api

import (
	"errors"
	"net/http"

	"interestingrocks/internal/suggestions"
)

func init() {
	RegisterFeature("suggestions", func(s *Server) []Route {
		return []Route{
			{Pattern: "POST /v1/suggestions", Stores: true, Who: Account, BodyCap: 4 << 10, Handler: s.createSuggestion},
			{Pattern: "GET /v1/suggestions", Who: Account, Handler: s.listSuggestions},
		}
	})
}

// createSuggestion is E17. The limits are counted in the database (they survive a restart).
func (s *Server) createSuggestion(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	var in suggestions.Input
	if err := ReadJSON(r, &in); err != nil {
		s.WriteError(w, r, err)
		return
	}
	now := s.Clock.Now()
	sug, fe := suggestions.Validate(in, now)
	if fe != nil {
		if fe.Missing {
			s.WriteError(w, r, BadRequest(fe.Field, fe.Message))
		} else {
			s.WriteError(w, r, Invalid(fe.Field, fe.Reason, fe.Message))
		}
		return
	}
	res, err := suggestions.Create(r.Context(), s.DB, now, acc.UserID, sug)
	var lim *suggestions.LimitError
	switch {
	case err == nil:
	case errors.Is(err, suggestions.ErrIDConflict):
		s.WriteError(w, r, Errf(http.StatusConflict, CodeIDConflict, "A suggestion with this id already exists with different content."))
		return
	case errors.As(err, &lim):
		s.WriteError(w, r, RateLimited(lim.RetryAfterS))
		return
	default:
		s.WriteError(w, r, err)
		return
	}
	status := http.StatusOK
	if res.Created {
		status = http.StatusCreated
	}
	out := res.Suggestion
	out.Name = "" // E17 answers id, status and day only
	WriteJSON(w, status, map[string]any{"suggestion": out})
}

// listSuggestions is E18.
func (s *Server) listSuggestions(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	list, err := suggestions.List(r.Context(), s.DB.R, acc.UserID)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"suggestions": list})
}
