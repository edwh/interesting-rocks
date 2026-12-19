package api

import (
	"net/http"

	"interestingrocks/internal/appversion"
)

func init() {
	RegisterFeature("appversion", func(s *Server) []Route {
		return []Route{{Pattern: "GET /v1/app-version", Who: Anyone, Handler: s.appVersion}}
	})
}

// appVersionBody is E53's answer: the rule for the app that asked, by its agent (D-API-07).
type appVersionBody struct {
	// Upgrade: this app is older than its platform's minimum; every other /v1 request it makes is 426.
	Upgrade bool `json:"upgrade"`
	// Recommend: this app is older than the recommended version (and not refused).
	Recommend   bool    `json:"recommend"`
	Min         *string `json:"min"`
	Recommended *string `json:"recommended"`
}

func orNull(v string) *string {
	if v == "" {
		return nil
	}
	return &v
}

// appVersion is E53 `GET /v1/app-version`: anyone, no token, never refused by the gate, reads nothing but the rules (a
// cached read of the meta table). The app asks at start and when it comes back to the foreground or online, at most
// every few hours, so a version that must update is told so even when it makes no other request.
func (s *Server) appVersion(w http.ResponseWriter, r *http.Request) {
	d := appversion.Decide(s.appRules.Rules(r.Context()), s.Cfg.MinAppVersion, appversion.FromAgent(r.Header.Get("User-Agent")))
	WriteJSON(w, http.StatusOK, appVersionBody{Upgrade: d.Refuse, Recommend: d.Recommend, Min: orNull(d.Min), Recommended: orNull(d.Recommended)})
}
