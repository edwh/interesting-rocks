package api

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"interestingrocks/internal/store"
)

func init() {
	RegisterFeature("health", func(s *Server) []Route {
		return []Route{{Pattern: "GET /v1/health", Who: Anyone, Handler: s.health}}
	})
}

// manifestCache keeps the data version read from DATA_DIR/manifest.json until the file changes.
type manifestCache struct {
	mu      sync.Mutex
	mod     time.Time
	size    int64
	version *string
}

// dataVersion reads "dataVersion" from DATA_DIR/manifest.json; nil when there is no manifest or no such field.
func (s *Server) dataVersion() *string {
	path := filepath.Join(s.Cfg.DataDir, "manifest.json")
	fi, err := os.Stat(path)
	if err != nil || !fi.Mode().IsRegular() {
		return nil
	}
	c := &s.manifest
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.mod.Equal(fi.ModTime()) && c.size == fi.Size() {
		return c.version
	}
	c.mod, c.size, c.version = fi.ModTime(), fi.Size(), nil
	b, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var m struct {
		DataVersion string `json:"dataVersion"`
	}
	if json.Unmarshal(b, &m) == nil && m.DataVersion != "" {
		v := m.DataVersion
		c.version = &v
	}
	return c.version
}

type healthBody struct {
	OK            bool    `json:"ok"`
	Version       string  `json:"version"`
	SchemaVersion int     `json:"schemaVersion"`
	DataVersion   *string `json:"dataVersion"`
	ServerNowMs   int64   `json:"serverNowMs"`
	Error         string  `json:"error,omitempty"`
	Message       string  `json:"message,omitempty"`
}

// health is E01: one SELECT 1, 503 with ok false when the database does not answer.
func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	body := healthBody{OK: true, Version: s.Version, DataVersion: s.dataVersion(), ServerNowMs: s.Clock.Now().UnixMilli()}
	var one int
	if err := s.DB.R.QueryRowContext(ctx, "SELECT 1").Scan(&one); err != nil {
		body.OK = false
		body.Error, body.Message = CodeInternal, "The database does not answer."
		if st := stateOf(r.Context()); st != nil {
			st.errCode = CodeInternal
		}
		WriteJSON(w, http.StatusServiceUnavailable, body)
		return
	}
	if v, err := store.SchemaVersion(s.DB.R); err == nil {
		body.SchemaVersion = v
	}
	WriteJSON(w, http.StatusOK, body)
}
