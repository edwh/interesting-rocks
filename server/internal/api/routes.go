package api

import (
	"context"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"interestingrocks/internal/accounts"
	"interestingrocks/internal/config"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/ratelimit"
)

// Who may call a route.
type Who int

const (
	// Anyone needs no credentials.
	Anyone Who = iota
	// OptionalDevice uses the bearer when there is a valid one and carries on without it otherwise (E06).
	OptionalDevice
	// Device needs a registered device's bearer (401 invalid_token otherwise).
	Device
	// Account needs a device signed in to an account (403 not_signed_in otherwise).
	Account
	// Reviewer needs an account on the allow-list (403 forbidden otherwise; the list is read on every call).
	Reviewer
)

// Key says what a limiter counts by.
type Key int

const (
	ByIP      Key = iota // the client address (IPv6 as its /64)
	ByDevice             // the calling device's id
	ByAccount            // the account's user id
	ByAll                // one bucket for every caller
)

// Limit applies a named limiter to a route, keyed by Key.
type Limit struct {
	Name string
	By   Key
}

// Route is one entry of the route table.
type Route struct {
	// Pattern is "METHOD /path" in the Go 1.22 ServeMux syntax, for example "POST /v1/reports/{id}".
	Pattern string
	Who     Who
	// Limits are applied after authentication, in order. The per-address limiter req_ip and the per-device limiter
	// req_device are applied to every request without being listed.
	Limits []Limit
	// BodyCap is the most bytes of body: 16 KB when zero for a JSON route, 4 KB for a Page.
	BodyCap int64
	// Page marks an HTML page or form: the body may be a form, and the content type is not required to be JSON.
	Page bool
	// Multipart marks a route whose body is multipart/form-data (E29, the one exception to D-API-01): any other
	// content type is 415.
	Multipart bool
	// ReadTime, when set, replaces the 10 seconds a body may take to arrive (BodyReadTime) for this route, and the
	// handler deadline and the write deadline grow by as much. Only an exact path can have one (no {name}).
	ReadTime time.Duration
	// Stores marks a route that adds to what the server keeps: it is 503 busy while the disk is nearly full (MIN_FREE_MB),
	// so that signing in, reading and deleting still work then.
	Stores  bool
	Handler http.HandlerFunc
}

// Feature returns the routes of one feature, given the built server. Register one from an init() function in a
// file of package api of its own.
type Feature func(s *Server) []Route

var (
	features     = map[string]Feature{}
	limiterSpecs = map[string]func(*config.Config) ratelimit.Config{}
)

// RegisterFeature adds a feature's routes. name must be unique.
func RegisterFeature(name string, f Feature) {
	if _, dup := features[name]; dup {
		panic("api: feature registered twice: " + name)
	}
	features[name] = f
}

// RegisterLimiter declares a named limiter. The spec gets the configuration so a limit can follow a setting.
func RegisterLimiter(name string, spec func(*config.Config) ratelimit.Config) {
	if _, dup := limiterSpecs[name]; dup {
		panic("api: limiter registered twice: " + name)
	}
	limiterSpecs[name] = func(c *config.Config) ratelimit.Config {
		cfg := spec(c)
		cfg.Name = name
		return cfg
	}
}

// fixed is a limiter whose size does not depend on the configuration.
func fixed(capacity, refillPerSecond float64) func(*config.Config) ratelimit.Config {
	return func(*config.Config) ratelimit.Config {
		return ratelimit.Config{Capacity: capacity, RefillPerSecond: refillPerSecond}
	}
}

func (s *Server) collectRoutes() []Route {
	names := make([]string, 0, len(features))
	for n := range features {
		names = append(names, n)
	}
	sort.Strings(names)
	var all []Route
	for _, n := range names {
		all = append(all, features[n](s)...)
	}
	return all
}

type ctxKey struct{}

// reqState is what the pipeline learns about a request and shares with later layers and with the log line.
type reqState struct {
	id      string
	client  string // limiter key of the client address
	viaTLS  bool   // came through a trusted proxy that said https
	device  *accounts.Device
	account *accounts.Account
	errCode string
}

func stateOf(ctx context.Context) *reqState {
	st, _ := ctx.Value(ctxKey{}).(*reqState)
	return st
}

// RequestID is the id of the request (16 hex characters), also in the X-Request-Id header and the log line.
func RequestID(ctx context.Context) string {
	if st := stateOf(ctx); st != nil {
		return st.id
	}
	return ""
}

// ClientKey is the limiter key of the client address: the peer, or the address a trusted proxy forwarded; IPv6
// as its /64. It is never logged.
func ClientKey(ctx context.Context) string {
	if st := stateOf(ctx); st != nil {
		return st.client
	}
	return ""
}

// DeviceFrom is the authenticated device of a route that is not Anyone.
func DeviceFrom(ctx context.Context) (accounts.Device, bool) {
	if st := stateOf(ctx); st != nil && st.device != nil {
		return *st.device, true
	}
	return accounts.Device{}, false
}

// AccountFrom is the account of a route that is Account or Reviewer.
func AccountFrom(ctx context.Context) (accounts.Account, bool) {
	if st := stateOf(ctx); st != nil && st.account != nil {
		return *st.account, true
	}
	return accounts.Account{}, false
}

func bearer(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if len(h) > 7 && strings.EqualFold(h[:7], "Bearer ") {
		return strings.TrimSpace(h[7:])
	}
	return ""
}

const (
	defaultBodyCap = 16 << 10
	pageBodyCap    = 4 << 10
)

// wrap applies, in order: authentication, the device limiter, the account check, the route's limits, the body
// cap and content-type rule, and then the handler.
func (s *Server) wrap(rt Route) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		st := stateOf(r.Context())
		if rt.Who != Anyone {
			if !s.authenticate(w, r, rt.Who, st) {
				return
			}
		}
		for _, l := range rt.Limits {
			var key string
			switch l.By {
			case ByIP:
				key = st.client
			case ByDevice:
				if st.device != nil {
					key = st.device.ID
				}
			case ByAccount:
				if st.account != nil {
					key = itoa(st.account.UserID)
				}
			case ByAll:
				key = "all"
			}
			if key == "" {
				// A limit keyed by something the caller does not have: fall back to the client address so it
				// still counts against someone.
				key = st.client
			}
			if ok, wait := s.Allow(l.Name, key); !ok {
				s.WriteError(w, r, RateLimited(wait))
				return
			}
		}
		if hasBody(r.Method) {
			limit := rt.BodyCap
			if limit == 0 {
				limit = defaultBodyCap
				if rt.Page {
					limit = pageBodyCap
				}
			}
			if r.ContentLength > limit {
				s.WriteError(w, r, Errf(http.StatusRequestEntityTooLarge, CodeTooLarge, "The request is too large."))
				return
			}
			if rt.Multipart && !isMultipart(r.Header.Get("Content-Type")) {
				s.WriteError(w, r, Errf(http.StatusUnsupportedMediaType, CodeBadContentType, "Send multipart/form-data."))
				return
			}
			if !rt.Page && !rt.Multipart && r.ContentLength != 0 && !isJSON(r.Header.Get("Content-Type")) {
				s.WriteError(w, r, Errf(http.StatusUnsupportedMediaType, CodeBadContentType, "Send application/json."))
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, limit)
		}
		if rt.Stores && !s.hasRoom() {
			s.WriteError(w, r, &Error{Status: http.StatusServiceUnavailable, Code: CodeBusy, Message: "The server has no room for more just now.", RetryAfterS: 3600})
			return
		}
		rt.Handler(w, r)
	})
}

// roomCache remembers for a few seconds whether the disk has room.
type roomCache struct {
	mu   sync.Mutex
	at   time.Time
	room bool
}

// hasRoom says whether the file system of STATE_DIR still has MIN_FREE_MB free.
func (s *Server) hasRoom() bool {
	s.room.mu.Lock()
	defer s.room.mu.Unlock()
	if now := time.Now(); s.room.at.IsZero() || now.Sub(s.room.at) > 5*time.Second {
		free, known := photo.FreeBytes(s.Cfg.StateDir)
		had := s.room.room || s.room.at.IsZero()
		s.room.at, s.room.room = now, !known || free >= uint64(s.Cfg.MinFreeMB)<<20
		if had && !s.room.room {
			s.log.Error("the disk is nearly full: nothing more is stored", "free_mb", free>>20, "min_free_mb", s.Cfg.MinFreeMB)
		}
	}
	return s.room.room
}

func hasBody(method string) bool {
	return method == http.MethodPost || method == http.MethodPut || method == http.MethodPatch || method == http.MethodDelete
}

func itoa(n int64) string {
	if n == 0 {
		return "0"
	}
	var b [20]byte
	i := len(b)
	neg := n < 0
	if neg {
		n = -n
	}
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		b[i] = '-'
	}
	return string(b[i:])
}

// authenticate reads the bearer and checks what the route needs. It writes the error and returns false when the
// request must stop. The device row and the account are read fresh on every request (D-SRV-06).
func (s *Server) authenticate(w http.ResponseWriter, r *http.Request, who Who, st *reqState) bool {
	ctx := r.Context()
	dev, err := s.Accounts.DeviceByToken(ctx, bearer(r))
	switch {
	case err == nil:
		st.device = &dev
	case who == OptionalDevice:
		return true
	case err == accounts.ErrUnknownToken:
		s.WriteError(w, r, Errf(http.StatusUnauthorized, CodeInvalidToken, "The device token is missing or not known."))
		return false
	default:
		s.WriteError(w, r, err)
		return false
	}
	if ok, wait := s.Allow("req_device", dev.ID); !ok {
		s.WriteError(w, r, RateLimited(wait))
		return false
	}
	if who == Device || who == OptionalDevice {
		return true
	}
	if !dev.SignedIn() {
		s.WriteError(w, r, Errf(http.StatusForbidden, CodeNotSignedIn, "Sign in to do this."))
		return false
	}
	acc, err := s.Accounts.AccountByID(ctx, dev.UserID)
	if err != nil {
		s.WriteError(w, r, err)
		return false
	}
	st.account = &acc
	if who == Reviewer && !s.IsReviewer(acc) {
		s.WriteError(w, r, Errf(http.StatusForbidden, CodeForbidden, "Not allowed."))
		return false
	}
	return true
}

func init() {
	RegisterLimiter("req_ip", fixed(300, 10))
	RegisterLimiter("req_device", fixed(60, 4))
}
