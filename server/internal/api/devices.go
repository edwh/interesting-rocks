package api

import (
	"net/http"
	"regexp"
	"unicode"
	"unicode/utf8"

	"interestingrocks/internal/config"
	"interestingrocks/internal/ratelimit"
)

func init() {
	RegisterLimiter("dev_register_ip", fixed(5, 1.0/120))
	RegisterLimiter("dev_register_ip_hour", fixed(30, 30.0/3600))
	RegisterLimiter("dev_register_all", func(c *config.Config) ratelimit.Config {
		n := float64(c.RateDevicesPerHour)
		return ratelimit.Config{Capacity: n, RefillPerSecond: n / 3600, MaxKeys: 1}
	})
	RegisterFeature("devices", func(s *Server) []Route {
		return []Route{{
			Pattern: "POST /v1/devices", Who: Anyone, BodyCap: 1 << 10,
			Limits:  []Limit{{"dev_register_ip", ByIP}, {"dev_register_ip_hour", ByIP}},
			Handler: s.registerDevice,
		}}
	})
}

var semverRE = regexp.MustCompile(`^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]*)?$`)

type registerBody struct {
	Platform   *string `json:"platform"`
	AppVersion *string `json:"appVersion"`
	Label      *string `json:"label"`
}

// registerDevice is E02. The token is returned once; only its SHA-256 is stored.
func (s *Server) registerDevice(w http.ResponseWriter, r *http.Request) {
	var b registerBody
	if err := ReadJSON(r, &b); err != nil {
		s.WriteError(w, r, err)
		return
	}
	if b.Platform == nil {
		s.WriteError(w, r, BadRequest("platform", "platform is required."))
		return
	}
	if b.AppVersion == nil {
		s.WriteError(w, r, BadRequest("appVersion", "appVersion is required."))
		return
	}
	switch *b.Platform {
	case "android", "ios", "web":
	case "test":
		if !s.Cfg.Test() {
			s.WriteError(w, r, Invalid("platform", "unsupported", "That platform is not accepted."))
			return
		}
	default:
		s.WriteError(w, r, Invalid("platform", "unsupported", "That platform is not accepted."))
		return
	}
	if len(*b.AppVersion) > 20 || !semverRE.MatchString(*b.AppVersion) {
		s.WriteError(w, r, Invalid("appVersion", "bad_semver", "appVersion must be a version like 1.0.0."))
		return
	}
	label := ""
	if b.Label != nil {
		label = *b.Label
		if utf8.RuneCountInString(label) > 40 {
			s.WriteError(w, r, Invalid("label", "too_long", "label may be at most 40 characters."))
			return
		}
		for _, c := range label {
			if unicode.IsControl(c) {
				s.WriteError(w, r, Invalid("label", "control_char", "label must not contain control characters."))
				return
			}
		}
	}
	// Taken last, by a registration that would go through, so that nobody empties it with nonsense (I-81).
	if ok, wait := s.Allow("dev_register_all", "all"); !ok {
		s.WriteError(w, r, RateLimited(wait))
		return
	}
	id, token, err := s.Accounts.Register(r.Context(), *b.Platform, *b.AppVersion, label)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]string{"deviceId": id, "token": token})
}
