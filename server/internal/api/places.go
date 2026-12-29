package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"interestingrocks/internal/places"
	"interestingrocks/internal/reports"
)

// New places, build step 2 of docs/app/design/new-places.md (section 4.2): E39 propose, E40 one's own, E41 removal.
// The rules and the store are in package places; this file decodes, calls and encodes. With PLACES_ENABLED empty none
// of these routes exists (404).
func init() {
	RegisterLimiter("place_user", fixed(10, 1.0/60))
	RegisterFeature("places", func(s *Server) []Route {
		if !s.Cfg.PlacesEnabled {
			return nil
		}
		return []Route{
			{Pattern: "POST /v1/places", Stores: true, Who: Account, Limits: []Limit{{"place_user", ByAccount}}, Handler: s.proposePlace},
			{Pattern: "GET /v1/me/places", Who: Account, Handler: s.myPlaces},
			{Pattern: "DELETE /v1/places/{id}", Who: Account, Handler: s.removePlace},
		}
	})
}

// The page size of E40.
const (
	myPlacesDefault = 100
	myPlacesMax     = 500
)

func ownPlace(it places.Item) map[string]any { return it.Own() }

// held says whether the account is past places.UnreviewedMax, so that what its sender is told stays true (decision
// I-92); a failure to tell is logged and taken as not held.
func (s *Server) held(r *http.Request, userID int64) bool {
	h, err := places.AccountHeld(r.Context(), s.DB.R, userID)
	if err != nil {
		s.log.Error("places held failed", "req", RequestID(r.Context()), "err", err.Error())
	}
	return h
}

func placeFault(f *reports.Fault) *Error {
	msg := "The place breaks a rule."
	switch {
	case f.Status == http.StatusBadRequest:
		msg = "The place is missing a field or a field has the wrong type."
	case f.Code == CodeAgreementOutdated:
		msg = "The agreement for places has changed: agree to the new one first."
	}
	return &Error{Status: f.Status, Code: f.Code, Message: msg, Field: f.Field, Reason: f.Reason}
}

// proposePlace is E39: checked against the shared fixtures' rules, idempotent on the client id (201 first, 200 on the
// same record from the same account, 409 id_conflict otherwise), then the limits, in one transaction.
func (s *Server) proposePlace(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	var raw json.RawMessage
	if err := ReadJSON(r, &raw); err != nil {
		s.WriteError(w, r, err)
		return
	}
	now := s.Clock.Now()
	rec, fault := places.ValidateRecordFrom(raw, now, int64(s.Cfg.PlaceAgreementMin), int64(s.Cfg.PlaceAgreement))
	if fault != nil {
		s.WriteError(w, r, placeFault(fault))
		return
	}
	it, created, err := places.Create(r.Context(), s.DB, now, acc.UserID, rec)
	var lim *places.LimitError
	var daily *places.DailyLimitError
	switch {
	case errors.Is(err, places.ErrIDConflict):
		s.WriteError(w, r, Errf(http.StatusConflict, CodeIDConflict, "A place with this id already exists with other content."))
	case errors.Is(err, places.ErrExists):
		s.WriteError(w, r, Errf(http.StatusConflict, CodePlaceExists, "You already added a place of this name here."))
	case errors.As(err, &lim):
		s.WriteError(w, r, &Error{Status: http.StatusConflict, Code: CodePlaceLimit, Message: "The account holds as many places as it may.", Reason: lim.Reason})
	case errors.As(err, &daily):
		s.WriteError(w, r, RateLimited(daily.RetryAfterS))
	case err != nil:
		s.WriteError(w, r, err)
	case created:
		it.Held = s.held(r, acc.UserID)
		WriteJSON(w, http.StatusCreated, map[string]any{"place": ownPlace(it)})
	default:
		it.Held = s.held(r, acc.UserID)
		WriteJSON(w, http.StatusOK, map[string]any{"place": ownPlace(it)})
	}
}

// myPlaces is E40: the caller's own proposals in every state, newest first.
func (s *Server) myPlaces(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	q := r.URL.Query()
	limit, err := intParam(q.Get("limit"), myPlacesDefault, 1, myPlacesMax, "limit")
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
	items, next, err := places.ListOwn(r.Context(), s.DB, acc.UserID, before, limit)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	out := make([]any, len(items))
	held := s.held(r, acc.UserID)
	for i, it := range items {
		it.Held = held
		out[i] = ownPlace(it)
	}
	var nextV any
	if next != 0 {
		nextV = strconv.FormatInt(next, 10)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"places": out, "next": nextV})
}

// removePlace is E41: the sender removes a proposal. Never exported and not accepted, it is deleted; otherwise it is
// released (the place stays, nothing of the person does). 200 {id, removed: "deleted" | "released"}; a repeat, an
// unknown id or another account's is 404, which the phone treats as done.
func (s *Server) removePlace(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	id := r.PathValue("id")
	released, err := places.Remove(r.Context(), s.DB, acc.UserID, id)
	if errors.Is(err, places.ErrNotFound) {
		s.WriteError(w, r, NotFound())
		return
	}
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	how := "deleted"
	if released {
		how = "released"
	}
	WriteJSON(w, http.StatusOK, map[string]any{"id": id, "removed": how})
}
