package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"interestingrocks/internal/store"
)

// testEnv is a test-mode environment whose clock is the file clock, so the backup's date is the test's.
func testEnv(t *testing.T, at string, extra map[string]string) map[string]string {
	t.Helper()
	dir := t.TempDir()
	clockFile := filepath.Join(dir, "clock")
	if err := os.WriteFile(clockFile, []byte(at), 0o600); err != nil {
		t.Fatal(err)
	}
	m := map[string]string{"ROCKS_ENV": "test", "STATE_DIR": filepath.Join(dir, "state"), "LISTEN": "127.0.0.1:7499", "ROCKS_TEST_CLOCK_FILE": clockFile}
	for k, v := range extra {
		m[k] = v
	}
	return m
}

func gunzipTo(t *testing.T, src, dst string) {
	t.Helper()
	in, err := os.Open(src)
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	zr, err := gzip.NewReader(in)
	if err != nil {
		t.Fatal(err)
	}
	out, err := os.Create(dst)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.Copy(out, zr); err != nil {
		t.Fatal(err)
	}
	out.Close()
}

func TestBackupCommand(t *testing.T) {
	t.Run("SV-CMD-30 backup writes rocks-<yyyymmdd>.db.gz (mode 0600) under STATE_DIR/backups dated by the injected clock, prints its path, and the copy holds the data [REQ-14]", func(t *testing.T) {
		env := testEnv(t, "2026-12-09T02:30:00Z", nil)
		var out, errb bytes.Buffer
		if code := run(context.Background(), []string{"migrate"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("migrate: %d %s", code, errb.String())
		}
		w, err := store.OpenWriter(filepath.Join(env["STATE_DIR"], "rocks.db"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Exec(`INSERT INTO meta(key, value) VALUES ('backup-probe', 'kept')`); err != nil {
			t.Fatal(err)
		}
		w.Close()

		out.Reset()
		errb.Reset()
		if code := run(context.Background(), []string{"backup"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("backup: exit %d: %s", code, errb.String())
		}
		want := filepath.Join(env["STATE_DIR"], "backups", "rocks-20261209.db.gz")
		if strings.TrimSpace(out.String()) != want {
			t.Fatalf("printed %q, want %q", out.String(), want)
		}
		st, err := os.Stat(want)
		if err != nil {
			t.Fatal(err)
		}
		if st.Mode().Perm() != 0o600 {
			t.Fatalf("mode %v", st.Mode().Perm())
		}
		plain := filepath.Join(t.TempDir(), "restored.db")
		gunzipTo(t, want, plain)
		raw, err := store.OpenRaw(plain)
		if err != nil {
			t.Fatal(err)
		}
		defer raw.Close()
		var v string
		if err := raw.QueryRow(`SELECT value FROM meta WHERE key = 'backup-probe'`).Scan(&v); err != nil || v != "kept" {
			t.Fatalf("restored copy: %q %v", v, err)
		}
	})

	t.Run("SV-CMD-31 backup --to DIR writes there and keeps only the newest BACKUP_KEEP backups, leaving other files alone [REQ-14]", func(t *testing.T) {
		env := testEnv(t, "2026-12-09T02:30:00Z", map[string]string{"BACKUP_KEEP": "2"})
		var out, errb bytes.Buffer
		if code := run(context.Background(), []string{"migrate"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("migrate: %d %s", code, errb.String())
		}
		dir := t.TempDir()
		for _, n := range []string{"rocks-20261201.db.gz", "rocks-20261205.db.gz", "notes.txt"} {
			if err := os.WriteFile(filepath.Join(dir, n), []byte("x"), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		out.Reset()
		if code := run(context.Background(), []string{"backup", "--to", dir}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("backup: exit %d: %s", code, errb.String())
		}
		entries, _ := os.ReadDir(dir)
		var names []string
		for _, e := range entries {
			names = append(names, e.Name())
		}
		if strings.Join(names, ",") != "notes.txt,rocks-20261205.db.gz,rocks-20261209.db.gz" {
			t.Fatalf("left %v", names)
		}
	})

	t.Run("SV-CMD-32 backup refuses a missing database without creating one (exit 1), and an unknown flag exits 2 [REQ-14]", func(t *testing.T) {
		env := testEnv(t, "2026-12-09T02:30:00Z", nil)
		var out, errb bytes.Buffer
		if code := run(context.Background(), []string{"backup"}, envOf(env), &out, &errb); code != 1 {
			t.Fatalf("missing database: exit %d", code)
		}
		if !strings.Contains(errb.String(), "no database") {
			t.Fatalf("stderr %q", errb.String())
		}
		if _, err := os.Stat(filepath.Join(env["STATE_DIR"], "rocks.db")); err == nil {
			t.Fatal("backup created a database")
		}
		if code := run(context.Background(), []string{"backup", "--nope"}, envOf(env), &out, &errb); code != 2 {
			t.Fatalf("unknown flag: exit %d", code)
		}
	})
}
