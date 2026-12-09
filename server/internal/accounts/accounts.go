// Package accounts holds devices and users: registering a device, finding it by its token, finding or making a
// user, listing and signing out devices. It has no HTTP in it (D-SRV-05). The sign-in state machine is in
// package auth, which builds on this one.
package accounts

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"interestingrocks/internal/clock"
	"interestingrocks/internal/store"
	"interestingrocks/internal/tokens"
)

// Errors callers match with errors.Is.
var (
	// ErrUnknownToken is returned for a bearer that is not a device's token (wrong, extended, truncated or empty).
	ErrUnknownToken = errors.New("accounts: unknown device token")
	// ErrNotFound is returned when an id names nothing the caller may touch (including another account's device).
	ErrNotFound = errors.New("accounts: not found")
)

// Token and id sizes, in random bytes.
const (
	TokenBytes    = 32 // a device token: 43 characters
	DeviceIDBytes = 12 // 16 characters
	SyncIDBytes   = 6  // 8 characters
)

func init() {
	store.RegisterQuery("accounts.device_by_token", deviceSelect+" WHERE token_hash = ?")
	store.RegisterQuery("accounts.device_by_id", deviceSelect+" WHERE id = ?")
	store.RegisterQuery("accounts.account_by_id", accountSelect+" WHERE id = ?")
	store.RegisterQuery("accounts.devices_of", "SELECT id, label, platform, created_at, last_seen_day FROM devices WHERE user_id = ? ORDER BY created_at, id")
}

// Device is one registered installation.
type Device struct {
	ID          string
	UserID      int64 // 0 when not signed in
	Platform    string
	Label       string
	AppVersion  string
	CreatedAt   time.Time
	LastSeenDay int64 // days since 1970-01-01
	SignedInAt  time.Time
}

// SignedIn is true when the device is bound to an account.
func (d Device) SignedIn() bool { return d.UserID != 0 }

// Account is a user as the API shows it.
type Account struct {
	UserID    int64
	Email     string
	CreatedAt time.Time
	SyncID    string
	Sandbox   bool
	Muted     bool
}

// DeviceInfo is one row of "my devices".
type DeviceInfo struct {
	ID          string
	Label       string
	Platform    string
	CreatedDay  string
	LastSeenDay string
}

// Store reads and writes devices and users.
type Store struct {
	DB    *store.DB
	Clock clock.Clock
}

const deviceSelect = "SELECT id, COALESCE(user_id, 0), platform, label, app_version, created_at, last_seen_day, COALESCE(signed_in_at, 0) FROM devices"
const accountSelect = "SELECT id, email, created_at, sync_id, sandbox, COALESCE(muted_at, 0) FROM users"

// Day formats an instant as the calendar day YYYY-MM-DD in UTC.
func Day(t time.Time) string { return t.UTC().Format("2006-01-02") }

// EpochDay is the number of whole days since 1970-01-01 (UTC).
func EpochDay(t time.Time) int64 { return t.Unix() / 86400 }

// DayFromEpoch turns an EpochDay back into YYYY-MM-DD.
func DayFromEpoch(d int64) string { return time.Unix(d*86400, 0).UTC().Format("2006-01-02") }

// Register makes a device and returns its id and its token. The token is shown to the caller once; only its
// SHA-256 is stored.
func (s *Store) Register(ctx context.Context, platform, appVersion, label string) (id, token string, err error) {
	token = tokens.New(TokenBytes)
	hash := tokens.Hash(token, TokenBytes)
	id = tokens.New(DeviceIDBytes)
	now := s.Clock.Now()
	err = s.DB.Tx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx,
			"INSERT INTO devices(id, token_hash, platform, label, app_version, created_at, last_seen_day) VALUES (?, ?, ?, ?, ?, ?, ?)",
			id, hash, platform, label, appVersion, now.Unix(), EpochDay(now))
		return err
	})
	if err != nil {
		return "", "", fmt.Errorf("register device: %w", err)
	}
	return id, token, nil
}

func scanDevice(row interface{ Scan(...any) error }) (Device, error) {
	var d Device
	var created, signedIn int64
	if err := row.Scan(&d.ID, &d.UserID, &d.Platform, &d.Label, &d.AppVersion, &created, &d.LastSeenDay, &signedIn); err != nil {
		return Device{}, err
	}
	d.CreatedAt = time.Unix(created, 0).UTC()
	if signedIn != 0 {
		d.SignedInAt = time.Unix(signedIn, 0).UTC()
	}
	return d, nil
}

// DeviceByToken finds the device whose token this is. A token that is not exactly the 43-character base64url
// spelling of 32 bytes is ErrUnknownToken without a query. The row is read fresh on every call (no cache), so a
// sign-in or sign-out that has just happened is seen. last_seen_day is written at most once a day.
func (s *Store) DeviceByToken(ctx context.Context, token string) (Device, error) {
	hash, ok := tokens.HashOf(token, TokenBytes)
	if !ok {
		return Device{}, ErrUnknownToken
	}
	d, err := scanDevice(s.DB.R.QueryRowContext(ctx, deviceSelect+" WHERE token_hash = ?", hash))
	if errors.Is(err, sql.ErrNoRows) {
		return Device{}, ErrUnknownToken
	}
	if err != nil {
		return Device{}, fmt.Errorf("find device: %w", err)
	}
	today := EpochDay(s.Clock.Now())
	if d.LastSeenDay < today {
		err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
			_, err := tx.ExecContext(ctx, "UPDATE devices SET last_seen_day = ? WHERE id = ? AND last_seen_day < ?", today, d.ID, today)
			return err
		})
		if err != nil {
			return Device{}, fmt.Errorf("touch device: %w", err)
		}
		d.LastSeenDay = today
	}
	return d, nil
}

// DeviceByID finds a device by its id.
func (s *Store) DeviceByID(ctx context.Context, id string) (Device, error) {
	d, err := scanDevice(s.DB.R.QueryRowContext(ctx, deviceSelect+" WHERE id = ?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return Device{}, ErrNotFound
	}
	return d, err
}

// AccountByID reads a user.
func (s *Store) AccountByID(ctx context.Context, userID int64) (Account, error) {
	var a Account
	var created, muted int64
	var sandbox int
	err := s.DB.R.QueryRowContext(ctx, accountSelect+" WHERE id = ?", userID).
		Scan(&a.UserID, &a.Email, &created, &a.SyncID, &sandbox, &muted)
	if errors.Is(err, sql.ErrNoRows) {
		return Account{}, ErrNotFound
	}
	if err != nil {
		return Account{}, fmt.Errorf("read account: %w", err)
	}
	a.CreatedAt = time.Unix(created, 0).UTC()
	a.Sandbox = sandbox == 1
	a.Muted = muted != 0
	return a, nil
}

// DevicesOf lists the devices signed in to an account, oldest first. A query that fails is an error, never an
// empty list (S-40).
func (s *Store) DevicesOf(ctx context.Context, userID int64) ([]DeviceInfo, error) {
	rows, err := s.DB.R.QueryContext(ctx, "SELECT id, label, platform, created_at, last_seen_day FROM devices WHERE user_id = ? ORDER BY created_at, id", userID)
	if err != nil {
		return nil, fmt.Errorf("list devices: %w", err)
	}
	defer rows.Close()
	out := []DeviceInfo{}
	for rows.Next() {
		var d DeviceInfo
		var created, seen int64
		if err := rows.Scan(&d.ID, &d.Label, &d.Platform, &created, &seen); err != nil {
			return nil, fmt.Errorf("list devices: %w", err)
		}
		d.CreatedDay = Day(time.Unix(created, 0))
		d.LastSeenDay = DayFromEpoch(seen)
		out = append(out, d)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list devices: %w", err)
	}
	return out, nil
}

// SignOutTx unbinds a device from its account and withdraws the device's links that are still waiting. It is
// the one place that does this (E07, E09, and the account switch share it). Idempotent.
func SignOutTx(tx *sql.Tx, deviceID string, now time.Time) error {
	if _, err := tx.Exec("UPDATE devices SET user_id = NULL, signed_in_at = NULL WHERE id = ?", deviceID); err != nil {
		return err
	}
	return WithdrawPendingTx(tx, deviceID, now)
}

// WithdrawPendingTx marks every waiting (unapproved, unwithdrawn) sign-in link of the device as withdrawn.
func WithdrawPendingTx(tx *sql.Tx, deviceID string, now time.Time) error {
	_, err := tx.Exec("UPDATE logins SET withdrawn_at = ? WHERE device_id = ? AND approved_at IS NULL AND withdrawn_at IS NULL", now.Unix(), deviceID)
	return err
}

// SignOutDevice signs one of an account's devices out (E09). Only a device bound to this account is signed out.
// Every other id is ErrNotFound with the same answer (SA-07): an unknown id, another account's device, and a
// device that belongs to no account, whose waiting links must not be withdrawn by a stranger. A device this
// account signed in before and that is now signed out (no account) is a success that changes nothing, so the
// call stays idempotent (api.md 6.2); "signed in before" is an approved link of this account for the device.
func (s *Store) SignOutDevice(ctx context.Context, userID int64, deviceID string) error {
	now := s.Clock.Now()
	return s.DB.Tx(ctx, func(tx *sql.Tx) error {
		var owner sql.NullInt64
		err := tx.QueryRowContext(ctx, "SELECT user_id FROM devices WHERE id = ?", deviceID).Scan(&owner)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if owner.Valid && owner.Int64 == userID {
			return SignOutTx(tx, deviceID, now)
		}
		if owner.Valid {
			return ErrNotFound
		}
		var was int
		err = tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM logins WHERE device_id = ? AND user_id = ? AND approved_at IS NOT NULL)", deviceID, userID).Scan(&was)
		if err != nil {
			return err
		}
		if was == 0 {
			return ErrNotFound
		}
		return nil
	})
}
