package api_test

import (
	"testing"
	"time"

	"interestingrocks/internal/testutil"
)

func TestRetentionStep(t *testing.T) {
	t.Run("SV-PRUNE-20 the server's daily clean-up applies the whole retention table of design 3.4, sign-in's rows and the rest, by the fake clock [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, "alice@example.org")
		now := h.Clock.Now()
		h.MustExec(`INSERT INTO suggestions(id, user_id, name, covers, format, licence, body_hash, status, created_at, updated_at)
			SELECT 'declined-one', id, 'n', 'c', 'csv', 'ogl', x'00', 'declined', ?, ? FROM users`, now.Unix(), now.Unix())
		h.MustExec(`INSERT INTO place_status(place_id, seq, removed, body, changed_at) VALUES ('gone-place', 1, 1, '{}', ?)`, now.Unix())
		h.MustExec(`INSERT INTO deletions(id, user_id, link_hash, code_hash, created_at, expires_at) SELECT 'del-1', id, x'01', x'02', ?, ? FROM users`, now.Unix(), now.Unix()+1800)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if h.SQLInt("SELECT count(*) FROM suggestions")+h.SQLInt("SELECT count(*) FROM place_status")+h.SQLInt("SELECT count(*) FROM deletions") != 3 {
			t.Fatal("a fresh row was pruned")
		}
		h.Clock.Advance(181 * 24 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if h.SQLInt("SELECT count(*) FROM suggestions") != 0 || h.SQLInt("SELECT count(*) FROM deletions") != 0 || h.SQLInt("SELECT count(*) FROM logins") != 0 {
			t.Fatal("declined suggestion, deletion request or login kept")
		}
		if h.SQLInt("SELECT count(*) FROM place_status") != 1 {
			t.Fatal("a removal marker went before 400 days")
		}
		h.Clock.Advance(220 * 24 * time.Hour)
		h.Server.Prune(t.Context())
		if h.SQLInt("SELECT count(*) FROM place_status") != 0 {
			t.Fatal("a removal marker kept past 400 days")
		}
		if h.SQLInt("SELECT count(*) FROM users") != 1 || h.SQLInt("SELECT count(*) FROM devices") != 1 {
			t.Fatal("an account or its signed-in device was pruned")
		}
	})
}
