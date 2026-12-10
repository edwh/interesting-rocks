package api

import (
	"errors"
	"net/http"

	"interestingrocks/internal/accounts"
)

func init() {
	RegisterFeature("account", func(s *Server) []Route {
		return []Route{
			{Pattern: "GET /v1/me", Who: Device, Handler: s.me},
			{Pattern: "GET /v1/me/devices", Who: Account, Handler: s.myDevices},
			{Pattern: "POST /v1/me/devices/{id}/signout", Who: Account, Handler: s.signOutDevice},
		}
	})
}

// me is E03: always 200 for a known device, with the account when it is signed in.
func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	dev, _ := DeviceFrom(r.Context())
	minApp := s.Cfg.MinAppVersion
	if minApp == "" {
		minApp = "1.0.0"
	}
	body := map[string]any{
		"device":      map[string]string{"id": dev.ID, "createdDay": accounts.Day(dev.CreatedAt)},
		"signedIn":    dev.SignedIn(),
		"api":         map[string]any{"version": 1, "minApp": minApp},
		"serverNowMs": s.Clock.Now().UnixMilli(),
	}
	// The app shows photos, Add a place and comments only when their key is here (photos.md 6.2, new-places.md 4.2,
	// comments.md 4.2); with none on there is no features key.
	features := map[string]bool{}
	if s.Cfg.PhotosEnabled {
		features["photos"] = true
	}
	if s.Cfg.PlacesEnabled {
		features["places"] = true
	}
	if s.Cfg.CommentsEnabled {
		features["comments"] = true
	}
	if len(features) > 0 {
		body["features"] = features
	}
	if dev.SignedIn() {
		acc, err := s.Accounts.AccountByID(r.Context(), dev.UserID)
		if err != nil {
			s.WriteError(w, r, err)
			return
		}
		body["account"] = s.accountBody(acc)
	}
	WriteJSON(w, http.StatusOK, body)
}

// myDevices is E08.
func (s *Server) myDevices(w http.ResponseWriter, r *http.Request) {
	dev, _ := DeviceFrom(r.Context())
	list, err := s.Accounts.DevicesOf(r.Context(), dev.UserID)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, d := range list {
		out = append(out, map[string]any{
			"id": d.ID, "label": d.Label, "platform": d.Platform, "createdDay": d.CreatedDay,
			"lastSeenDay": d.LastSeenDay, "current": d.ID == dev.ID,
		})
	}
	WriteJSON(w, http.StatusOK, map[string]any{"devices": out})
}

// signOutDevice is E09. Another account's device, or an unknown id, is 404.
func (s *Server) signOutDevice(w http.ResponseWriter, r *http.Request) {
	dev, _ := DeviceFrom(r.Context())
	err := s.Accounts.SignOutDevice(r.Context(), dev.UserID, r.PathValue("id"))
	switch {
	case err == nil:
		WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
	case errors.Is(err, accounts.ErrNotFound):
		s.WriteError(w, r, NotFound())
	default:
		s.WriteError(w, r, err)
	}
}
