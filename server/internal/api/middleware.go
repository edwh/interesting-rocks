package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"path"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"

	"interestingrocks/internal/appversion"
	"interestingrocks/internal/ratelimit"
)

// NewLogger returns the JSON logger of the server: key "ts" for the time, one line per request, written to w.
// Nothing that identifies a person or authenticates a request is ever passed to it.
func NewLogger(w io.Writer, level slog.Level) *slog.Logger {
	return slog.New(slog.NewJSONHandler(w, &slog.HandlerOptions{
		Level: level,
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			if len(groups) == 0 && a.Key == slog.TimeKey {
				a.Key = "ts"
			}
			return a
		},
	}))
}

// buildPipeline composes the layers. Outermost first: request id, logging, panic recovery, the in-flight cap,
// the handler deadline, the client address, security headers, CORS, the app-version check, the address limiter,
// then the router (design D-SRV-10; logging sits outside recovery so a 500 from a panic is logged with its
// status, and the client address is known before the headers because HSTS depends on the proxy).
func (s *Server) buildPipeline() http.Handler {
	var h http.Handler = http.HandlerFunc(s.dispatch)
	h = s.limitAddress(h)
	h = s.upgradeCheck(h)
	h = s.cors(h)
	h = s.securityHeaders(h)
	h = s.clientAddress(h)
	h = s.deadline(h)
	h = s.inflightCap(h)
	h = s.recoverPanic(h)
	h = s.logRequests(h)
	h = s.requestID(h)
	return h
}

// statusWriter records what a handler wrote, for the log line.
type statusWriter struct {
	http.ResponseWriter
	status int
	bytes  int64
}

func (w *statusWriter) WriteHeader(code int) {
	if w.status == 0 {
		w.status = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	n, err := w.ResponseWriter.Write(b)
	w.bytes += int64(n)
	return n, err
}

// Unwrap lets http.ResponseController reach the real writer (deadlines, flushing).
func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (s *Server) requestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b [8]byte
		_, _ = rand.Read(b[:])
		st := &reqState{id: hex.EncodeToString(b[:])}
		w.Header().Set("X-Request-Id", st.id)
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, st)))
	})
}

func (s *Server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(sw, r)
		st := stateOf(r.Context())
		if sw.status == 0 {
			sw.status = http.StatusOK
		}
		attrs := []any{
			"req", st.id, "method", r.Method, "path", loggedPath(r.URL.Path), "status", sw.status,
			"ms", time.Since(start).Milliseconds(), "bytes", sw.bytes,
		}
		if st.device != nil {
			attrs = append(attrs, "dev", st.device.ID)
		}
		if st.errCode != "" {
			attrs = append(attrs, "err", st.errCode)
		}
		s.log.Info("request", attrs...)
	})
}

func (s *Server) recoverPanic(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if p := recover(); p != nil {
				if p == http.ErrAbortHandler {
					panic(p)
				}
				// The stack, never the request (no headers, no body, no query).
				s.log.Error("panic", "req", RequestID(r.Context()), "panic", strconv.Quote(stringOf(p)), "stack", string(debug.Stack()))
				s.writeAPIError(w, r, Internal())
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func stringOf(p any) string {
	switch v := p.(type) {
	case error:
		return v.Error()
	case string:
		return v
	}
	return "panic"
}

func isData(path string) bool { return strings.HasPrefix(path, "/data/") }

// inflightCap keeps a few clients from using up what everyone shares (SD-3, decision I-81). A request takes a slot of
// MAX_INFLIGHT only for the work: a small body is read first, in a pool of its own, and a photo upload has another pool
// for the whole of its (long) time. Each pool gives one client address, and one IPv6 line, no more than a share. A
// request that is refused, or that carries a body nobody reads, does not keep its connection while the body is awaited.
func (s *Server) inflightCap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if isData(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		rc := http.NewResponseController(w)
		busy := func() {
			s.writeAPIError(w, r, &Error{Status: http.StatusServiceUnavailable, Code: CodeBusy, Message: "The server is busy. Try again in a moment.", RetryAfterS: 2})
		}
		// hurry gives up on a body: net/http reads what is left of a small one before it answers, and would wait for it
		// until the read deadline with the slots already free (scan of 29 December 2026, F21).
		hurry := func() {
			w.Header().Set("Connection", "close")
			_ = rc.SetReadDeadline(time.Now().Add(unreadBodyTime))
		}
		key, _ := s.clientKey(r)
		body := r.Body != nil && r.Body != http.NoBody

		if long := s.readTimeOf(r); long > 0 {
			release, ok := s.uploads.take(key)
			if !ok {
				hurry()
				busy()
				return
			}
			defer release()
			// The long time for the body is the handler's to give, once it knows who is sending (stallBody).
			_ = rc.SetReadDeadline(time.Now().Add(BodyReadTime))
			_ = rc.SetWriteDeadline(time.Now().Add(long + HandlerDeadline))
			seen := &endBody{ReadCloser: r.Body}
			r.Body = seen
			next.ServeHTTP(w, r)
			if !seen.ended {
				_ = rc.SetReadDeadline(time.Now().Add(unreadBodyTime))
			}
			return
		}

		if body && (!hasBody(r.Method) || r.ContentLength > s.smallBody) {
			hurry() // a GET with a body, or one too large for any route (413, from the length alone)
			if !hasBody(r.Method) {
				r.Body = http.NoBody
			}
		} else if body {
			release, ok := s.sending.take(key)
			if !ok {
				hurry()
				busy()
				return
			}
			_ = rc.SetReadDeadline(time.Now().Add(BodyReadTime))
			var buf bytes.Buffer
			_, err := buf.ReadFrom(io.LimitReader(r.Body, s.smallBody+1))
			release()
			if err != nil {
				hurry()
				r.Body = io.NopCloser(io.MultiReader(&buf, failedBody{err})) // the handler answers as for any body cut short
			} else {
				if int64(buf.Len()) > s.smallBody {
					hurry()
				} else {
					_ = rc.SetReadDeadline(time.Now().Add(HandlerDeadline + BodyReadTime)) // past the handler: it is only the watch for a closed connection now
				}
				r.Body = io.NopCloser(&buf)
			}
		}
		release, ok := s.inflight.take(key)
		if !ok {
			busy()
			return
		}
		defer release()
		next.ServeHTTP(w, r)
	})
}

// unreadBodyTime is how long a connection may take to deliver a body nobody will read, before it is closed.
const unreadBodyTime = time.Second

// failedBody gives the error that ended a body.
type failedBody struct{ err error }

func (f failedBody) Read([]byte) (int, error) { return 0, f.err }

// endBody notes whether a body was read to its end.
type endBody struct {
	io.ReadCloser
	ended bool
}

func (b *endBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if err == io.EOF {
		b.ended = true
	}
	return n, err
}

// slots is a pool of which one client address may hold a share: one part in `parts`. An IPv6 client's /56 may hold as
// much as an address, and its /48 twice that.
type slots struct {
	size, parts int

	mu   sync.Mutex
	used int
	by   map[string]int
}

func newSlots(size, parts int) *slots {
	return &slots{size: size, parts: parts, by: map[string]int{}}
}

// take holds one place for a client; release gives it back. ok is false when the pool or the client's share is full.
func (p *slots) take(key string) (release func(), ok bool) {
	share := max(p.size/p.parts, 1)
	keys := append([]string{key}, ratelimit.Networks(key)...)
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.used >= p.size {
		return nil, false
	}
	for i, k := range keys {
		if limit := share * max(i, 1); p.by[k] >= limit {
			return nil, false
		}
	}
	p.used++
	for _, k := range keys {
		p.by[k]++
	}
	return func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		p.used--
		for _, k := range keys {
			if p.by[k]--; p.by[k] <= 0 {
				delete(p.by, k)
			}
		}
	}, true
}

// loggedPath is a request's path as the log keeps it: short, so that one client cannot push everything else out of the
// journal, and without the key of a shared visit, which is all that keeps that page private.
func loggedPath(p string) string {
	if rest, ok := strings.CutPrefix(p, "/visit/"); ok {
		_, tail, _ := strings.Cut(rest, "/")
		p = strings.TrimSuffix("/visit/*/"+tail, "/")
	}
	if len(p) > 200 {
		p = strings.ToValidUTF8(p[:200], "") + "..."
	}
	return p
}

// BodyReadTime is how long a request's body may take to arrive (SD-3): 10 seconds is
// 25 KB a second for the largest body (sync, 256 KB). An I/O limit on the wall clock.
const BodyReadTime = 10 * time.Second

// HandlerDeadline is how long a handler may take (data files excepted).
const HandlerDeadline = 20 * time.Second

func (s *Server) deadline(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if isData(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), HandlerDeadline+s.readTimeOf(r))
		defer cancel()
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// readTimeOf is the ReadTime of the route a request is for, or 0 (exact paths only, so no routing is needed).
func (s *Server) readTimeOf(r *http.Request) time.Duration {
	if len(s.readTimes) == 0 {
		return 0
	}
	return s.readTimes[r.Method+" "+r.URL.Path]
}

// clientKey works out the client address: the peer, unless the peer is a trusted proxy, in which case the
// rightmost X-Forwarded-For entry that is not itself a trusted proxy (the peer if there is none). IPv4 is the
// full address; IPv6 is its /64. Without a trusted peer the header is ignored.
func (s *Server) clientKey(r *http.Request) (key string, trustedPeer bool) {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	peer, err := netip.ParseAddr(host)
	if err != nil {
		return host, false
	}
	peer = peer.Unmap()
	trusted := func(a netip.Addr) bool {
		for _, p := range s.Cfg.TrustedProxies {
			if p.Contains(a) {
				return true
			}
		}
		return false
	}
	chosen := peer
	if trusted(peer) {
		trustedPeer = true
		var hops []string
		for _, v := range r.Header.Values("X-Forwarded-For") {
			hops = append(hops, strings.Split(v, ",")...)
		}
		for i := len(hops) - 1; i >= 0; i-- {
			a, err := netip.ParseAddr(strings.TrimSpace(hops[i]))
			if err != nil {
				break // an entry that is not an address: stop trusting the chain here, keep the peer
			}
			a = a.Unmap()
			if !trusted(a) {
				chosen = a
				break
			}
		}
	}
	if chosen.Is6() {
		p, _ := chosen.Prefix(64)
		return p.Masked().Addr().String() + "/64", trustedPeer
	}
	return chosen.String(), trustedPeer
}

// ClientKeyOf is clientKey for tests of the trusted-proxy rules.
func (s *Server) ClientKeyOf(r *http.Request) string {
	k, _ := s.clientKey(r)
	return k
}

func (s *Server) clientAddress(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		st := stateOf(r.Context())
		key, trusted := s.clientKey(r)
		st.client = key
		st.viaTLS = trusted && strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
		next.ServeHTTP(w, r)
	})
}

func isAPI(path string) bool { return strings.HasPrefix(path, "/v1/") || path == "/v1" }

func isPagePath(path string) bool {
	return !isAPI(path) && !isData(path) && !strings.HasPrefix(path, "/.well-known/")
}

// referrerPolicy is no-referrer everywhere but the review pages that hold forms. Under no-referrer a browser sends
// "Origin: null" with a form post even to its own origin, so the review forms' origin check (sameOrigin) refused every
// decision made from a real browser; same-origin lets the browser name its origin and still sends nothing to another
// site. /review/session keeps no-referrer: its address holds the emailed link.
func referrerPolicy(path string) string {
	if (path == "/review" || strings.HasPrefix(path, "/review/")) && path != "/review/session" {
		return "same-origin"
	}
	return "no-referrer"
}

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", referrerPolicy(r.URL.Path))
		if isData(r.URL.Path) {
			h.Set("Cross-Origin-Resource-Policy", "cross-origin")
		} else {
			h.Set("Cross-Origin-Resource-Policy", "same-site")
		}
		if stateOf(r.Context()).viaTLS {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		switch {
		case isAPI(r.URL.Path):
			h.Set("Cache-Control", "no-store")
		case isPagePath(r.URL.Path):
			h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
			h.Set("X-Frame-Options", "DENY")
			h.Set("Permissions-Policy", "geolocation=(), camera=(), microphone=()")
			p := r.URL.Path
			if p == "/signin" || strings.HasPrefix(p, "/account/") || p == "/review" || strings.HasPrefix(p, "/review/") {
				h.Set("X-Robots-Tag", "noindex")
			}
		}
		next.ServeHTTP(w, r)
	})
}

// cors answers for the WebView origins on /v1 only: an Origin in CORS_ORIGINS gets Access-Control-Allow-Origin
// for itself, and preflight is answered for /v1 paths that exist. Pages, review routes and data files get none
// here (data files send their own "*").
func (s *Server) cors(next http.Handler) http.Handler {
	allowed := map[string]bool{}
	for _, o := range s.Cfg.CORSOrigins {
		allowed[o] = true
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin == "" || !isAPI(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		h := w.Header()
		h.Add("Vary", "Origin")
		if !allowed[origin] {
			next.ServeHTTP(w, r)
			return
		}
		if r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != "" {
			probe := r.Clone(r.Context())
			probe.Method = r.Header.Get("Access-Control-Request-Method")
			if _, pattern := s.mux.Handler(probe); pattern == "" {
				next.ServeHTTP(w, r) // an unlisted path or method: refused like any other request
				return
			}
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
			h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			h.Set("Access-Control-Max-Age", "600")
			h.Add("Vary", "Access-Control-Request-Method")
			h.Add("Vary", "Access-Control-Request-Headers")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		h.Set("Access-Control-Allow-Origin", origin)
		next.ServeHTTP(w, r)
	})
}

// upgradeCheck answers 426 upgrade_required on every /v1 path except health, me and the app-version rule itself when
// the app that sent the request is older than its platform's minimum (package appversion: the rules set with
// `rocks-server app-version`, and MIN_APP_VERSION for every platform). The app's version and platform come from its
// token InterestingRocks/<version> wherever it stands in the User-Agent (D-API-07). A request without the token (a
// browser, a script) is let through.
func (s *Server) upgradeCheck(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if isAPI(r.URL.Path) && !upgradeExempt[r.URL.Path] {
			c := appversion.FromAgent(r.Header.Get("User-Agent"))
			if c.Version != "" && appversion.Decide(s.appRules.Rules(r.Context()), s.Cfg.MinAppVersion, c).Refuse {
				s.writeAPIError(w, r, Errf(http.StatusUpgradeRequired, CodeUpgradeRequired, "Update the app to keep using this service."))
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// upgradeExempt are the paths an app below the minimum may still use: health, its own account (so the account screen
// can say who is signed in), and the rule, which is how the app learns it must update.
var upgradeExempt = map[string]bool{"/v1/health": true, "/v1/me": true, "/v1/app-version": true}

func (s *Server) limitAddress(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ok, wait := s.Allow("req_ip", stateOf(r.Context()).client); !ok {
			s.writeAPIError(w, r, RateLimited(wait))
			return
		}
		next.ServeHTTP(w, r)
	})
}

// capture is a response writer that keeps the status and Allow header and discards the body: it lets the router's
// own 404 and 405 be turned into the one error shape.
type capture struct {
	h    http.Header
	code int
}

func (c *capture) Header() http.Header         { return c.h }
func (c *capture) Write(b []byte) (int, error) { return len(b), nil }
func (c *capture) WriteHeader(code int)        { c.code = code }

// dispatch runs the router; a path or method no route matches is 404 or 405 in the error shape.
func (s *Server) dispatch(w http.ResponseWriter, r *http.Request) {
	// Paths that need cleaning (//, /./, /../) are not redirected: the router would answer with a redirect built
	// from the request, and the server never redirects to anything a request supplies.
	if p := r.URL.Path; p != "" && p != path.Clean(p) && p != path.Clean(p)+"/" {
		s.writeAPIError(w, r, NotFound())
		return
	}
	h, pattern := s.mux.Handler(r)
	if pattern != "" {
		// Serve through the mux itself, not the handler it returned: the mux sets the path values ({id}) on the
		// request only when it serves it.
		s.mux.ServeHTTP(w, r)
		return
	}
	c := &capture{h: http.Header{}}
	h.ServeHTTP(c, r)
	if c.code == http.StatusMethodNotAllowed {
		if allow := c.h.Get("Allow"); allow != "" {
			w.Header().Set("Allow", allow)
		}
		s.writeAPIError(w, r, Errf(http.StatusMethodNotAllowed, CodeMethodNotAllowed, "That method is not allowed here."))
		return
	}
	s.writeAPIError(w, r, NotFound())
}
