package auth

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"interestingrocks/internal/accounts"
)

// PruneResult counts what one run removed, by table.
type PruneResult map[string]int64

// Prune removes what sign-in leaves behind, each step in its own transaction so one failure does not stop the
// rest (design 3.4): logins 24 hours after they expire (a poll just after expiry still says "expired"), spent or
// stale deletion requests, expired browser sessions, abandoned anonymous devices after 180 days, mail log rows
// older than 2 days, blocked addresses after a year. It returns the counts and the first error, if any.
func (s *Service) Prune(ctx context.Context) (PruneResult, error) {
	now := s.Clock.Now()
	steps := []struct {
		table, query string
		args         []any
	}{
		{"logins", "DELETE FROM logins WHERE expires_at < ?", []any{now.Add(-24 * time.Hour).Unix()}},
		{"deletions", "DELETE FROM deletions WHERE expires_at < ? OR used_at IS NOT NULL", []any{now.Add(-24 * time.Hour).Unix()}},
		{"web_sessions", "DELETE FROM web_sessions WHERE expires_at < ? OR last_seen_at < ?", []any{now.Unix(), now.Add(-2 * time.Hour).Unix()}},
		{"devices", "DELETE FROM devices WHERE user_id IS NULL AND last_seen_day < ?", []any{accounts.EpochDay(now) - 180}},
		{"mail_log", "DELETE FROM mail_log WHERE at < ?", []any{now.Add(-48 * time.Hour).Unix()}},
		{"blocked_emails", "DELETE FROM blocked_emails WHERE created_at < ?", []any{now.Add(-365 * 24 * time.Hour).Unix()}},
	}
	res := PruneResult{}
	var first error
	for _, st := range steps {
		var n int64
		err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
			r, err := tx.ExecContext(ctx, st.query, st.args...)
			if err != nil {
				return err
			}
			n, _ = r.RowsAffected()
			return nil
		})
		if err != nil && first == nil {
			first = fmt.Errorf("prune %s: %w", st.table, err)
		}
		res[st.table] = n
	}
	return res, first
}
