// Package api is the HTTP layer: the request pipeline, the route table with its wrappers, the one error shape,
// CORS and the security headers, and the handlers of the frame (health, devices, sign-in, account).
//
// A feature adds routes without touching the files of another feature: see ../README.md.
package api

import (
	"context"
	"errors"
	"interestingrocks/internal/hiding"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"interestingrocks/internal/accounts"
	"interestingrocks/internal/appversion"
	"interestingrocks/internal/auth"
	"interestingrocks/internal/clock"
	"interestingrocks/internal/config"
	"interestingrocks/internal/mail"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/ratelimit"
	"interestingrocks/internal/status"
	"interestingrocks/internal/storage"
	"interestingrocks/internal/store"
)

// Options are what New needs.
type Options struct {
	Config  *config.Config
	DB      *store.DB
	Clock   clock.Clock
	Mailer  mail.Mailer
	Logger  *slog.Logger
	Secret  []byte
	Version string
	// Unlimited turns every rate limit off (limiters always allow). Only the scripted sign-in scenarios use it.
	Unlimited bool
	// Hooks are test hooks for the sign-in service.
	Hooks auth.Hooks
	// Wait is how the timed jobs (the daily prune, the hourly sweep) wait: time.After when nil. The time they
	// wait for is always worked out from Clock, so a test with a fake clock and a fake Wait drives them.
	Wait func(time.Duration) <-chan time.Time
}

// Server holds everything a handler may need. Its exported fields are for feature packages' handlers; none of
// them may be replaced after New.
type Server struct {
	Cfg      *config.Config
	DB       *store.DB
	Clock    clock.Clock
	Mail     mail.Mailer
	Accounts *accounts.Store
	Auth     *auth.Service
	Secret   []byte
	Version  string

	log       *slog.Logger
	mux       *http.ServeMux
	routes    []Route
	limiters  map[string]*ratelimit.Buckets
	inflight  *slots // requests being worked on (MAX_INFLIGHT)
	sending   *slots // requests whose small body is still arriving
	uploads   *slots // photo uploads, from first byte to answer
	syncs     *slots // syncs, each of which holds the one database writer for a while
	exports   *slots // data downloads being put together
	pictures  *slots // preview pictures being drawn or waited for
	room      roomCache
	storage   *storage.Watcher
	smallBody int64 // the largest body of a route that is not an upload
	handler   http.Handler
	unlimited bool
	reviewers atomic.Pointer[[]string]
	queue     *mail.Queue
	queueOnce sync.Once
	manifest  manifestCache
	wait      func(time.Duration) <-chan time.Time
	readTimes map[string]time.Duration // "METHOD /path" of routes with their own ReadTime
	appRules  *appversion.Cache        // the minimum and recommended app versions (package appversion)
	places    reviewPlaces             // the places database as the review pages read it (review_places.go)
}

// New builds the server: limiters, routes of every registered feature, the pipeline.
func New(o Options) (*Server, error) {
	if o.Clock == nil {
		o.Clock = clock.Real{}
	}
	if o.Logger == nil {
		o.Logger = NewLogger(io.Discard, slog.LevelInfo)
	}
	if o.Mailer == nil {
		o.Mailer = mail.Unconfigured()
	}
	// The one exception to post-review: what was sent under the old words waits, unless SHOW_OLD_UNCHECKED (I-92).
	hiding.SetKeepOldPromise(!o.Config.ShowOldUnchecked)
	acc := &accounts.Store{DB: o.DB, Clock: o.Clock}
	s := &Server{
		Cfg: o.Config, DB: o.DB, Clock: o.Clock, Mail: o.Mailer, Accounts: acc, Secret: o.Secret, Version: o.Version,
		log: o.Logger, mux: http.NewServeMux(), limiters: map[string]*ratelimit.Buckets{}, unlimited: o.Unlimited,
		inflight: newSlots(max(o.Config.MaxInflight, 1), 4), sending: newSlots(4*max(o.Config.MaxInflight, 1), 8),
		uploads: newSlots(photo.MaxReceiving+8, 6), smallBody: defaultBodyCap, wait: o.Wait,
		syncs: newSlots(8, 4), exports: newSlots(2, 2), pictures: newSlots(12, 6),
		readTimes: map[string]time.Duration{},
		appRules:  &appversion.Cache{DB: o.DB.R, Clock: o.Clock},
	}
	if s.wait == nil {
		s.wait = time.After
	}
	s.Auth = auth.New(o.DB, o.Clock, o.Mailer, acc, auth.Settings{
		PublicURL: o.Config.PublicURL, ReviewEmail: o.Config.ReviewEmail, Secret: o.Secret,
		MailPerHour: o.Config.RateMailPerHour, MailSignInShare: o.Config.RateMailSignInShare, Unlimited: o.Unlimited,
	})
	s.Auth.Hooks = o.Hooks
	s.SetReviewers(o.Config.ReviewerEmails)
	status.SetAtOnce(o.Config.StatusAtOnce)
	s.storage = s.newStorageWatch()

	for name, spec := range limiterSpecs {
		s.limiters[name] = ratelimit.New(spec(o.Config), o.Clock)
	}
	s.routes = s.collectRoutes()
	for _, rt := range s.routes {
		if rt.Handler == nil || rt.Pattern == "" {
			return nil, errors.New("api: a route has no pattern or no handler")
		}
		for _, l := range rt.Limits {
			if _, ok := s.limiters[l.Name]; !ok {
				return nil, errors.New("api: route " + rt.Pattern + " uses an unregistered limiter " + l.Name)
			}
		}
		if rt.ReadTime > 0 {
			if strings.Contains(rt.Pattern, "{") {
				return nil, errors.New("api: route " + rt.Pattern + " has a ReadTime but no exact path")
			}
			s.readTimes[rt.Pattern] = rt.ReadTime
		} else {
			s.smallBody = max(s.smallBody, rt.BodyCap)
		}
		s.mux.Handle(rt.Pattern, s.wrap(rt))
	}
	s.handler = s.buildPipeline()
	return s, nil
}

// Handler is the whole pipeline: serve it with net/http or call it directly with httptest.
func (s *Server) Handler() http.Handler { return s.handler }

// Routes returns the route table, for tests that walk it.
func (s *Server) Routes() []Route { return append([]Route(nil), s.routes...) }

// Log returns the server's logger. Log lines carry no tokens, links, codes, cookies or addresses (S-36).
func (s *Server) Log() *slog.Logger { return s.log }

// Limiter returns the named limiter (registered with RegisterLimiter), for a handler that must apply one itself.
func (s *Server) Limiter(name string) *ratelimit.Buckets { return s.limiters[name] }

// Allow takes a token from the named limiter; with Unlimited set it always allows.
func (s *Server) Allow(name, key string) (ok bool, retryAfterS int) {
	if s.unlimited {
		return true, 0
	}
	l := s.limiters[name]
	if l == nil {
		panic("api: unknown limiter " + name)
	}
	return l.Allow(key)
}

// SetReviewers replaces the allow-list of reviewers (lower-case addresses). Every review call reads the list, so
// a removal is effective at once (S-34).
func (s *Server) SetReviewers(emails []string) {
	list := append([]string(nil), emails...)
	s.reviewers.Store(&list)
	status.SetExempt(list) // their accounts count in the status at once (decisions.md I-08 revised)
}

// IsReviewer reports whether an account may use the review endpoints: its address is on the allow-list and it is
// not the store-reviewer account.
func (s *Server) IsReviewer(a accounts.Account) bool {
	if a.Sandbox {
		return false
	}
	for _, e := range *s.reviewers.Load() {
		if e == a.Email {
			return true
		}
	}
	return false
}

// MailQueue returns the queue for mail sent after an answer was written (web forms). It is made on first use.
func (s *Server) MailQueue() *mail.Queue {
	s.queueOnce.Do(func() {
		s.queue = mail.NewQueue(s.Mail, s.log, 64, mail.SendTimeout) // its lines reach the server log (SA-06)
	})
	return s.queue
}

// HTTPServer returns an http.Server with the timeouts of design section 4.
func (s *Server) HTTPServer() *http.Server {
	return &http.Server{
		Handler:           s.handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
		ErrorLog:          slog.NewLogLogger(s.log.Handler(), slog.LevelWarn),
	}
}

// Run serves on ln until ctx ends, then stops accepting, waits up to 20 seconds for requests in flight, and
// closes the mail queue. It runs the limiters' sweepers and the daily prune while serving.
func (s *Server) Run(ctx context.Context, ln net.Listener) error {
	bg, stopBg := context.WithCancel(ctx)
	defer stopBg()
	for _, l := range s.limiters {
		go l.Run(bg)
	}
	go s.RunPrune(bg)
	go s.RunHourly(bg)
	go s.RunReviewNotice(bg)
	go s.RunStorageAlert(bg)
	if s.Cfg.PhotosEnabled {
		s.SweepPhotoTemp() // uploads a stopped server left in PHOTO_DIR/tmp (photos.md 4)
	}

	srv := s.HTTPServer()
	errc := make(chan error, 1)
	go func() { errc <- srv.Serve(ln) }()
	select {
	case err := <-errc:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
	}
	shut, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	err := srv.Shutdown(shut)
	stopBg()
	if s.queue != nil {
		s.queue.Close()
	}
	return err
}
