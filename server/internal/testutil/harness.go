// Package testutil is the server test harness: a whole server over a temporary database with a fake clock, a fake
// mailer and a captured log, driven through the handler with httptest (no socket). A feature's tests build one
// with New and call Do.
//
// It imports package api, so tests of package api use it from the external test package api_test.
package testutil

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"interestingrocks/internal/api"
	"interestingrocks/internal/auth"
	"interestingrocks/internal/clock"
	"interestingrocks/internal/config"
	"interestingrocks/internal/mail"
	"interestingrocks/internal/store"
)

// StartTime is where the fake clock begins: 2026-12-08T10:15:00Z, the start of the scripted scenarios of
// core/fixtures/auth/signin-flow.json.
var StartTime = time.UnixMilli(1796724900000).UTC()

// PublicURL is the address the harness puts in links.
const PublicURL = "https://rocks.example.org"

// Harness is one server under test.
type Harness struct {
	T      *testing.T
	Server *api.Server
	Clock  *clock.Fake
	Mail   *mail.Fake
	DB     *store.DB
	Cfg    *config.Config
	Logs   *SyncBuffer
	Secret []byte

	codes sync.Map // link -> the code the phone that asked was given
	opts  options
}

type options struct {
	env       map[string]string
	unlimited bool
	hooks     auth.Hooks
	mailer    mail.Mailer
	wait      func(time.Duration) <-chan time.Time
}

// WithWait replaces how the server's timed jobs (the daily prune, the hourly sweep) wait, so a test fires them.
func WithWait(f func(time.Duration) <-chan time.Time) Option { return func(o *options) { o.wait = f } }

// Option changes how New builds the harness.
type Option func(*options)

// WithEnv sets environment variables for config.Load (for example REVIEW_EMAIL or MIN_APP_VERSION).
func WithEnv(kv map[string]string) Option {
	return func(o *options) {
		for k, v := range kv {
			o.env[k] = v
		}
	}
}

// Unlimited switches every rate limit off.
func Unlimited() Option { return func(o *options) { o.unlimited = true } }

// WithHooks sets sign-in test hooks.
func WithHooks(h auth.Hooks) Option { return func(o *options) { o.hooks = h } }

// WithMailer replaces the fake mailer (the harness's Mail field then stays empty).
func WithMailer(m mail.Mailer) Option { return func(o *options) { o.mailer = m } }

// SyncBuffer is a bytes.Buffer safe for concurrent writes, for capturing the log.
type SyncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

// Write appends to the buffer.
func (s *SyncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

// String returns everything written so far.
func (s *SyncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

// New builds a server for a test and removes it afterwards.
func New(t *testing.T, opts ...Option) *Harness {
	t.Helper()
	o := options{env: map[string]string{
		"ROCKS_ENV": "test", "PUBLIC_URL": PublicURL, "STATE_DIR": t.TempDir(),
	}}
	for _, f := range opts {
		f(&o)
	}
	cfg, err := config.Load(func(k string) string { return o.env[k] })
	if err != nil {
		t.Fatalf("test config: %v", err)
	}
	secret, err := cfg.Prepare()
	if err != nil {
		t.Fatal(err)
	}
	clk := clock.NewFake(StartTime)
	db, err := store.Open(filepath.Join(t.TempDir(), "rocks.db"), store.Options{Now: clk.Now})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	logs := &SyncBuffer{}
	fake := mail.NewFake()
	var mailer mail.Mailer = fake
	if o.mailer != nil {
		mailer = o.mailer
	}
	srv, err := api.New(api.Options{
		Config: cfg, DB: db, Clock: clk, Mailer: mailer, Logger: api.NewLogger(logs, slog.LevelInfo), Secret: secret,
		Version: "9.9.9", Unlimited: o.unlimited, Hooks: o.hooks, Wait: o.wait,
	})
	if err != nil {
		t.Fatalf("build server: %v", err)
	}
	return &Harness{T: t, Server: srv, Clock: clk, Mail: fake, DB: db, Cfg: cfg, Logs: logs, Secret: secret, opts: o}
}

// Response is what the handler answered.
type Response struct {
	Status int
	Header http.Header
	Raw    []byte
}

// JSON decodes the body as an object.
func (r *Response) JSON() map[string]any {
	var m map[string]any
	if err := json.Unmarshal(r.Raw, &m); err != nil {
		panic(fmt.Sprintf("response is not a JSON object (status %d): %q", r.Status, r.Raw))
	}
	return m
}

// Str returns a string field of the JSON body ("" when absent).
func (r *Response) Str(key string) string {
	s, _ := r.JSON()[key].(string)
	return s
}

// Mod changes a request before it is sent.
type Mod func(*http.Request)

// Header sets a request header.
func Header(k, v string) Mod { return func(r *http.Request) { r.Header.Set(k, v) } }

// Remote sets the peer address (RemoteAddr), for the client-address rules.
func Remote(addr string) Mod { return func(r *http.Request) { r.RemoteAddr = addr } }

// Form sends a urlencoded form body.
func Form(body string) Mod {
	return func(r *http.Request) {
		r.Body = io.NopCloser(strings.NewReader(body))
		r.ContentLength = int64(len(body))
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
}

// RawBody sends a body as it is with the given content type.
func RawBody(contentType, body string) Mod {
	return func(r *http.Request) {
		r.Body = io.NopCloser(strings.NewReader(body))
		r.ContentLength = int64(len(body))
		if contentType != "" {
			r.Header.Set("Content-Type", contentType)
		}
	}
}

// Do sends a request through the whole pipeline. body may be nil, a string (sent as given, as JSON), []byte, or
// anything json can encode. bearer may be empty.
func (h *Harness) Do(method, path, bearer string, body any, mods ...Mod) *Response {
	h.T.Helper()
	var rd io.Reader
	switch b := body.(type) {
	case nil:
	case string:
		rd = strings.NewReader(b)
	case []byte:
		rd = bytes.NewReader(b)
	default:
		enc, err := json.Marshal(b)
		if err != nil {
			h.T.Fatal(err)
		}
		rd = bytes.NewReader(enc)
	}
	req := httptest.NewRequest(method, path, rd)
	req.RemoteAddr = "192.0.2.1:4000"
	if rd != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	for _, m := range mods {
		m(req)
	}
	rec := httptest.NewRecorder()
	h.Server.Handler().ServeHTTP(rec, req)
	res := rec.Result()
	raw, _ := io.ReadAll(res.Body)
	return &Response{Status: res.StatusCode, Header: res.Header, Raw: raw}
}

// Device is a registered device and its bearer.
type Device struct{ ID, Token string }

// NewDevice registers a device through the API.
func (h *Harness) NewDevice() Device {
	h.T.Helper()
	r := h.Do("POST", "/v1/devices", "", map[string]string{"platform": "test", "appVersion": "1.0.0", "label": "Test phone"})
	if r.Status != 201 {
		h.T.Fatalf("register device: %d %s", r.Status, r.Raw)
	}
	return Device{ID: r.Str("deviceId"), Token: r.Str("token")}
}

// LinkOf pulls the sign-in link token out of a message.
func LinkOf(m mail.Message) string {
	const marker = "/signin?t="
	i := strings.Index(m.Text, marker)
	if i < 0 {
		return ""
	}
	rest := m.Text[i+len(marker):]
	if j := strings.IndexAny(rest, " \r\n\t"); j >= 0 {
		rest = rest[:j]
	}
	return rest
}

// StartSignIn asks for a link as a device and returns the request id and the link from the mail that was sent.
func (h *Harness) StartSignIn(d Device, email string) (request, link string) {
	h.T.Helper()
	before := h.Mail.Count()
	r := h.Do("POST", "/v1/auth/start", d.Token, map[string]string{"email": email})
	if r.Status != 200 {
		h.T.Fatalf("start sign-in: %d %s", r.Status, r.Raw)
	}
	if h.Mail.Count() != before+1 {
		h.T.Fatalf("expected one mail, have %d new", h.Mail.Count()-before)
	}
	link = LinkOf(h.Mail.Last())
	h.codes.Store(link, r.Str("code"))
	return r.Str("request"), link
}

// CodeOf is the code the phone that asked for link was given ("" for a link StartSignIn did not make).
func (h *Harness) CodeOf(link string) string {
	c, _ := h.codes.Load(link)
	s, _ := c.(string)
	return s
}

// SignIn runs the whole flow for a device: ask, open the link on the same device, return the link.
func (h *Harness) SignIn(d Device, email string) string {
	h.T.Helper()
	_, link := h.StartSignIn(d, email)
	r := h.Do("POST", "/v1/auth/approve", d.Token, map[string]string{"link": link})
	if r.Status != 200 {
		h.T.Fatalf("approve: %d %s", r.Status, r.Raw)
	}
	return link
}

// NewDeviceFrom registers a device as a peer at the given address (for tests that need several client addresses).
func (h *Harness) NewDeviceFrom(remote string) Device {
	h.T.Helper()
	r := h.Do("POST", "/v1/devices", "", map[string]string{"platform": "test", "appVersion": "1.0.0"}, Remote(remote))
	if r.Status != 201 {
		h.T.Fatalf("register device: %d %s", r.Status, r.Raw)
	}
	return Device{ID: r.Str("deviceId"), Token: r.Str("token")}
}

// MustExec runs a statement on the writer, for setting up rows a test needs.
func (h *Harness) MustExec(query string, args ...any) {
	h.T.Helper()
	if _, err := h.DB.W.Exec(query, args...); err != nil {
		h.T.Fatalf("%s: %v", query, err)
	}
}

// Restart builds a new server over the same database and clock, as a process restart would: everything held in
// memory (the rate limiters) starts empty, everything in the database stays.
func (h *Harness) Restart() {
	h.T.Helper()
	var mailer mail.Mailer = h.Mail
	if h.opts.mailer != nil {
		mailer = h.opts.mailer
	}
	srv, err := api.New(api.Options{
		Config: h.Cfg, DB: h.DB, Clock: h.Clock, Mailer: mailer, Logger: api.NewLogger(h.Logs, slog.LevelInfo), Secret: h.Secret,
		Version: "9.9.9", Unlimited: h.opts.unlimited, Hooks: h.opts.hooks, Wait: h.opts.wait,
	})
	if err != nil {
		h.T.Fatalf("rebuild server: %v", err)
	}
	h.Server = srv
}

// SQLInt runs a query that returns one integer.
func (h *Harness) SQLInt(query string, args ...any) int64 {
	h.T.Helper()
	var n int64
	if err := h.DB.R.QueryRow(query, args...).Scan(&n); err != nil {
		h.T.Fatalf("%s: %v", query, err)
	}
	return n
}

// Checksum is a hash of every row of every table, so a test can show that a request changed nothing. exclude maps
// a table to columns left out (for example devices: last_seen_day).
func (h *Harness) Checksum(exclude map[string][]string) string {
	h.T.Helper()
	tables, err := h.DB.R.Query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
	if err != nil {
		h.T.Fatal(err)
	}
	var names []string
	for tables.Next() {
		var n string
		tables.Scan(&n)
		names = append(names, n)
	}
	tables.Close()
	sum := sha256.New()
	for _, t := range names {
		rows, err := h.DB.R.Query("SELECT * FROM " + t)
		if err != nil {
			h.T.Fatal(err)
		}
		cols, _ := rows.Columns()
		skip := map[string]bool{}
		for _, c := range exclude[t] {
			skip[c] = true
		}
		var lines []string
		for rows.Next() {
			vals := make([]any, len(cols))
			ptrs := make([]any, len(cols))
			for i := range vals {
				ptrs[i] = &vals[i]
			}
			if err := rows.Scan(ptrs...); err != nil {
				h.T.Fatal(err)
			}
			var b strings.Builder
			for i, v := range vals {
				if skip[cols[i]] {
					continue
				}
				if bs, ok := v.([]byte); ok {
					fmt.Fprintf(&b, "%s=x%s|", cols[i], hex.EncodeToString(bs))
				} else {
					fmt.Fprintf(&b, "%s=%T:%v|", cols[i], v, v)
				}
			}
			lines = append(lines, b.String())
		}
		rows.Close()
		sort.Strings(lines)
		fmt.Fprintf(sum, "table %s\n%s\n", t, strings.Join(lines, "\n"))
	}
	return hex.EncodeToString(sum.Sum(nil))
}
