package api

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"interestingrocks/internal/privacy"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/status"
	"interestingrocks/internal/store"
)

// Community status: E15 and E16 (api.md section 9). Any registered device may read it.
func init() {
	RegisterFeature("status", func(s *Server) []Route {
		return []Route{
			{Pattern: "GET /v1/status", Who: Device, Handler: s.statusByIDs},
			{Pattern: "GET /v1/status/changes", Who: Device, Handler: s.statusChanges},
		}
	})
	// Account deletion marks the places of the account's reports due in its own transaction (privacy.DeleteAccountTx).
	privacy.OnPlacesChanged("status", func(ctx context.Context, db *store.DB, now time.Time, _ []string) error {
		return status.Settle(ctx, db, now)
	})
	// The sweeps of design 7.3 (removal markers are pruned by the retention step, package prune). The maturity sweep
	// runs at the top of every hour; the daily prune runs it too, which catches up after the server was stopped
	// (it is idempotent). With MinAccountAge 48 hours (decisions.md I-08 revised) it is what makes a new account's
	// reports count once the account is two days old.
	RegisterHourly("maturity", func(ctx context.Context, s *Server) error {
		matured, err := status.MaturitySweep(ctx, s.DB, s.Clock.Now())
		s.log.Info("hourly", "job", "maturity", "matured", matured)
		return errors.Join(err, status.Settle(ctx, s.DB, s.Clock.Now()))
	})
	RegisterPrune("status", func(ctx context.Context, s *Server) error {
		now := s.Clock.Now()
		matured, err1 := status.MaturitySweep(ctx, s.DB, now)
		windowed, err2 := status.WindowSweep(ctx, s.DB, now)
		published, err3 := status.Publish(ctx, s.DB, now)
		s.log.Info("pruned", "step", "status", "matured", matured, "windowed", windowed, "published", published)
		return errors.Join(err1, err2, err3)
	})
}

// statusByIDs is E15: 1 to 100 place ids; places with no record are absent.
func (s *Server) statusByIDs(w http.ResponseWriter, r *http.Request) {
	raw := r.URL.Query().Get("ids")
	ids := strings.Split(raw, ",")
	if raw == "" || len(ids) > 100 {
		s.WriteError(w, r, BadRequest("ids", "ids must list 1 to 100 place ids."))
		return
	}
	for _, id := range ids {
		if !reports.PlaceIDRE.MatchString(id) {
			s.WriteError(w, r, BadRequest("ids", "ids holds something that is not a place id."))
			return
		}
	}
	recs, asOf, err := status.ByIDs(r.Context(), s.DB, ids)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"status": recs, "asOf": asOf})
}

// statusChanges is E16: everything that changed after the cursor, oldest first, with removal markers.
func (s *Server) statusChanges(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	var since int64
	if v := q.Get("since"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n < 0 {
			s.WriteError(w, r, BadRequest("since", "since is not a cursor this server gave."))
			return
		}
		since = n
	}
	limit, err := intParam(q.Get("limit"), 500, 1, 1000, "limit")
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	items, cursor, more, err := status.Changes(r.Context(), s.DB, since, limit)
	if errors.Is(err, status.ErrCursorAhead) {
		s.WriteError(w, r, Errf(http.StatusConflict, CodeCursorMismatch, "The cursor is ahead of the server. Start again from no cursor."))
		return
	}
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"items": items, "cursor": cursor, "more": more})
}
