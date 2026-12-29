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
	RegisterLimiter("sync_ip", fixed(60, 0.5))
	RegisterFeature("sync", func(s *Server) []Route {
		return []Route{
			{Pattern: "POST /v1/sync", Stores: true, Who: Account, BodyCap: 256 << 10, Limits: []Limit{{"sync_user", ByAccount}, {"sync_ip", ByIP}}, Handler: s.sync},
		}
	})
}

type syncBody struct {
	Cursor *string           `json:"cursor"`
	Limit  *int              `json:"limit"`
	Items  []json.RawMessage `json:"items"`
}

// rawItem is the fields of a pushed row, still as JSON. Anything else in a row is skipped, not built: 256 KB of nested or
// made-up keys would otherwise become tens of megabytes of maps (I-81).
type rawItem struct {
	Kind    json.RawMessage `json:"kind"`
	PlaceID json.RawMessage `json:"placeId"`
	Present json.RawMessage `json:"present"`
	Layer   json.RawMessage `json:"layer"`
	Day     json.RawMessage `json:"day"`
	Pos     json.RawMessage `json:"pos"`
	At      json.RawMessage `json:"at"`
	Name    json.RawMessage `json:"name"`
}

// syncItem reads a pushed row for syncstore.Check; one that is no object comes out empty and is rejected as bad_kind.
func syncItem(raw json.RawMessage) map[string]any {
	m := map[string]any{}
	var it rawItem
	if json.Unmarshal(raw, &it) != nil {
		return m
	}
	for _, f := range []struct {
		key string
		raw json.RawMessage
		max int
	}{{"kind", it.Kind, 200}, {"placeId", it.PlaceID, 600}, {"present", it.Present, 200}, {"layer", it.Layer, 200}, {"day", it.Day, 200},
		{"pos", it.Pos, 200}, {"at", it.At, 200}, {"name", it.Name, 16 << 10}} {
		if f.raw == nil {
			continue
		}
		var v any = struct{}{} // of no kind Check takes
		if list := f.raw[0] == '['; len(f.raw) <= f.max && f.raw[0] != '{' && (!list || f.key == "pos") {
			dec := json.NewDecoder(bytes.NewReader(f.raw))
			dec.UseNumber()
			if dec.Decode(&v) != nil {
				v = struct{}{}
			}
		}
		m[f.key] = v
	}
	return m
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
		items = append(items, syncItem(raw))
	}
	// A sync holds the one database writer for as long as its rows take, so only a few run at once, and of one client's
	// fewer still: the phone tries again a moment later.
	release, ok := s.syncs.take(ClientKey(r.Context()))
	if !ok && !s.unlimited {
		s.WriteError(w, r, &Error{Status: http.StatusServiceUnavailable, Code: CodeBusy, Message: "The server is busy. Try again in a moment.", RetryAfterS: 5})
		return
	}
	if ok {
		defer release()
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
