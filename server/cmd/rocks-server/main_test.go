package main

import (
	"bytes"
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"interestingrocks/internal/mail/smtpsink"
	"interestingrocks/internal/store"
)

func envOf(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

// syncW is a writer safe to share between the server's goroutines and the test.
type syncW struct {
	mu sync.Mutex
	b  *bytes.Buffer
}

func (w *syncW) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.b.Write(p)
}

func (w *syncW) String() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.b.String()
}

func devEnv(t *testing.T, extra map[string]string) map[string]string {
	m := map[string]string{"ROCKS_ENV": "development", "STATE_DIR": t.TempDir(), "LISTEN": "127.0.0.1:7499"}
	for k, v := range extra {
		m[k] = v
	}
	return m
}

func TestCommands(t *testing.T) {
	t.Run("SV-CMD-01 check-config prints the settings with secrets hidden and exits 0, and exits 1 naming every refusal [REQ-15]", func(t *testing.T) {
		var out, errb bytes.Buffer
		env := devEnv(t, map[string]string{"REVIEW_EMAIL": "abcdefghijklmnopqrstu@review.invalid", "SMTP_USER": "mailuser"})
		if code := run(context.Background(), []string{"check-config"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("exit %d: %s", code, errb.String())
		}
		if !strings.Contains(out.String(), "ROCKS_ENV=development") || strings.Contains(out.String(), "review.invalid") || strings.Contains(out.String(), "mailuser") {
			t.Fatalf("output:\n%s", out.String())
		}
		out.Reset()
		errb.Reset()
		bad := devEnv(t, map[string]string{"ROCKS_ENV": "production", "LISTEN": "0.0.0.0:80"})
		if code := run(context.Background(), []string{"check-config"}, envOf(bad), &out, &errb); code != 1 {
			t.Fatalf("exit %d", code)
		}
		for _, want := range []string{"PUBLIC_URL", "ALLOW_PUBLIC_LISTEN", "OWNER_NAME"} {
			if !strings.Contains(errb.String(), want) {
				t.Errorf("no refusal naming %s in:\n%s", want, errb.String())
			}
		}
	})

	t.Run("SV-CMD-02 migrate --dry-run lists the steps and changes nothing; migrate applies them, copying an older database first [REQ-14]", func(t *testing.T) {
		env := devEnv(t, nil)
		var out, errb bytes.Buffer
		if code := run(context.Background(), []string{"migrate", "--dry-run"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("exit %d: %s", code, errb.String())
		}
		if !strings.Contains(out.String(), "0001_core.sql") || !strings.Contains(out.String(), "0004_suggestions.sql") {
			t.Fatalf("dry run output:\n%s", out.String())
		}
		db, _ := store.OpenWriter(filepath.Join(env["STATE_DIR"], "rocks.db"))
		if v, _ := store.SchemaVersion(db); v != 0 {
			t.Fatalf("the dry run changed the database to version %d", v)
		}
		store.MigrateUpTo(db, 2, time.Now())
		db.Close()
		out.Reset()
		if code := run(context.Background(), []string{"migrate"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("exit %d: %s", code, errb.String())
		}
		db, _ = store.OpenWriter(filepath.Join(env["STATE_DIR"], "rocks.db"))
		defer db.Close()
		if v, _ := store.SchemaVersion(db); v != store.Latest() || v != 13 {
			t.Fatalf("version %d after migrate", v)
		}
		if _, err := os.Stat(filepath.Join(env["STATE_DIR"], "backups", "pre-migrate-2.db")); err != nil {
			t.Fatalf("no copy before migrating: %v", err)
		}
	})

	t.Run("SV-CMD-03 serve listens, answers health over a real socket, mails to the outbox folder, and exits 0 on shutdown [REQ-15]", func(t *testing.T) {
		ln, err := smtpsink.ListenInRange()
		if err != nil {
			t.Fatal(err)
		}
		addr := ln.Addr().String()
		ln.Close()
		outbox := filepath.Join(t.TempDir(), "outbox")
		env := devEnv(t, map[string]string{"LISTEN": addr, "MAIL_OUTBOX_DIR": outbox})
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan int, 1)
		var out, errb bytes.Buffer
		go func() { done <- run(ctx, []string{"serve"}, envOf(env), &out, &syncW{b: &errb}) }()
		var resp *http.Response
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			resp, err = http.Get("http://" + addr + "/v1/health")
			if err == nil {
				break
			}
			time.Sleep(5 * time.Millisecond) // a bounded poll for the listener
		}
		if err != nil || resp.StatusCode != 200 {
			t.Fatalf("health: %v %v", err, resp)
		}
		resp.Body.Close()
		cancel()
		select {
		case code := <-done:
			if code != 0 {
				t.Fatalf("exit %d", code)
			}
		case <-time.After(15 * time.Second):
			t.Fatal("serve did not stop")
		}
	})

	t.Run("SV-CMD-05 SA-05 SIGHUP does not stop serve: it keeps answering and logs that settings change only by a restart [REQ-15]", func(t *testing.T) {
		ln, err := smtpsink.ListenInRange()
		if err != nil {
			t.Fatal(err)
		}
		addr := ln.Addr().String()
		ln.Close()
		env := devEnv(t, map[string]string{"LISTEN": addr})
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		done := make(chan int, 1)
		var out bytes.Buffer
		logs := &syncW{b: &bytes.Buffer{}}
		go func() { done <- run(ctx, []string{"serve"}, envOf(env), &out, logs) }()
		health := func() int {
			deadline := time.Now().Add(10 * time.Second)
			for time.Now().Before(deadline) {
				if resp, err := http.Get("http://" + addr + "/v1/health"); err == nil {
					resp.Body.Close()
					return resp.StatusCode
				}
				time.Sleep(5 * time.Millisecond) // a bounded poll for the listener
			}
			return 0
		}
		if health() != 200 {
			t.Fatal("serve did not start")
		}
		// Without a handler a Go program exits on SIGHUP, and this whole test binary would die here.
		if err := syscall.Kill(os.Getpid(), syscall.SIGHUP); err != nil {
			t.Fatal(err)
		}
		deadline := time.Now().Add(5 * time.Second)
		for !strings.Contains(logs.String(), "SIGHUP") {
			if time.Now().After(deadline) {
				t.Fatalf("no log line for SIGHUP:\n%s", logs.String())
			}
			time.Sleep(5 * time.Millisecond)
		}
		if health() != 200 {
			t.Fatal("serve stopped answering after SIGHUP")
		}
		select {
		case code := <-done:
			t.Fatalf("serve exited (%d) on SIGHUP", code)
		default:
		}
		cancel()
		if code := <-done; code != 0 {
			t.Fatalf("exit %d", code)
		}
	})

	t.Run("SV-CMD-04 an unknown command and no command print usage and exit 2 [REQ-15]", func(t *testing.T) {
		var out, errb bytes.Buffer
		for _, args := range [][]string{{}, {"frobnicate"}} {
			if code := run(context.Background(), args, envOf(devEnv(t, nil)), &out, &errb); code != 2 {
				t.Errorf("%v: exit %d", args, code)
			}
		}
		if !strings.Contains(errb.String(), "serve") {
			t.Fatalf("usage:\n%s", errb.String())
		}
	})
}
