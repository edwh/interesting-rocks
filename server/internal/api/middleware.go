package api

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"path"
	"regexp"
	"runtime/debug"
	"strconv"
	"strings"
	"time"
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
			"req", st.id, "method", r.Method, "path", r.URL.Path, "status", sw.status,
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

func (s *Server) inflightCap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if isData(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		busy := func() {
			s.writeAPIError(w, r, &Error{Status: http.StatusServiceUnavailable, Code: CodeBusy, Message: "The server is busy. Try again in a moment.", RetryAfterS: 2})
		}
		// One client address holds at most a quarter of the slots (SD-3), so one address sending slowly (or
		// anything else holding requests open) cannot make every route answer busy for everyone.
		key, _ := s.clientKey(r)
		if !s.holdSlot(key) {
			busy()
			return
		}
		defer s.dropSlot(key)
		select {
		case s.inflight <- struct{}{}:
			defer func() { <-s.inflight }()
		default:
			busy()
			return
		}
		if r.Body != nil && r.Body != http.NoBody {
			// The body must arrive within BodyReadTime of taking the slot, not the server's 15 s ReadTimeout; a route
			// with its own ReadTime (the photo upload) has that instead, and as long again to write its answer.
			rc := http.NewResponseController(w)
			if long := s.readTimeOf(r); long > 0 {
				_ = rc.SetReadDeadline(time.Now().Add(long))
				_ = rc.SetWriteDeadline(time.Now().Add(long + HandlerDeadline))
			} else {
				_ = rc.SetReadDeadline(time.Now().Add(BodyReadTime))
			}
		}
		next.ServeHTTP(w, r)
	})
}

// holdSlot counts one more request in flight for a client address; false when it already holds its share.
func (s *Server) holdSlot(key string) bool {
	share := max(cap(s.inflight)/4, 1)
	s.slotsMu.Lock()
	defer s.slotsMu.Unlock()
	if s.slotsBy[key] >= share {
		return false
	}
	s.slotsBy[key]++
	return true
}

func (s *Server) dropSlot(key string) {
	s.slotsMu.Lock()
	defer s.slotsMu.Unlock()
	if s.slotsBy[key]--; s.slotsBy[key] <= 0 {
		delete(s.slotsBy, key)
	}
}

// BodyReadTime is how long a request's body may take to arrive once its handler has a slot (SD-3): 10 seconds is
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

// agentRE finds the app's token anywhere in the agent, as a word of its own: the native HTTP client sends it first
// ("InterestingRocks/0.3.2 (android)"), the web view's own requests (the photo upload) end with it, because the app
// appends "InterestingRocks/<version> (+<website>)" to the system's agent (mobile/capacitor.config.ts).
var agentRE = regexp.MustCompile(`(?:^|[\s(;,])InterestingRocks/(\d+)\.(\d+)\.(\d+)`)

func semverOf(v string) ([3]int, bool) {
	var out [3]int
	core := v
	if i := strings.IndexAny(core, "-+"); i >= 0 {
		core = core[:i]
	}
	parts := strings.Split(core, ".")
	if len(parts) != 3 {
		return out, false
	}
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return out, false
		}
		out[i] = n
	}
	return out, true
}

// upgradeCheck answers 426 upgrade_required on every /v1 path except health and me when the app's version
// (the token InterestingRocks/<semver> wherever it stands in the User-Agent) is below MIN_APP_VERSION. A missing or
// unparsable agent, or one without the token (a browser), is allowed.
func (s *Server) upgradeCheck(next http.Handler) http.Handler {
	min, ok := semverOf(s.Cfg.MinAppVersion)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ok && isAPI(r.URL.Path) && r.URL.Path != "/v1/health" && r.URL.Path != "/v1/me" {
			if m := agentRE.FindStringSubmatch(r.Header.Get("User-Agent")); m != nil {
				var have [3]int
				for i := 0; i < 3; i++ {
					have[i], _ = strconv.Atoi(m[i+1])
				}
				if less(have, min) {
					s.writeAPIError(w, r, Errf(http.StatusUpgradeRequired, CodeUpgradeRequired, "Update the app to keep using this service."))
					return
				}
			}
		}
		next.ServeHTTP(w, r)
	})
}

func less(a, b [3]int) bool {
	for i := 0; i < 3; i++ {
		if a[i] != b[i] {
			return a[i] < b[i]
		}
	}
	return false
}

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
