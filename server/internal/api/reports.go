package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"interestingrocks/internal/config"
	"interestingrocks/internal/ratelimit"
	"interestingrocks/internal/reports"
)

// Reports: E11 to E14 (api.md section 8). The rules live in package reports; this file decodes, calls, encodes.
func init() {
	RegisterLimiter("report_user", func(*config.Config) ratelimit.Config {
		return ratelimit.Config{Capacity: 30, RefillPerSecond: 1.0 / 120}
	})
	RegisterFeature("reports", func(s *Server) []Route {
		return []Route{
			{Pattern: "POST /v1/reports", Who: Account, BodyCap: 16 << 10, Limits: []Limit{{"report_user", ByAccount}}, Handler: s.createReport},
			{Pattern: "GET /v1/reports", Who: Account, Handler: s.listReports},
			{Pattern: "GET /v1/reports/{id}", Who: Account, Handler: s.getReport},
			{Pattern: "DELETE /v1/reports/{id}", Who: Account, Handler: s.withdrawReport},
		}
	})
	RegisterPrune("reports", func(ctx context.Context, s *Server) error {
		res, err := reports.Prune(ctx, s.DB, s.Clock.Now())
		s.log.Info("pruned", "step", "reports", "stale", res.Stale, "deleted", res.Deleted)
		return err
	})
}

// faultError turns a validation refusal into the one error shape.
func faultError(f *reports.Fault) *Error {
	msg := "The report breaks a rule."
	if f.Status == http.StatusBadRequest {
		msg = "The report is missing a field or a field has the wrong type."
	}
	return &Error{Status: f.Status, Code: f.Code, Message: msg, Field: f.Field, Reason: f.Reason}
}

func (s *Server) reportError(w http.ResponseWriter, r *http.Request, err error) {
	var daily *reports.DailyLimitError
	switch {
	case errors.Is(err, reports.ErrIDConflict):
		s.WriteError(w, r, Errf(http.StatusConflict, CodeIDConflict, "A report with this id already exists with different content."))
	case errors.Is(err, reports.ErrTooManyForPlace):
		s.WriteError(w, r, Errf(http.StatusConflict, CodeTooManyForPlace, "More than 5 reports for one place on one day."))
	case errors.Is(err, reports.ErrReportLimit):
		s.WriteError(w, r, Errf(http.StatusConflict, CodeReportLimit, "The account holds the most active reports it may."))
	case errors.Is(err, reports.ErrNotFound):
		s.WriteError(w, r, NotFound())
	case errors.As(err, &daily):
		s.WriteError(w, r, RateLimited(daily.RetryAfterS))
	default:
		s.WriteError(w, r, err)
	}
}

// logRecompute logs a status recompute that failed after the report was stored; the answer is unchanged.
func (s *Server) logRecompute(r *http.Request, err error) bool {
	var re *reports.RecomputeError
	if errors.As(err, &re) {
		s.log.Error("status recompute failed", "req", RequestID(r.Context()), "err", re.Err.Error())
		return true
	}
	return false
}

// createReport is E11: idempotent on the client-made id (201 first, 200 on an identical repeat, 409 otherwise).
func (s *Server) createReport(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	var raw json.RawMessage
	if err := ReadJSON(r, &raw); err != nil {
		s.WriteError(w, r, err)
		return
	}
	now := s.Clock.Now()
	rep, fault := reports.Validate(raw, now)
	if fault != nil {
		s.WriteError(w, r, faultError(fault))
		return
	}
	it, created, err := reports.Create(r.Context(), s.DB, now, acc.UserID, rep)
	if err != nil && !s.logRecompute(r, err) {
		s.reportError(w, r, err)
		return
	}
	code := http.StatusOK
	if created {
		code = http.StatusCreated
	}
	WriteJSON(w, code, map[string]any{"report": it.Summary()})
}

// listReports is E12: the caller's own reports, newest first.
func (s *Server) listReports(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	q := r.URL.Query()
	limit, err := intParam(q.Get("limit"), 50, 1, 100, "limit")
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
	place := q.Get("place")
	if place != "" && !reports.PlaceIDRE.MatchString(place) {
		s.WriteError(w, r, BadRequest("place", "place is not a place id."))
		return
	}
	items, next, err := reports.List(r.Context(), s.DB, s.Clock.Now(), acc.UserID, place, before, limit)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	out := make([]any, len(items))
	for i, it := range items {
		out[i] = it.Listed()
	}
	var nextV any
	if next != 0 {
		nextV = strconv.FormatInt(next, 10)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"reports": out, "next": nextV})
}

// getReport is E13: one of the caller's own reports; anyone else's id is 404.
func (s *Server) getReport(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	it, err := reports.Get(r.Context(), s.DB, acc.UserID, r.PathValue("id"))
	if err != nil {
		s.reportError(w, r, err)
		return
	}
	WriteJSON(w, http.StatusOK, it.Listed())
}

// withdrawReport is E14: idempotent; it answers the E13 shape with status withdrawn.
func (s *Server) withdrawReport(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	it, err := reports.Withdraw(r.Context(), s.DB, s.Clock.Now(), acc.UserID, r.PathValue("id"))
	if err != nil && !s.logRecompute(r, err) {
		s.reportError(w, r, err)
		return
	}
	WriteJSON(w, http.StatusOK, it.Listed())
}

// intParam reads an optional integer query parameter with a default and bounds.
func intParam(v string, def, min, max int, field string) (int, error) {
	if v == "" {
		return def, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return 0, BadRequest(field, field+" must be a whole number.")
	}
	if n < min || n > max {
		return 0, &Error{Status: http.StatusBadRequest, Code: CodeBadRequest, Message: field + " is out of range.", Field: field, Reason: "out_of_range"}
	}
	return n, nil
}
