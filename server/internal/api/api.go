// Package api holds the HTTP router and handlers.
package api

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"time"
)

// Deps are the things handlers need. The clock is injected so tests can fix the time.
type Deps struct {
	Version string
	Now     func() time.Time
	Log     *slog.Logger
}

// NewRouter returns the handler for every /v1 path.
func NewRouter(d Deps) http.Handler {
	if d.Now == nil {
		d.Now = time.Now
	}
	if d.Log == nil {
		d.Log = slog.Default()
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/health", d.health)
	return mux
}

type healthResponse struct {
	OK      bool   `json:"ok"`
	Version string `json:"version"`
	Time    string `json:"time"`
}

func (d Deps) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, healthResponse{
		OK:      true,
		Version: d.Version,
		Time:    d.Now().UTC().Format(time.RFC3339),
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
