package api

import (
	"context"
	"time"

	"interestingrocks/internal/mail"
	"interestingrocks/internal/notice"
)

// notifier is the review notice (design 8.6, decision I-40) wired to this server: its database, mailer, log,
// reviewers, link and mail ceiling.
func (s *Server) notifier() *notice.Notifier {
	return &notice.Notifier{
		DB: s.DB, Mail: s.Mail, Log: s.log,
		Every:      time.Duration(s.Cfg.ReviewNoticeMinutes) * time.Minute,
		SessionURL: s.Cfg.PublicURL + "/review/session",
		Reviewers:  func() []string { return append([]string(nil), *s.reviewers.Load()...) },
		Room:       s.Auth.CheckMailRoom,
		Photos:     s.Cfg.PhotosEnabled,
		Places:     s.Cfg.PlacesEnabled,
		Comments:   s.Cfg.CommentsEnabled,
	}
}

// ReviewNotice runs one check of the review notice at the clock's time: a notice to every reviewer if one is due
// and something new waits, otherwise nothing.
func (s *Server) ReviewNotice(ctx context.Context) error {
	return s.notifier().Check(ctx, s.Clock.Now())
}

// RunReviewNotice checks for something new to tell the reviewers once a minute of the injected clock, until ctx
// ends. With REVIEW_NOTICE_MINUTES 0, or with no mailer that can send, it returns at once.
func (s *Server) RunReviewNotice(ctx context.Context) {
	if s.Cfg.ReviewNoticeMinutes <= 0 {
		return
	}
	if !mail.Configured(s.Mail) {
		s.log.Warn("review notices off: no mailer is configured")
		return
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.wait(notice.CheckEvery):
		}
		if ctx.Err() != nil {
			return
		}
		if err := s.ReviewNotice(ctx); err != nil {
			s.log.Error("review notice failed", "err", err.Error())
		}
	}
}
