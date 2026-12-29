package api

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"

	"interestingrocks/internal/auth"
	"interestingrocks/internal/mail"
	"interestingrocks/internal/privacy"
	"interestingrocks/internal/store"
	"interestingrocks/internal/web"
)

// LogRetentionDays is how long log lines are kept (journald MaxRetentionSec and the proxy's rotation, design 10.1);
// the privacy notice states it.
const LogRetentionDays = "14"

func init() {
	RegisterLimiter("export_user", fixed(5, 5.0/3600))
	RegisterLimiter("delete_user", fixed(3, 3.0/3600))
	RegisterLimiter("delete_form_addr", fixed(3, 3.0/3600))
	RegisterLimiter("delete_ip", fixed(6, 10.0/3600))
	RegisterLimiter("delete_form_ip", fixed(5, 5.0/3600))
	store.RegisterQuery("privacy.user_by_email", userByEmailSQL)
	RegisterFeature("privacy", func(s *Server) []Route {
		notice := web.NoticeValues{
			Owner: s.Cfg.OwnerName, Contact: s.Cfg.OwnerContactEmail, Mailer: s.Cfg.MailProvider,
			DeleteURL: s.Cfg.PublicURL + "/account/delete", LogDays: LogRetentionDays,
		}
		return []Route{
			{Pattern: "GET /v1/me/export", Who: Account, Limits: []Limit{{"export_user", ByAccount}}, Handler: s.exportMyData},
			{Pattern: "POST /v1/me/deletion", Who: Account, BodyCap: 4 << 10, Limits: []Limit{{"delete_ip", ByIP}, {"delete_user", ByAccount}}, Handler: s.askDeletion},
			{Pattern: "POST /v1/me/delete", Who: Account, BodyCap: 1 << 10, Handler: s.confirmDeletion},
			{Pattern: "GET /privacy", Who: Anyone, Page: true, Handler: web.PrivacyPage(notice)},
			{Pattern: "GET /account/delete", Who: Anyone, Page: true, Handler: web.DeleteFormPage},
			{Pattern: "POST /account/delete", Who: Anyone, Page: true, Limits: []Limit{{"delete_form_ip", ByIP}}, Handler: web.DeleteFormPost(s.queueDeletionAsk)},
			{Pattern: "GET /account/delete/confirm", Who: Anyone, Page: true, Handler: web.DeleteConfirmPage},
			{Pattern: "POST /account/delete/confirm", Who: Anyone, Page: true, Limits: []Limit{{"approve_ip", ByIP}}, Handler: web.DeleteConfirmPost(s.confirmDeletionLink)},
		}
	})
}

const userByEmailSQL = "SELECT id, sandbox FROM users WHERE email = ?"

// makeExport puts the whole document in a temporary file, which has no name from the start and is gone when it is closed.
// The database is read at its own pace and let go of before the first byte is sent: a few clients that read slowly would
// otherwise hold every connection it has for reading (I-81). Two are made at a time, one for a client.
func (s *Server) makeExport(r *http.Request, userID int64) (size int64, file *os.File, err error) {
	release, ok := s.exports.take(ClientKey(r.Context()))
	if !ok {
		return 0, nil, &Error{Status: http.StatusServiceUnavailable, Code: CodeBusy, Message: "Other downloads are being put together. Try again in a moment.", RetryAfterS: 10}
	}
	defer release()
	if file, err = os.CreateTemp(s.Cfg.StateDir, ".export-*"); err != nil {
		return 0, nil, err
	}
	defer func() {
		if err != nil {
			file.Close()
		}
	}()
	if err = os.Remove(file.Name()); err != nil {
		return 0, nil, err
	}
	if err = privacy.WriteExport(r.Context(), s.DB.R, userID, s.Clock.Now(),
		privacy.ExportOptions{Photos: s.Cfg.PhotosEnabled, Places: s.Cfg.PlacesEnabled, Comments: s.Cfg.CommentsEnabled, PublicURL: s.Cfg.PublicURL}, file); err != nil {
		return 0, nil, err
	}
	if size, err = file.Seek(0, io.SeekEnd); err == nil {
		_, err = file.Seek(0, io.SeekStart)
	}
	return size, file, err
}

// exportMyData is E19: the whole account as one JSON attachment.
func (s *Server) exportMyData(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	h := w.Header()
	h.Set("Content-Type", "application/json")
	h.Set("Content-Disposition", `attachment; filename="interesting-rocks-data.json"`)
	h.Set("Cache-Control", "no-store")
	size, file, err := s.makeExport(r, acc.UserID)
	if err == nil {
		defer file.Close()
		h.Set("Content-Length", strconv.FormatInt(size, 10))
		if _, err = io.Copy(w, file); err == nil {
			return
		}
	} else {
		h.Del("Content-Disposition")
		var busy *Error
		if errors.As(err, &busy) {
			s.WriteError(w, r, busy)
			return
		}
		if errors.Is(err, privacy.ErrNoAccount) {
			s.WriteError(w, r, Errf(http.StatusUnauthorized, CodeInvalidToken, "The device token is missing or not known."))
			return
		}
		s.WriteError(w, r, err)
		return
	}
	// Part of the document has gone: cut the connection so the download fails instead of looking complete.
	s.log.Error("export failed while streaming", "req", RequestID(r.Context()), "err", err.Error())
	panic(http.ErrAbortHandler)
}

// newDeletion records a deletion request and logs its mail against the ceiling, in one transaction.
func (s *Server) newDeletion(ctx context.Context, userID int64) (privacy.Request, error) {
	now := s.Clock.Now()
	var req privacy.Request
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		var err error
		if req, err = privacy.NewRequestTx(ctx, tx, s.Secret, userID, now); err != nil {
			return err
		}
		return auth.LogMailTx(tx, mail.KindDeletion, now)
	})
	return req, err
}

func (s *Server) deletionLink(link string) string {
	return s.Cfg.PublicURL + "/account/delete/confirm?t=" + link
}

// askDeletion is E20: a link and a code are mailed to the account's address. The review (sandbox) account has an
// address that cannot receive mail: it is answered the same and nothing is recorded or sent.
func (s *Server) askDeletion(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	ctx := r.Context()
	if acc.Sandbox {
		WriteJSON(w, http.StatusOK, map[string]any{"sent": true, "expiresAt": rfc3339(s.Clock.Now().Add(privacy.TTL))})
		return
	}
	var rl *auth.RateLimitError
	if err := s.Auth.CheckMail(ctx, mail.KindDeletion); err != nil {
		if errors.As(err, &rl) {
			s.WriteError(w, r, RateLimited(rl.RetryAfterS))
			return
		}
		s.WriteError(w, r, err)
		return
	}
	req, err := s.newDeletion(ctx, acc.UserID)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	if err := s.Mail.Send(ctx, mail.Deletion(acc.Email, s.deletionLink(req.Link), req.Code)); err != nil {
		s.log.Warn("deletion mail failed", "req", RequestID(ctx), "err", strings.ReplaceAll(err.Error(), "@", "(at)"))
		s.WriteError(w, r, Errf(http.StatusBadGateway, CodeMailFailed, "The email could not be sent. Try again in a minute."))
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"sent": true, "expiresAt": rfc3339(req.ExpiresAt)})
}

type deletionCodeBody struct {
	Code *string `json:"code"`
}

// confirmDeletion is E21: the mailed code deletes the account at once.
func (s *Server) confirmDeletion(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	var b deletionCodeBody
	if err := ReadJSON(r, &b); err != nil {
		s.WriteError(w, r, err)
		return
	}
	if b.Code == nil {
		s.WriteError(w, r, BadRequest("code", "code is required."))
		return
	}
	res, err := privacy.ConfirmCode(r.Context(), s.DB, s.Secret, acc.UserID, *b.Code, s.Clock.Now())
	switch {
	case err == nil:
	case errors.Is(err, privacy.ErrCodeInvalid), errors.Is(err, privacy.ErrNoAccount):
		s.WriteError(w, r, Errf(http.StatusBadRequest, CodeCodeInvalid, "The code is wrong, expired or used up."))
		return
	default:
		s.WriteError(w, r, err)
		return
	}
	s.logDeletionRecompute(r.Context(), res)
	WriteJSON(w, http.StatusOK, map[string]any{"deleted": true, "removed": res.Removed})
}

// logDeletionRecompute finishes a deletion after its commit: the files of its photos go, whatever PHOTOS_ENABLED says
// (finding P6 of the review of 10 December 2026), and the failures of the recompute are logged.
func (s *Server) logDeletionRecompute(ctx context.Context, res privacy.Result) {
	s.deletePhotoFiles(RequestID(ctx), res.PhotoKeys...)
	for _, e := range res.RecomputeErrors {
		s.log.Warn("recompute after deletion failed", "req", RequestID(ctx), "err", e.Error())
	}
}

// confirmDeletionLink is the web confirmation's call: the link alone deletes.
func (s *Server) confirmDeletionLink(ctx context.Context, link string) error {
	res, err := privacy.ConfirmLink(ctx, s.DB, s.Secret, link, s.Clock.Now())
	if err != nil {
		return err
	}
	s.logDeletionRecompute(ctx, res)
	return nil
}

// queueDeletionAsk is the deletion form's ask: it hands the typed address to the mail queue's worker and returns
// at once, so the answer ends before anything is looked up, and its timing is the same whether or not the address
// has an account (SD-9). A full queue logs its own line.
func (s *Server) queueDeletionAsk(ctx context.Context, typed string) {
	req := RequestID(ctx)
	s.MailQueue().Go("deletion form", func(jctx context.Context) (mail.Message, bool) {
		return s.askDeletionByEmail(jctx, req, typed)
	})
}

// askDeletionByEmail runs in the mail queue's worker after the deletion form has answered. It makes a link only
// for an address that has an account (never the review account), at most 3 an hour per address, within the
// overall mail ceiling, and returns the mail for the worker to send. It reports nothing back: every refusal is
// silent to the person; the log says when the ceiling held mail back.
func (s *Server) askDeletionByEmail(ctx context.Context, reqID, typed string) (mail.Message, bool) {
	email, ok := auth.NormaliseEmail(typed)
	if !ok {
		return mail.Message{}, false
	}
	if ok, _ := s.Allow("delete_form_addr", email); !ok {
		return mail.Message{}, false
	}
	var userID int64
	var sandbox bool
	err := s.DB.R.QueryRowContext(ctx, userByEmailSQL, email).Scan(&userID, &sandbox)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && sandbox) {
		return mail.Message{}, false
	}
	if err != nil {
		s.log.Error("deletion form lookup failed", "req", reqID, "err", err.Error())
		return mail.Message{}, false
	}
	if err := s.Auth.CheckMail(ctx, mail.KindDeletion); err != nil {
		s.log.Warn("deletion form mail held back by the mail ceiling", "req", reqID)
		return mail.Message{}, false
	}
	req, err := s.newDeletion(ctx, userID)
	if err != nil {
		s.log.Error("deletion form request failed", "req", reqID, "err", err.Error())
		return mail.Message{}, false
	}
	return mail.Deletion(email, s.deletionLink(req.Link), req.Code), true
}
