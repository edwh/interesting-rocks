package review

import (
	"context"
	"crypto/hmac"
	"database/sql"
	"encoding/hex"
	"errors"
	"time"

	"interestingrocks/internal/accounts"
	"interestingrocks/internal/auth"
	"interestingrocks/internal/store"
	"interestingrocks/internal/tokens"
)

// Sizes of the review sign-in (design 5.1 and 13).
const (
	linkBytes    = 32
	requestBytes = 18
	cookieBytes  = 32
)

// ErrNoSession is a missing, unknown, expired or idle session.
var ErrNoSession = errors.New("review: no session")

// StartWebSignIn begins a review sign-in for an address (kind=web login, no device). It returns the link to mail
// and true only when the address may review; otherwise it records nothing and returns false, and the caller
// answers the same either way. mayReview is read at this moment. The caller must check the mail ceiling first.
func StartWebSignIn(ctx context.Context, db *store.DB, now time.Time, typed string, mayReview func(email string) bool) (email, link string, ok bool, err error) {
	email, valid := auth.NormaliseEmail(typed)
	if !valid || !mayReview(email) {
		return "", "", false, nil
	}
	link = tokens.New(linkBytes)
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `INSERT INTO logins(request, link_hash, kind, device_id, email, created_at, expires_at) VALUES (?, ?, 'web', NULL, ?, ?, ?)`,
			tokens.New(requestBytes), tokens.Hash(link, linkBytes), email, now.Unix(), now.Add(LinkTTL).Unix()); err != nil {
			return err
		}
		return auth.LogMailTx(tx, "review", now)
	})
	if err != nil {
		return "", "", false, err
	}
	return email, link, true, nil
}

// IssueLinkTx makes a review link of kind web for an address that may review, with a life of its own, in the
// caller's transaction, and returns it. Only its hash is stored. It writes no mail_log row: a caller that mails it
// counts that mail under its own kind (the review notice does), and a caller that prints it sends no mail.
func IssueLinkTx(ctx context.Context, tx *sql.Tx, now time.Time, email string, life time.Duration) (string, error) {
	email, valid := auth.NormaliseEmail(email)
	if !valid {
		return "", auth.ErrLinkInvalid
	}
	link := tokens.New(linkBytes)
	_, err := tx.ExecContext(ctx, `INSERT INTO logins(request, link_hash, kind, device_id, email, created_at, expires_at) VALUES (?, ?, 'web', NULL, ?, ?, ?)`,
		tokens.New(requestBytes), tokens.Hash(link, linkBytes), email, now.Unix(), now.Add(life).Unix())
	if err != nil {
		return "", err
	}
	return link, nil
}

// ApproveWebLink uses a review link: the address must still be on the allow-list; the user is found or made; a browser
// session is created. It returns the cookie value. Every refusal is auth.ErrLinkInvalid; a failure part way rolls
// everything back. The link works again until it expires, each time with a session of its own: opening it is all it
// takes to sign in (decision I-73), so a mail program that opens links to check them must not use it up.
func ApproveWebLink(ctx context.Context, db *store.DB, secret []byte, now time.Time, link string, mayReview func(email string) bool) (string, error) {
	hash, ok := tokens.HashOf(link, linkBytes)
	if !ok {
		return "", auth.ErrLinkInvalid
	}
	cookie := tokens.New(cookieBytes)
	err := db.Tx(ctx, func(tx *sql.Tx) error {
		var email string
		err := tx.QueryRowContext(ctx, `SELECT email FROM logins WHERE link_hash = ? AND kind = 'web' AND withdrawn_at IS NULL AND expires_at > ?`,
			hash, now.Unix()).Scan(&email)
		if errors.Is(err, sql.ErrNoRows) {
			return auth.ErrLinkInvalid
		}
		if err != nil {
			return err
		}
		if !mayReview(email) {
			return auth.ErrLinkInvalid
		}
		var blocked int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM blocked_emails WHERE email_hmac = ?`, tokens.MAC(secret, "blocked", email)).Scan(&blocked); err != nil {
			return err
		}
		if blocked > 0 {
			return auth.ErrLinkInvalid
		}
		var uid int64
		err = tx.QueryRowContext(ctx, `SELECT id FROM users WHERE email = ?`, email).Scan(&uid)
		if errors.Is(err, sql.ErrNoRows) {
			r, e := tx.ExecContext(ctx, `INSERT INTO users(email, created_at, sync_id) VALUES (?, ?, ?)`, email, now.Unix(), tokens.New(accounts.SyncIDBytes))
			if e != nil {
				return e
			}
			uid, _ = r.LastInsertId()
		} else if err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `UPDATE logins SET approved_at = COALESCE(approved_at, ?), user_id = ? WHERE link_hash = ? AND withdrawn_at IS NULL AND expires_at > ?`,
			now.Unix(), uid, hash, now.Unix())
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return auth.ErrLinkInvalid
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO web_sessions(id_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)`,
			tokens.Hash(cookie, cookieBytes), uid, now.Unix(), now.Add(SessionLife).Unix(), now.Unix())
		return err
	})
	if err != nil {
		return "", err
	}
	return cookie, nil
}

// Session is a live browser session.
type Session struct {
	UserID int64
	Cookie string
}

// FindSession reads the session of a cookie, refusing one past its 12 hours or idle for 2. It writes nothing.
func FindSession(ctx context.Context, db *store.DB, now time.Time, cookie string) (Session, error) {
	hash, ok := tokens.HashOf(cookie, cookieBytes)
	if !ok {
		return Session{}, ErrNoSession
	}
	var uid int64
	err := db.R.QueryRowContext(ctx, `SELECT user_id FROM web_sessions WHERE id_hash = ? AND expires_at > ? AND last_seen_at > ?`,
		hash, now.Unix(), now.Add(-SessionIdle).Unix()).Scan(&uid)
	if errors.Is(err, sql.ErrNoRows) {
		return Session{}, ErrNoSession
	}
	if err != nil {
		return Session{}, err
	}
	return Session{UserID: uid, Cookie: cookie}, nil
}

// Touch records activity on a session (called on every review POST, so the idle limit counts from the last action).
func Touch(ctx context.Context, db *store.DB, now time.Time, cookie string) error {
	hash, _ := tokens.HashOf(cookie, cookieBytes)
	return db.Tx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `UPDATE web_sessions SET last_seen_at = ? WHERE id_hash = ?`, now.Unix(), hash)
		return err
	})
}

// EndSession deletes a session (sign-out).
func EndSession(ctx context.Context, db *store.DB, cookie string) error {
	hash, ok := tokens.HashOf(cookie, cookieBytes)
	if !ok {
		return nil
	}
	return db.Tx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `DELETE FROM web_sessions WHERE id_hash = ?`, hash)
		return err
	})
}

// CSRF is the form token of a session: an HMAC of the cookie value, hex.
func CSRF(secret []byte, cookie string) string {
	return hex.EncodeToString(tokens.MAC(secret, "csrf", cookie))
}

// CheckCSRF compares a form token with the session's in constant time.
func CheckCSRF(secret []byte, cookie, token string) bool {
	return hmac.Equal([]byte(CSRF(secret, cookie)), []byte(token))
}
