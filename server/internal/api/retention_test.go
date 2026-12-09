package api_test

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"interestingrocks/internal/testutil"
)

func TestRetention_PreMigrateCopies(t *testing.T) {
	t.Run("SV-PRUNE-21 SD-5 the daily clean-up removes pre-migrate copies older than 30 days, which would keep deleted accounts for ever, and leaves other files alone [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		dir := filepath.Join(h.Cfg.StateDir, "backups")
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
		now := h.Clock.Now()
		files := map[string]time.Time{
			"pre-migrate-2.db": now.Add(-31 * 24 * time.Hour), "pre-migrate-3.db": now.Add(-29 * 24 * time.Hour),
			"rocks-20261101.db.gz": now.Add(-40 * 24 * time.Hour), "notes.txt": now.Add(-400 * 24 * time.Hour),
		}
		for name, at := range files {
			p := filepath.Join(dir, name)
			if err := os.WriteFile(p, []byte("x"), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := os.Chtimes(p, at, at); err != nil {
				t.Fatal(err)
			}
		}
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		for name := range files {
			_, err := os.Stat(filepath.Join(dir, name))
			if gone := os.IsNotExist(err); gone != (name == "pre-migrate-2.db") {
				t.Errorf("%s: removed %v", name, gone)
			}
		}
	})
}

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
