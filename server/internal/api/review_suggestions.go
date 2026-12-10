package api

import (
	"errors"
	"net/http"

	"interestingrocks/internal/accounts"
	"interestingrocks/internal/review"
	"interestingrocks/internal/suggestions"
	"interestingrocks/internal/web"
	"interestingrocks/internal/webtext"
)

// E25 (api.md 13.4): the reviewer's list of data-source suggestions and the status change, as JSON for a reviewer's
// device and as the page /review/suggestions for a review browser session. Both call package suggestions.
func init() {
	RegisterFeature("review_suggestions", func(s *Server) []Route {
		return []Route{
			{Pattern: "GET /v1/review/suggestions", Who: Reviewer, Handler: s.reviewSuggestionList},
			{Pattern: "POST /v1/review/suggestions/{id}", Who: Reviewer, BodyCap: 1 << 10, Handler: s.reviewSuggestionSet},
			{Pattern: "GET /review/suggestions", Who: Anyone, Page: true, Handler: s.reviewSuggestionsPage},
			{Pattern: "POST /review/suggestions", Who: Anyone, Page: true, Handler: s.reviewForm(s.reviewSuggestionsForm)},
		}
	})
}

func (s *Server) handle(userID int64) string { return review.Handle(s.Secret, userID) }

// reviewSuggestionList is E25 GET: status (default new), cursor (the item of the last suggestion of the page before,
// as this server gave it), limit 1 to 100.
func (s *Server) reviewSuggestionList(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	status := q.Get("status")
	if status == "" {
		status = "new"
	}
	if !suggestions.ValidStatus(status) {
		s.WriteError(w, r, BadRequest("status", "status is not a suggestion status."))
		return
	}
	limit, err := intParam(q.Get("limit"), 50, 1, 100, "limit")
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	after := int64(0)
	if c := q.Get("cursor"); c != "" {
		n, ok := suggestions.ParseItem(c)
		if !ok {
			s.WriteError(w, r, BadRequest("cursor", "cursor is not one this server gave."))
			return
		}
		after = n
	}
	items, more, err := suggestions.ReviewList(r.Context(), s.DB.R, s.handle, status, after, limit)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	var next *string
	if more {
		next = &items[len(items)-1].Item // the next page starts after the last one shown
	}
	WriteJSON(w, http.StatusOK, map[string]any{"suggestions": items, "next": next})
}

type suggestionStatusBody struct {
	Status *string `json:"status"`
	Item   string  `json:"item"`
}

// reviewSuggestionSet is E25 POST.
func (s *Server) reviewSuggestionSet(w http.ResponseWriter, r *http.Request) {
	var b suggestionStatusBody
	if err := ReadJSON(r, &b); err != nil {
		s.WriteError(w, r, err)
		return
	}
	if b.Status == nil {
		s.WriteError(w, r, BadRequest("status", "status is required."))
		return
	}
	err := suggestions.SetStatus(r.Context(), s.DB, s.Clock.Now(), r.PathValue("id"), b.Item, *b.Status)
	switch {
	case errors.Is(err, suggestions.ErrAmbiguous):
		s.WriteError(w, r, BadRequest("item", "That id belongs to more than one suggestion: send the item from the list, so that nobody else's is changed."))
	case errors.Is(err, suggestions.ErrBadStatus):
		s.WriteError(w, r, Invalid("status", "bad_value", "status must be seen, accepted, declined or done."))
	case errors.Is(err, suggestions.ErrNotFound):
		s.WriteError(w, r, NotFound())
	case err != nil:
		s.WriteError(w, r, err)
	default:
		WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
	}
}

// reviewSuggestionsPage is GET /review/suggestions: 50 a page of one status.
func (s *Server) reviewSuggestionsPage(w http.ResponseWriter, r *http.Request) {
	sess, _, ok := s.session(r)
	if !ok {
		toSignIn(w, r)
		return
	}
	q := r.URL.Query()
	status := q.Get("status")
	if !suggestions.ValidStatus(status) {
		status = "new"
	}
	after, ok := suggestions.ParseItem(q.Get("cursor"))
	if !ok {
		after = 0 // none, or not one this server gave: the first page
	}
	items, more, err := suggestions.ReviewList(r.Context(), s.DB.R, s.handle, status, after, 50)
	if err != nil {
		s.log.Error("review suggestions page failed", "req", RequestID(r.Context()), "err", err.Error())
		web.Render(w, http.StatusInternalServerError, web.Page{Title: webtext.Get("page.review.suggestions.title")})
		return
	}
	page := web.BuildSuggestionsPage(items, status, more, q.Get("done"), review.CSRF(s.Secret, sess.Cookie))
	page.PlacesTab = web.PlacesTab(s.Cfg.PlacesEnabled)
	page.CommentsTab = web.CommentsTab(s.Cfg.CommentsEnabled)
	web.RenderSuggestions(w, page)
}

// reviewSuggestionsForm is POST /review/suggestions (fields id and status, after the session, origin and CSRF
// checks of reviewForm). The browser goes back to the list with the result; the redirect target is one of two
// constants.
func (s *Server) reviewSuggestionsForm(w http.ResponseWriter, r *http.Request, _ review.Session, _ accounts.Account) {
	err := suggestions.SetStatus(r.Context(), s.DB, s.Clock.Now(), r.PostForm.Get("id"), r.PostForm.Get("item"), r.PostForm.Get("status"))
	if err != nil {
		if !errors.Is(err, suggestions.ErrNotFound) && !errors.Is(err, suggestions.ErrBadStatus) && !errors.Is(err, suggestions.ErrAmbiguous) {
			s.log.Error("review suggestion status failed", "req", RequestID(r.Context()), "err", err.Error())
		}
		http.Redirect(w, r, "/review/suggestions?done=error", http.StatusSeeOther)
		return
	}
	http.Redirect(w, r, "/review/suggestions?done=saved", http.StatusSeeOther)
}
