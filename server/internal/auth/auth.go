package auth

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"interestingrocks/internal/accounts"
	"interestingrocks/internal/clock"
	"interestingrocks/internal/mail"
	"interestingrocks/internal/ratelimit"
	"interestingrocks/internal/store"
	"interestingrocks/internal/tokens"
)

// Sizes and times of a sign-in (api.md D-API-11, D-API-14; design 5.1).
const (
	LinkBytes    = 32 // the emailed link: 43 characters
	RequestBytes = 18 // the request id the device polls: 24 characters
	LinkTTL      = 15 * time.Minute
	PollAfterMs  = 3000
	MaxPending   = 5 // waiting links per device and per address
)

// Errors the API maps to its codes.
var (
	ErrBadEmail    = errors.New("auth: the address is not acceptable")
	ErrLinkInvalid = errors.New("auth: the link is unknown, expired, withdrawn or used")
	ErrMailFailed  = errors.New("auth: the mail could not be handed over")
)

// RateLimitError is returned when a limit refuses a request. RetryAfterS is for Retry-After.
type RateLimitError struct{ RetryAfterS int }

func (e *RateLimitError) Error() string {
	return fmt.Sprintf("auth: rate limited, retry after %d s", e.RetryAfterS)
}

func init() {
	store.RegisterQuery("auth.poll", pollSQL)
	store.RegisterQuery("auth.count_logins_by_email", "SELECT count(*), COALESCE(min(created_at), 0) FROM logins WHERE email = ? AND kind = 'app' AND created_at > ?")
	store.RegisterQuery("auth.count_mail", "SELECT count(*), COALESCE(min(at), 0) FROM mail_log WHERE at > ?")
	store.RegisterQuery("auth.count_signin_mail", countSignInMailSQL)
	store.RegisterQuery("auth.count_other_mail", countOtherMailSQL)
	store.RegisterQuery("auth.user_by_email", "SELECT id, sync_id FROM users WHERE email = ?")
}

// Settings configure a Service.
type Settings struct {
	PublicURL   string // base of the emailed link, no trailing slash
	ReviewEmail string // the store-reviewer address (lower-case); empty means the feature is off
	Secret      []byte // HMAC key (blocked addresses, deletion codes)
	MailPerHour int    // the overall mail ceiling (RATE_MAIL_PER_HOUR)
	// MailSignInShare is the percentage of MailPerHour that sign-in mail may use (RATE_MAIL_SIGNIN_SHARE, 80;
	// decisions.md I-19), so a flood of sign-in requests leaves room for deletion and review mail.
	MailSignInShare int
	// Unlimited switches every limit of sign-in off. It exists for the scripted scenarios of
	// core/fixtures/auth/signin-flow.json, which do not test limits; it is never set by the program.
	Unlimited bool
}

// Hooks are for tests only: they inject a fault or watch a lookup.
type Hooks struct {
	// AfterApprove runs inside the approval transaction after the link was marked approved; an error rolls the
	// whole approval back (S-16).
	AfterApprove func() error
	// OnUserLookup is called whenever a user row is looked up or made by address (S-03: Start never calls it).
	OnUserLookup func()
}

// Service runs sign-in. It is safe for concurrent use.
type Service struct {
	DB       *store.DB
	Clock    clock.Clock
	Mail     mail.Mailer
	Accounts *accounts.Store
	Settings Settings
	Hooks    Hooks

	addr, ip, ipHour, device *ratelimit.Buckets
}

// New returns a Service with the limiters of design section 14.
func New(db *store.DB, clk clock.Clock, m mail.Mailer, acc *accounts.Store, s Settings) *Service {
	if s.MailPerHour <= 0 {
		s.MailPerHour = 300
	}
	if s.MailSignInShare <= 0 || s.MailSignInShare > 100 {
		s.MailSignInShare = 80
	}
	return &Service{
		DB: db, Clock: clk, Mail: m, Accounts: acc, Settings: s,
		addr:   ratelimit.New(ratelimit.Config{Name: "signin_addr", Capacity: 2, RefillPerSecond: 1.0 / 30}, clk),
		ip:     ratelimit.New(ratelimit.Config{Name: "signin_ip", Capacity: 10, RefillPerSecond: 1.0 / 180}, clk),
		ipHour: ratelimit.New(ratelimit.Config{Name: "signin_ip_hour", Capacity: 20, RefillPerSecond: 20.0 / 3600}, clk),
		device: ratelimit.New(ratelimit.Config{Name: "signin_device", Capacity: 10, RefillPerSecond: 10.0 / 3600}, clk),
	}
}

// StartInput is what Start needs: who asked (device and client address key) and for which address.
type StartInput struct {
	DeviceID  string
	ClientKey string // the limiter key of the client address (IPv6 as its /64)
	Email     string // as typed
}

// StartResult is the same for every valid address, known or not (D-API-15).
type StartResult struct {
	Request   string
	ExpiresAt time.Time
	PollAfter int // milliseconds
}

// Start begins a sign-in: checks the limits, records a waiting login, withdraws what the rules say, and sends the
// mail after the transaction commits. No user lookup happens here. For the store-reviewer address nothing is
// sent and the device is signed in at once, with the same answer as any other.
func (s *Service) Start(ctx context.Context, in StartInput) (StartResult, error) {
	email, ok := NormaliseEmail(in.Email)
	if !ok {
		return StartResult{}, ErrBadEmail
	}
	sandbox := s.Settings.ReviewEmail != "" && email == s.Settings.ReviewEmail
	if !sandbox {
		if err := s.checkLimits(ctx, in, email); err != nil {
			return StartResult{}, err
		}
	}

	now := s.Clock.Now()
	request := tokens.New(RequestBytes)
	link := tokens.New(LinkBytes)
	expires := now.Add(LinkTTL)
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx,
			"INSERT INTO logins(request, link_hash, kind, device_id, email, created_at, expires_at) VALUES (?, ?, 'app', ?, ?, ?, ?)",
			request, tokens.Hash(link, LinkBytes), in.DeviceID, email, now.Unix(), expires.Unix()); err != nil {
			return err
		}
		// A different address withdraws this device's unopened links to other addresses; the same address keeps them.
		if _, err := tx.ExecContext(ctx,
			"UPDATE logins SET withdrawn_at = ? WHERE device_id = ? AND email <> ? AND approved_at IS NULL AND withdrawn_at IS NULL",
			now.Unix(), in.DeviceID, email); err != nil {
			return err
		}
		if err := capPending(ctx, tx, "device_id", in.DeviceID, now); err != nil {
			return err
		}
		if err := capPending(ctx, tx, "email", email, now); err != nil {
			return err
		}
		if !sandbox {
			return LogMailTx(tx, mail.KindSignIn, now)
		}
		return nil
	})
	if err != nil {
		return StartResult{}, fmt.Errorf("start sign-in: %w", err)
	}
	res := StartResult{Request: request, ExpiresAt: expires, PollAfter: PollAfterMs}

	if sandbox {
		if _, err := s.Approve(ctx, link, ""); err != nil {
			return StartResult{}, fmt.Errorf("start sign-in: %w", err)
		}
		return res, nil
	}
	url := s.Settings.PublicURL + "/signin?t=" + link
	if err := s.Mail.Send(ctx, mail.SignIn(email, url)); err != nil {
		// The row stays and expires. The error says nothing about the link or the address.
		return StartResult{}, fmt.Errorf("%w: %v", ErrMailFailed, sanitise(err))
	}
	return res, nil
}

// sanitise keeps a mailer error short and free of the address (mailers already avoid it; this is a second guard).
func sanitise(err error) string {
	s := err.Error()
	if len(s) > 200 {
		s = s[:200]
	}
	return strings.ReplaceAll(s, "@", "(at)")
}

// capPending withdraws the oldest waiting links beyond MaxPending for one column (device_id or email).
// col is one of two constants, never input.
func capPending(ctx context.Context, tx *sql.Tx, col, val string, now time.Time) error {
	if col != "device_id" && col != "email" {
		panic("auth: capPending column")
	}
	rows, err := tx.QueryContext(ctx,
		"SELECT request FROM logins WHERE "+col+" = ? AND kind = 'app' AND approved_at IS NULL AND withdrawn_at IS NULL AND expires_at > ? ORDER BY created_at, rowid",
		val, now.Unix())
	if err != nil {
		return err
	}
	var reqs []string
	for rows.Next() {
		var r string
		if err := rows.Scan(&r); err != nil {
			rows.Close()
			return err
		}
		reqs = append(reqs, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for len(reqs) > MaxPending {
		if _, err := tx.ExecContext(ctx, "UPDATE logins SET withdrawn_at = ? WHERE request = ?", now.Unix(), reqs[0]); err != nil {
			return err
		}
		reqs = reqs[1:]
	}
	return nil
}

// checkLimits applies every sign-in limit, counted from the database where it must survive a restart.
func (s *Service) checkLimits(ctx context.Context, in StartInput, email string) error {
	if s.Settings.Unlimited {
		return nil
	}
	now := s.Clock.Now()
	hourAgo := now.Add(-time.Hour).Unix()

	// More than 6 per address in an hour, however spaced (from logins).
	var n int
	var oldest int64
	if err := s.DB.R.QueryRowContext(ctx, "SELECT count(*), COALESCE(min(created_at), 0) FROM logins WHERE email = ? AND kind = 'app' AND created_at > ?",
		email, hourAgo).Scan(&n, &oldest); err != nil {
		return fmt.Errorf("count sign-ins: %w", err)
	}
	if n >= 6 {
		return &RateLimitError{RetryAfterS: untilFree(oldest, now)}
	}
	// The overall mail ceiling (from mail_log), and sign-in's share of it (I-19).
	if err := s.CheckMailCeiling(ctx); err != nil {
		return err
	}
	share := s.Settings.MailPerHour * s.Settings.MailSignInShare / 100
	if err := s.DB.R.QueryRowContext(ctx, countSignInMailSQL, mail.KindSignIn, hourAgo).Scan(&n, &oldest); err != nil {
		return fmt.Errorf("count sign-in mail: %w", err)
	}
	if n >= share {
		return &RateLimitError{RetryAfterS: untilFree(oldest, now)}
	}
	for _, b := range []struct {
		l   *ratelimit.Buckets
		key string
	}{{s.addr, email}, {s.ip, in.ClientKey}, {s.ipHour, in.ClientKey}, {s.device, in.DeviceID}} {
		if ok, wait := b.l.Allow(b.key); !ok {
			return &RateLimitError{RetryAfterS: wait}
		}
	}
	return nil
}

const countSignInMailSQL = "SELECT count(*), COALESCE(min(at), 0) FROM mail_log WHERE kind = ? AND at > ?"

func untilFree(oldest int64, now time.Time) int {
	wait := int(oldest + 3600 - now.Unix())
	if wait < 1 {
		wait = 1
	}
	return wait
}

// CheckMailCeiling refuses (RateLimitError) when RATE_MAIL_PER_HOUR messages have been sent in the last hour,
// counted from mail_log so a restart does not reset it. Every feature that sends mail calls it first.
func (s *Service) CheckMailCeiling(ctx context.Context) error {
	if s.Settings.Unlimited {
		return nil
	}
	now := s.Clock.Now()
	var n int
	var oldest int64
	if err := s.DB.R.QueryRowContext(ctx, "SELECT count(*), COALESCE(min(at), 0) FROM mail_log WHERE at > ?", now.Add(-time.Hour).Unix()).Scan(&n, &oldest); err != nil {
		return fmt.Errorf("count mail: %w", err)
	}
	if n >= s.Settings.MailPerHour {
		return &RateLimitError{RetryAfterS: untilFree(oldest, now)}
	}
	return nil
}

const countOtherMailSQL = "SELECT count(*), COALESCE(min(at), 0) FROM mail_log WHERE kind <> ? AND at > ?"

// CheckMailRoom refuses (RateLimitError) unless n more messages fit in the part of the hourly ceiling that sign-in
// mail may not use: the mail of every other kind sent in the last hour, plus n, must stay within RATE_MAIL_PER_HOUR
// less sign-in's share (RATE_MAIL_SIGNIN_SHARE). The review notice (design 8.6, I-40) calls it, so a notice never
// takes room that sign-in may need. Counted from mail_log, so a restart does not reset it.
func (s *Service) CheckMailRoom(ctx context.Context, n int) error {
	if s.Settings.Unlimited {
		return nil
	}
	now := s.Clock.Now()
	var others int
	var oldest int64
	if err := s.DB.R.QueryRowContext(ctx, countOtherMailSQL, mail.KindSignIn, now.Add(-time.Hour).Unix()).Scan(&others, &oldest); err != nil {
		return fmt.Errorf("count mail: %w", err)
	}
	room := s.Settings.MailPerHour - s.Settings.MailPerHour*s.Settings.MailSignInShare/100
	if others+n > room {
		return &RateLimitError{RetryAfterS: untilFree(oldest, now)}
	}
	return nil
}

// LogMailTx records a send attempt for the overall ceiling (D-SRV-16).
func LogMailTx(tx *sql.Tx, kind string, now time.Time) error {
	_, err := tx.Exec("INSERT INTO mail_log(at, kind) VALUES (?, ?)", now.Unix(), kind)
	return err
}

// ApproveResult says whether the caller was the device that asked.
type ApproveResult struct{ SignedIn bool }

// Approve completes a sign-in from the emailed link, wherever it was opened. In one transaction it marks the link
// approved (exactly one row, so a link works once, even under a race), finds or makes the user, signs in the
// device that asked, and withdraws that device's other waiting links. Any failure rolls it all back and the same
// link can be tried again. callerDeviceID is the device whose bearer came with the request, or "" for none; the
// result's SignedIn is true only when it is the asking device.
func (s *Service) Approve(ctx context.Context, link, callerDeviceID string) (ApproveResult, error) {
	hash, ok := tokens.HashOf(link, LinkBytes)
	if !ok {
		return ApproveResult{}, ErrLinkInvalid
	}
	now := s.Clock.Now()
	var res ApproveResult
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		r, err := tx.ExecContext(ctx,
			"UPDATE logins SET approved_at = ? WHERE link_hash = ? AND approved_at IS NULL AND withdrawn_at IS NULL AND expires_at > ?",
			now.Unix(), hash, now.Unix())
		if err != nil {
			return err
		}
		if n, _ := r.RowsAffected(); n != 1 {
			return ErrLinkInvalid
		}
		if s.Hooks.AfterApprove != nil {
			if err := s.Hooks.AfterApprove(); err != nil {
				return err
			}
		}
		var request, kind, email string
		var deviceID sql.NullString
		if err := tx.QueryRowContext(ctx, "SELECT request, kind, device_id, email FROM logins WHERE link_hash = ?", hash).
			Scan(&request, &kind, &deviceID, &email); err != nil {
			return err
		}
		if kind != "app" || !deviceID.Valid {
			// Browser (review) sign-ins are completed by the review package; this one signs devices in.
			return ErrLinkInvalid
		}
		var blocked int
		if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM blocked_emails WHERE email_hmac = ?", tokens.MAC(s.Settings.Secret, "blocked", email)).Scan(&blocked); err != nil {
			return err
		}
		if blocked > 0 {
			return ErrLinkInvalid
		}
		sandbox := s.Settings.ReviewEmail != "" && email == s.Settings.ReviewEmail
		userID, err := s.findOrCreateUser(ctx, tx, email, sandbox, now)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE logins SET user_id = ? WHERE link_hash = ?", userID, hash); err != nil {
			return err
		}
		if sandbox {
			if err := wipeAccountTx(ctx, tx, userID); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, "UPDATE devices SET user_id = ?, signed_in_at = ? WHERE id = ?", userID, now.Unix(), deviceID.String); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx,
			"UPDATE logins SET withdrawn_at = ? WHERE device_id = ? AND request <> ? AND approved_at IS NULL AND withdrawn_at IS NULL",
			now.Unix(), deviceID.String, request); err != nil {
			return err
		}
		res.SignedIn = callerDeviceID != "" && callerDeviceID == deviceID.String
		return nil
	})
	if err != nil {
		if errors.Is(err, ErrLinkInvalid) {
			return ApproveResult{}, ErrLinkInvalid
		}
		return ApproveResult{}, fmt.Errorf("approve sign-in: %w", err)
	}
	return res, nil
}

func (s *Service) findOrCreateUser(ctx context.Context, tx *sql.Tx, email string, sandbox bool, now time.Time) (int64, error) {
	if s.Hooks.OnUserLookup != nil {
		s.Hooks.OnUserLookup()
	}
	var id int64
	err := tx.QueryRowContext(ctx, "SELECT id FROM users WHERE email = ?", email).Scan(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	sb := 0
	if sandbox {
		sb = 1
	}
	r, err := tx.ExecContext(ctx, "INSERT INTO users(email, created_at, sync_id, sandbox) VALUES (?, ?, ?, ?)",
		email, now.Unix(), tokens.New(accounts.SyncIDBytes), sb)
	if err != nil {
		return 0, err
	}
	return r.LastInsertId()
}

// wipeAccountTx empties the store-reviewer account at each sign-in: reports, photos, comments, new places, shared visits,
// sync rows, suggestions, deletion requests and browser sessions go, and every device is unbound (the asking device is bound
// again by the caller). The files of its photos have no row from then on: the daily prune deletes them (photo.Files.Sweep).
func wipeAccountTx(ctx context.Context, tx *sql.Tx, userID int64) error {
	for _, q := range []string{
		"DELETE FROM visit_shares WHERE user_id = ?",
		"DELETE FROM reports WHERE user_id = ?",
		"DELETE FROM photos WHERE user_id = ?",
		"DELETE FROM comments WHERE user_id = ?",
		"DELETE FROM proposals WHERE user_id = ?",
		"DELETE FROM sync_items WHERE user_id = ?",
		"DELETE FROM suggestions WHERE user_id = ?",
		"DELETE FROM deletions WHERE user_id = ?",
		"DELETE FROM web_sessions WHERE user_id = ?",
		"UPDATE devices SET user_id = NULL, signed_in_at = NULL WHERE user_id = ?",
	} {
		if _, err := tx.ExecContext(ctx, q, userID); err != nil {
			return err
		}
	}
	return nil
}

// PollResult is what a poll says. Account is set only when Status is "approved".
type PollResult struct {
	Status  string // pending | approved | expired | unknown
	Account accounts.Account
}

const pollSQL = `SELECT l.approved_at IS NOT NULL, l.withdrawn_at IS NOT NULL, l.expires_at, COALESCE(l.user_id, 0), COALESCE(d.user_id, 0)
	FROM logins l JOIN devices d ON d.id = l.device_id WHERE l.request = ? AND l.device_id = ? AND l.kind = 'app'`

// Poll reads the state of a request for the device that asked. Another device's request is "unknown", as is a
// withdrawn one, and an approved one once the device has signed out or switched account.
func (s *Service) Poll(ctx context.Context, deviceID, request string) (PollResult, error) {
	var approved, withdrawn bool
	var expires, loginUser, devUser int64
	err := s.DB.R.QueryRowContext(ctx, pollSQL, request, deviceID).Scan(&approved, &withdrawn, &expires, &loginUser, &devUser)
	if errors.Is(err, sql.ErrNoRows) {
		return PollResult{Status: "unknown"}, nil
	}
	if err != nil {
		return PollResult{}, fmt.Errorf("poll: %w", err)
	}
	switch {
	case withdrawn:
		return PollResult{Status: "unknown"}, nil
	case approved:
		if loginUser == 0 || loginUser != devUser {
			return PollResult{Status: "unknown"}, nil
		}
		acc, err := s.Accounts.AccountByID(ctx, loginUser)
		if err != nil {
			return PollResult{}, fmt.Errorf("poll: %w", err)
		}
		return PollResult{Status: "approved", Account: acc}, nil
	case expires <= s.Clock.Now().Unix():
		return PollResult{Status: "expired"}, nil
	default:
		return PollResult{Status: "pending"}, nil
	}
}

// SignOut unbinds a device and withdraws its waiting links. Idempotent.
func (s *Service) SignOut(ctx context.Context, deviceID string) error {
	now := s.Clock.Now()
	return s.DB.Tx(ctx, func(tx *sql.Tx) error { return accounts.SignOutTx(tx, deviceID, now) })
}

// ForgetEmailTx deletes every login row for an address, whatever its state (account deletion uses it, so the
// address is not kept in logins that never completed; S-33).
func ForgetEmailTx(tx *sql.Tx, email string) error {
	_, err := tx.Exec("DELETE FROM logins WHERE email = ?", email)
	return err
}
