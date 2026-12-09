package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"

	"interestingrocks/internal/config"
	"interestingrocks/internal/ratelimit"
	"interestingrocks/internal/syncstore"
)

// Sync of visited and wishlist: E10 (api.md section 7). The rules live in package syncstore.
func init() {
	RegisterLimiter("sync_user", func(*config.Config) ratelimit.Config {
		return ratelimit.Config{Capacity: 12, RefillPerSecond: 0.1}
	})
	RegisterFeature("sync", func(s *Server) []Route {
		return []Route{
			{Pattern: "POST /v1/sync", Who: Account, BodyCap: 256 << 10, Limits: []Limit{{"sync_user", ByAccount}}, Handler: s.sync},
		}
	})
}

type syncBody struct {
	Cursor *string           `json:"cursor"`
	Limit  *int              `json:"limit"`
	Items  []json.RawMessage `json:"items"`
}

// sync is E10: push the caller's rows, pull the account's changes after the cursor.
func (s *Server) sync(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	dev, _ := DeviceFrom(r.Context())
	var b syncBody
	if err := ReadJSON(r, &b); err != nil {
		s.WriteError(w, r, err)
		return
	}
	limit := syncstore.DefaultLimit
	if b.Limit != nil {
		if *b.Limit < 1 || *b.Limit > syncstore.MaxLimit {
			s.WriteError(w, r, &Error{Status: http.StatusBadRequest, Code: CodeBadRequest, Message: "limit is out of range.", Field: "limit", Reason: "out_of_range"})
			return
		}
		limit = *b.Limit
	}
	if len(b.Items) > syncstore.MaxItems {
		s.WriteError(w, r, &Error{Status: http.StatusBadRequest, Code: CodeBadRequest, Message: "At most 500 items.", Field: "items", Reason: "too_many"})
		return
	}
	items := make([]map[string]any, 0, len(b.Items))
	for _, raw := range b.Items {
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.UseNumber()
		var m map[string]any
		if err := dec.Decode(&m); err != nil || m == nil {
			m = map[string]any{} // not an object: rejected row by row as bad_kind
		}
		items = append(items, m)
	}
	cursor := ""
	if b.Cursor != nil {
		cursor = *b.Cursor
	}
	now := s.Clock.Now()
	res, err := syncstore.Sync(r.Context(), s.DB, now, acc.UserID, acc.SyncID, dev.ID, cursor, limit, items)
	switch {
	case errors.Is(err, syncstore.ErrCursorMismatch):
		s.WriteError(w, r, Errf(http.StatusConflict, CodeCursorMismatch, "The cursor belongs to another account or database. Start again from no cursor."))
		return
	case errors.Is(err, syncstore.ErrFull):
		s.WriteError(w, r, Errf(http.StatusConflict, CodeSyncFull, "The account holds the most rows it may."))
		return
	case err != nil:
		s.WriteError(w, r, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"items": res.Items, "accepted": res.Accepted, "lost": res.Lost, "rejected": res.Rejected,
		"cursor": res.Cursor, "more": res.More, "serverNowMs": now.UnixMilli(),
	})
}
