package auth

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/binary"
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
	MaxPending   = 5 // waiting links per device
	CodeDigits   = 4 // the code the phone that asked shows while it waits (I-78)
	MaxCodeTries = 5 // wrong codes a link survives, less one: the fifth ends it
)

// Errors the API maps to its codes.
var (
	ErrBadEmail    = errors.New("auth: the address is not acceptable")
	ErrLinkInvalid = errors.New("auth: the link is unknown, expired, withdrawn or used")
	ErrMailFailed  = errors.New("auth: the mail could not be handed over")
	// ErrOtherDevice: the link is good, but it was not opened on the device that asked and no code came with it.
	// Nothing has been changed or used up.
	ErrOtherDevice = errors.New("auth: the link was asked for on another device")
	// ErrWrongCode: as ErrOtherDevice, with a code that is not the one the asking device shows. It can be tried again.
	ErrWrongCode = errors.New("auth: that is not the code of this link")
)

// RateLimitError is returned when a limit refuses a request. RetryAfterS is for Retry-After.
type RateLimitError struct {
	RetryAfterS int
	Everyone    bool // it is a limit on everyone together, which the owner should hear of
}

func (e *RateLimitError) Error() string {
	return fmt.Sprintf("auth: rate limited, retry after %d s", e.RetryAfterS)
}

func init() {
	store.RegisterQuery("auth.poll", pollSQL)
	store.RegisterQuery("auth.count_logins_by_email", countByAddressSQL)
	store.RegisterQuery("auth.count_logins_by_asker", countByAskerSQL)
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

	addr, ip, ipHour, device, quick, pair *ratelimit.Buckets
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
		addr:   ratelimit.New(ratelimit.Config{Name: "signin_addr", Capacity: perAddress, RefillPerSecond: perAddress / 3600.0}, clk),
		quick:  ratelimit.New(ratelimit.Config{Name: "signin_quick", Capacity: 2, RefillPerSecond: 1.0 / 30}, clk),
		pair:   ratelimit.New(ratelimit.Config{Name: "signin_pair", Capacity: perAsker, RefillPerSecond: perAsker / 3600.0}, clk),
		ip:     ratelimit.New(ratelimit.Config{Name: "signin_ip", Capacity: 10, RefillPerSecond: 1.0 / 180}, clk),
		ipHour: ratelimit.New(ratelimit.Config{Name: "signin_ip_hour", Capacity: 20, RefillPerSecond: 20.0 / 3600}, clk),
		device: ratelimit.New(ratelimit.Config{Name: "signin_device", Capacity: 10, RefillPerSecond: 10.0 / 3600}, clk),
	}
}

// StartInput is what Start needs: who asked (device and client address key) and for which address.
type StartInput struct {
	DeviceID    string
	DeviceSince time.Time // when it was registered
	ClientKey   string    // the limiter key of the client address (IPv6 as its /64)
	Email       string    // as typed
}

// StartResult is the same for every valid address, known or not (D-API-15).
type StartResult struct {
	Request string
	// Code is for the asking device's screen alone. It is never in the mail: whoever opens the link anywhere else
	// has to read it off that screen, so a stranger's request cannot be completed by the owner of the address.
	Code      string
	ExpiresAt time.Time
	PollAfter int      // milliseconds
	PhotoKeys []string // as ApproveResult: only for the store-reviewer account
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
		if err := capPending(ctx, tx, in.DeviceID, now); err != nil {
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
	res := StartResult{Request: request, Code: s.codeFor(in.DeviceID, email), ExpiresAt: expires, PollAfter: PollAfterMs}

	if sandbox {
		done, err := s.Approve(ctx, link, in.DeviceID, "")
		if err != nil {
			return StartResult{}, fmt.Errorf("start sign-in: %w", err)
		}
		res.PhotoKeys = done.PhotoKeys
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

// capPending withdraws the oldest waiting links of a device beyond MaxPending. Only its own: a stranger's requests for an
// address must not cancel the link its owner has just been sent (I-81).
func capPending(ctx context.Context, tx *sql.Tx, deviceID string, now time.Time) error {
	rows, err := tx.QueryContext(ctx,
		"SELECT request FROM logins WHERE device_id = ? AND kind = 'app' AND approved_at IS NULL AND withdrawn_at IS NULL AND expires_at > ? ORDER BY created_at, rowid",
		deviceID, now.Unix())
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

// The limits of one address (I-81). They are counted by who asks as well, so that a stranger who types somebody's address
// uses up their own allowance and not that person's.
const (
	perAsker   = 6                // an hour, for one address, by one device; and by one network
	perAddress = 20               // an hour, for one mailbox, by everyone
	settledAge = 24 * time.Hour   // a device this old may use the part of sign-in's mail kept back from new ones
	keptBack   = 4                // that part is one in so many
	addressBar = 30 * time.Minute // what a refusal for perAddress says, whoever caused it and whenever
)

// Network is what a limit by "who asks" goes by: the address, or for IPv6 the /56 that one line has.
func Network(clientKey string) string {
	if n := ratelimit.Networks(clientKey); len(n) > 0 {
		return n[0]
	}
	return clientKey
}

// mailbox is an address without the +tag most providers deliver to the same mailbox. It is only ever counted by.
func mailbox(email string) string {
	at := strings.LastIndexByte(email, '@')
	if plus := strings.IndexByte(email, '+'); plus > 0 && plus < at {
		return email[:plus] + email[at:]
	}
	return email
}

// checkLimits applies every sign-in limit, counted from the database where it must survive a restart. The asker's own
// limits come first: a request they refuse must not touch a count that other people share.
func (s *Service) checkLimits(ctx context.Context, in StartInput, email string) error {
	if s.Settings.Unlimited {
		return nil
	}
	now := s.Clock.Now()
	hourAgo := now.Add(-time.Hour).Unix()

	var n int
	var oldest int64
	if err := s.DB.R.QueryRowContext(ctx, countByAskerSQL, email, in.DeviceID, hourAgo).Scan(&n, &oldest); err != nil {
		return fmt.Errorf("count sign-ins: %w", err)
	}
	if n >= perAsker {
		return &RateLimitError{RetryAfterS: untilFree(oldest, now)}
	}
	pair := Network(in.ClientKey) + " " + mailbox(email)
	for _, b := range []struct {
		l   *ratelimit.Buckets
		key string
	}{{s.device, in.DeviceID}, {s.ip, in.ClientKey}, {s.ipHour, in.ClientKey}, {s.quick, pair}, {s.pair, pair}} {
		if ok, wait := b.l.Allow(b.key); !ok {
			return &RateLimitError{RetryAfterS: wait}
		}
	}

	// Everyone together, for this mailbox: enough that a stranger with a few networks cannot shut its owner out, and few
	// enough that the mailbox is not flooded. The answer says nothing of when others asked.
	if err := s.DB.R.QueryRowContext(ctx, countByAddressSQL, email, hourAgo).Scan(&n); err != nil {
		return fmt.Errorf("count sign-ins: %w", err)
	}
	if ok, _ := s.addr.Allow(mailbox(email)); !ok || n >= perAddress {
		return &RateLimitError{RetryAfterS: int(addressBar / time.Second)}
	}

	// The overall mail ceiling (from mail_log), and sign-in's share of it (I-19). The last part of the share is for devices
	// that have been here a day, so that a flood from new ones leaves people who use the app able to sign in.
	if err := s.CheckMailCeiling(ctx); err != nil {
		return err
	}
	share := s.Settings.MailPerHour * s.Settings.MailSignInShare / 100
	if now.Sub(in.DeviceSince) < settledAge {
		share -= share / keptBack
	}
	if err := s.DB.R.QueryRowContext(ctx, countSignInMailSQL, mail.KindSignIn, hourAgo).Scan(&n, &oldest); err != nil {
		return fmt.Errorf("count sign-in mail: %w", err)
	}
	if n >= share {
		return &RateLimitError{RetryAfterS: untilFree(oldest, now), Everyone: true}
	}
	return nil
}

const (
	countByAskerSQL   = "SELECT count(*), COALESCE(min(created_at), 0) FROM logins WHERE email = ? AND device_id = ? AND kind = 'app' AND created_at > ?"
	countByAddressSQL = "SELECT count(*) FROM logins WHERE email = ? AND kind = 'app' AND created_at > ?"
)

// CheckMail refuses (RateLimitError) when one more message of a kind would take more than that kind's part of what
// sign-in leaves of the hourly ceiling: 60 per cent for deletion mail and 25 for review sign-in, the rest being the review
// notices'. Without parts of their own, one kind could use up the mail of all the others (I-81).
func (s *Service) CheckMail(ctx context.Context, kind string) error {
	if err := s.CheckMailCeiling(ctx); err != nil || s.Settings.Unlimited {
		return err
	}
	rest := s.Settings.MailPerHour - s.Settings.MailPerHour*s.Settings.MailSignInShare/100
	if rest < 4 {
		return nil // no room was set apart: the ceiling is the only limit
	}
	part := rest * 60 / 100
	if kind == mail.KindReview {
		part = rest * 25 / 100
	}
	now := s.Clock.Now()
	var n int
	var oldest int64
	if err := s.DB.R.QueryRowContext(ctx, countSignInMailSQL, kind, now.Add(-time.Hour).Unix()).Scan(&n, &oldest); err != nil {
		return fmt.Errorf("count mail: %w", err)
	}
	if n >= part {
		return &RateLimitError{RetryAfterS: untilFree(oldest, now), Everyone: true}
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
type ApproveResult struct {
	SignedIn bool
	// PhotoKeys are the photos of the store-reviewer account that this sign-in emptied: the caller deletes their files.
	PhotoKeys []string
}

// codeFor is the code a device shows while it waits for a link to an address. It is the same for every request of that
// device for that address: a person who asks twice may open either mail, and the first often arrives second (S-10).
// Knowing it is worth nothing without the emailed link.
func (s *Service) codeFor(deviceID, email string) string {
	mac := tokens.MAC(s.Settings.Secret, "signin-code", deviceID, email)
	return fmt.Sprintf("%0*d", CodeDigits, binary.BigEndian.Uint64(mac)%10000)
}

// cleanCode drops the spaces a person may type inside a code.
func cleanCode(s string) string { return strings.Join(strings.Fields(s), "") }

// Approve completes a sign-in from the emailed link. callerDeviceID is the device whose bearer came with the request,
// or "" for none. Opened on the device that asked, the link is enough. Opened anywhere else it needs the code that
// device shows (I-78): anyone can ask for a link to anyone's address, so without it a tap by the owner of the address
// would sign a stranger's phone in. That holds for every request, whatever the app's version.
//
// In one transaction it marks the link approved (exactly one row, so a link works once, even under a race), finds or
// makes the user, signs in the device that asked, and withdraws that device's other waiting links. Any failure rolls it
// all back and the same link can be tried again. The result's SignedIn is true only when the caller is the asking device.
func (s *Service) Approve(ctx context.Context, link, callerDeviceID, code string) (ApproveResult, error) {
	hash, ok := tokens.HashOf(link, LinkBytes)
	if !ok {
		return ApproveResult{}, ErrLinkInvalid
	}
	now := s.Clock.Now()
	var res ApproveResult
	var refused error // set when the transaction must commit (a wrong code is counted) and the answer is still no
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		no, err := s.checkOpener(ctx, tx, hash, callerDeviceID, cleanCode(code), now)
		if err != nil {
			return err
		}
		if no != nil {
			refused = no
			return nil
		}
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
		if blocked, err := s.isBlocked(ctx, tx, email); err != nil {
			return err
		} else if blocked {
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
			if res.PhotoKeys, err = wipeAccountTx(ctx, tx, userID); err != nil {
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
	if refused != nil {
		return ApproveResult{}, refused
	}
	return res, nil
}

// checkOpener says whether whoever opened a link may complete it: nil for the device that asked, and for anyone who
// typed its code. A wrong code is counted on the row, and the last one allowed withdraws the link. A link that is not
// waiting, or whose address is blocked, passes: the caller refuses those with the one answer every bad link gets.
func (s *Service) checkOpener(ctx context.Context, tx *sql.Tx, linkHash []byte, callerDeviceID, code string, now time.Time) (refused, err error) {
	var request, email string
	var deviceID sql.NullString
	var tries int
	err = tx.QueryRowContext(ctx,
		"SELECT request, device_id, email, code_tries FROM logins WHERE link_hash = ? AND kind = 'app' AND approved_at IS NULL AND withdrawn_at IS NULL AND expires_at > ?",
		linkHash, now.Unix()).Scan(&request, &deviceID, &email, &tries)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if callerDeviceID != "" && deviceID.Valid && callerDeviceID == deviceID.String {
		return nil, nil
	}
	blocked, err := s.isBlocked(ctx, tx, email)
	if err != nil || blocked {
		return nil, err
	}
	if code == "" || !deviceID.Valid {
		return ErrOtherDevice, nil
	}
	if subtle.ConstantTimeCompare([]byte(s.codeFor(deviceID.String, email)), []byte(code)) == 1 {
		return nil, nil
	}
	if tries+1 >= MaxCodeTries {
		_, err = tx.ExecContext(ctx, "UPDATE logins SET code_tries = code_tries + 1, withdrawn_at = ? WHERE request = ?", now.Unix(), request)
		return ErrLinkInvalid, err
	}
	_, err = tx.ExecContext(ctx, "UPDATE logins SET code_tries = code_tries + 1 WHERE request = ?", request)
	return ErrWrongCode, err
}

func (s *Service) isBlocked(ctx context.Context, tx *sql.Tx, email string) (bool, error) {
	var n int
	err := tx.QueryRowContext(ctx, "SELECT count(*) FROM blocked_emails WHERE email_hmac = ?", tokens.MAC(s.Settings.Secret, "blocked", email)).Scan(&n)
	return n > 0, err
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
func wipeAccountTx(ctx context.Context, tx *sql.Tx, userID int64) (photoKeys []string, err error) {
	rows, err := tx.QueryContext(ctx, "SELECT key FROM photos WHERE user_id = ? AND state IN ('pending', 'accepted')", userID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			rows.Close()
			return nil, err
		}
		photoKeys = append(photoKeys, k)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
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
			return nil, err
		}
	}
	return photoKeys, nil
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
