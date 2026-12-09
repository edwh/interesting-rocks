package auth

import (
	"database/sql"
	"time"

	"interestingrocks/internal/tokens"
)

// BlockEmailTx records an address as blocked: it may still ask for a link and receive mail, but its link is
// refused (link_invalid). Deleting a muted account uses this so deletion cannot be a way back in. Only an HMAC of
// the address is stored.
func BlockEmailTx(tx *sql.Tx, secret []byte, email string, now time.Time) error {
	_, err := tx.Exec("INSERT OR IGNORE INTO blocked_emails(email_hmac, created_at) VALUES (?, ?)", tokens.MAC(secret, "blocked", email), now.Unix())
	return err
}
