package api

import (
	"context"
	"errors"
	"net/http"
	"time"

	"interestingrocks/internal/accounts"
	"interestingrocks/internal/auth"
	"interestingrocks/internal/web"
)

func init() {
	RegisterLimiter("approve_ip", fixed(30, 0.5))
	RegisterLimiter("poll_device", fixed(5, 0.5))
	RegisterFeature("signin", func(s *Server) []Route {
		return []Route{
			{Pattern: "POST /v1/auth/start", Who: Device, BodyCap: 1 << 10, Handler: s.authStart},
			{Pattern: "GET /v1/auth/poll/{request}", Who: Device, Limits: []Limit{{"poll_device", ByDevice}}, Handler: s.authPoll},
			{Pattern: "POST /v1/auth/approve", Who: OptionalDevice, BodyCap: 4 << 10, Limits: []Limit{{"approve_ip", ByIP}}, Handler: s.authApprove},
			{Pattern: "POST /v1/auth/signout", Who: Device, Handler: s.authSignOut},
			// The pages: a GET never approves; the button POSTs (D-API-13).
			{Pattern: "GET /signin", Who: Anyone, Page: true, Handler: web.SignInPage},
			{Pattern: "POST /signin", Who: Anyone, Page: true, Limits: []Limit{{"approve_ip", ByIP}}, Handler: web.SignInPost(s.approveForPage)},
		}
	})
}

// rfc3339 is the instant format of the API: UTC, seconds.
func rfc3339(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05Z") }

// accountBody is the account object of E03 and E05.
func (s *Server) accountBody(a accounts.Account) map[string]any {
	return map[string]any{
		"email":      a.Email,
		"createdDay": accounts.Day(a.CreatedAt),
		"reviewer":   s.IsReviewer(a),
		"syncId":     a.SyncID,
	}
}

type startBody struct {
	Email *string `json:"email"`
}

// authStart is E04. The answer is the same for every valid address, known or not.
func (s *Server) authStart(w http.ResponseWriter, r *http.Request) {
	var b startBody
	if err := ReadJSON(r, &b); err != nil {
		s.WriteError(w, r, err)
		return
	}
	if b.Email == nil {
		s.WriteError(w, r, BadRequest("email", "email is required."))
		return
	}
	dev, _ := DeviceFrom(r.Context())
	res, err := s.Auth.Start(r.Context(), auth.StartInput{DeviceID: dev.ID, ClientKey: ClientKey(r.Context()), Email: *b.Email})
	var rl *auth.RateLimitError
	switch {
	case err == nil:
		WriteJSON(w, http.StatusOK, map[string]any{"request": res.Request, "expiresAt": rfc3339(res.ExpiresAt), "pollAfterMs": res.PollAfter})
	case errors.Is(err, auth.ErrBadEmail):
		s.WriteError(w, r, Errf(http.StatusBadRequest, CodeBadEmail, "That address is not accepted."))
	case errors.As(err, &rl):
		s.WriteError(w, r, RateLimited(rl.RetryAfterS))
	case errors.Is(err, auth.ErrMailFailed):
		// Log why (the mailer's error holds no address and no link), answer with nothing about the cause.
		s.log.Warn("sign-in mail failed", "req", RequestID(r.Context()), "err", err.Error())
		s.WriteError(w, r, Errf(http.StatusBadGateway, CodeMailFailed, "The email could not be sent. Try again in a minute."))
	default:
		s.WriteError(w, r, err)
	}
}

// authPoll is E05. The poll only reads; approval has already signed the device in.
func (s *Server) authPoll(w http.ResponseWriter, r *http.Request) {
	dev, _ := DeviceFrom(r.Context())
	res, err := s.Auth.Poll(r.Context(), dev.ID, r.PathValue("request"))
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	body := map[string]any{"status": res.Status}
	if res.Status == "approved" {
		body["account"] = s.accountBody(res.Account)
	}
	WriteJSON(w, http.StatusOK, body)
}

type approveBody struct {
	Link *string `json:"link"`
}

// authApprove is E06. A bad link is 400 link_invalid with one message for unknown, expired, withdrawn and used.
func (s *Server) authApprove(w http.ResponseWriter, r *http.Request) {
	var b approveBody
	if err := ReadJSON(r, &b); err != nil {
		s.WriteError(w, r, err)
		return
	}
	if b.Link == nil {
		s.WriteError(w, r, BadRequest("link", "link is required."))
		return
	}
	caller := ""
	if dev, ok := DeviceFrom(r.Context()); ok {
		caller = dev.ID
	}
	res, err := s.Auth.Approve(r.Context(), *b.Link, caller)
	switch {
	case err == nil:
		WriteJSON(w, http.StatusOK, map[string]any{"ok": true, "signedIn": res.SignedIn})
	case errors.Is(err, auth.ErrLinkInvalid):
		s.WriteError(w, r, linkInvalid())
	default:
		s.WriteError(w, r, err) // 500: the approval was rolled back and the same link can be tried again
	}
}

func linkInvalid() *Error {
	return Errf(http.StatusBadRequest, CodeLinkInvalid, "This link has expired or has already been used.")
}

// approveForPage is the form page's call to the same function.
func (s *Server) approveForPage(ctx context.Context, link string) error {
	_, err := s.Auth.Approve(ctx, link, "")
	return err
}

// authSignOut is E07: idempotent, 200 even when the device is not signed in.
func (s *Server) authSignOut(w http.ResponseWriter, r *http.Request) {
	dev, _ := DeviceFrom(r.Context())
	if err := s.Auth.SignOut(r.Context(), dev.ID); err != nil {
		s.WriteError(w, r, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
