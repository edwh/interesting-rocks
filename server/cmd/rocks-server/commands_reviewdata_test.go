package main

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"

	"interestingrocks/internal/config"
)

func TestReviewLinkCommand(t *testing.T) {
	t.Run("SV-CMD-50 review-link prints only a 7-day sign-in address for a reviewer, with --to only from the fixed list, and refuses anyone else [REQ-10]", func(t *testing.T) {
		env := testEnv(t, "2026-12-29T10:00:00Z", map[string]string{"REVIEWER_EMAILS": "owner@example.org", "PUBLIC_URL": "https://rocks.example.org"})
		var out, errb bytes.Buffer
		do := func(args ...string) int {
			out.Reset()
			errb.Reset()
			return run(context.Background(), append([]string{"review-link"}, args...), envOf(env), &out, &errb)
		}
		if code := run(context.Background(), []string{"migrate"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("migrate: %d %s", code, errb.String())
		}
		if code := do("Owner@Example.org"); code != 0 || !strings.HasPrefix(out.String(), "https://rocks.example.org/review/session?t=") || strings.Count(out.String(), "\n") != 1 || errb.Len() != 0 {
			t.Fatalf("%d %q %q", code, out.String(), errb.String())
		}
		if code := do("owner@example.org", "--to", "/review/data"); code != 0 || !strings.HasSuffix(out.String(), "&to=/review/data\n") {
			t.Fatalf("--to: %d %q", code, out.String())
		}
		if code := do("stranger@example.org"); code != 1 || out.Len() != 0 || !strings.Contains(errb.String(), "not on REVIEWER_EMAILS") {
			t.Fatalf("stranger: %d %q %q", code, out.String(), errb.String())
		}
		for _, bad := range [][]string{{}, {"owner@example.org", "--to", "https://evil.example"}, {"owner@example.org", "--to"}, {"owner@example.org", "x", "/review"}} {
			if code := do(bad...); code != 2 || out.Len() != 0 {
				t.Errorf("%v: %d %q", bad, code, out.String())
			}
		}
	})
}

func TestReviewDataCommand(t *testing.T) {
	t.Run("SV-CMD-51 review-data put replaces the list in one go and refuses a bad one whole; answers prints the latest answer for each key and changes nothing [REQ-10]", func(t *testing.T) {
		env := testEnv(t, "2026-12-29T10:00:00Z", nil)
		var out, errb bytes.Buffer
		do := func(in string, args ...string) int {
			out.Reset()
			errb.Reset()
			stdin = strings.NewReader(in)
			return run(context.Background(), append([]string{"review-data"}, args...), envOf(env), &out, &errb)
		}
		t.Cleanup(func() { stdin = nil })
		if code := do("", "answers"); code != 1 || !strings.Contains(errb.String(), "no database") {
			t.Fatalf("no database: %d %s", code, errb.String())
		}
		if code := run(context.Background(), []string{"migrate"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("migrate: %d %s", code, errb.String())
		}
		good := `{"run":"r1","items":[{"key":"a/1","version":"v","layer":"a","kind":"changed"},{"key":"a/2","version":"v","layer":"a","kind":"removed"}]}`
		if code := do(good, "put"); code != 0 || out.String() != "2 items\n" {
			t.Fatalf("put: %d %q %q", code, out.String(), errb.String())
		}
		bad := `{"run":"r2","items":[{"key":"a/3","version":"v","layer":"a","kind":"changed"},{"key":"milestones/mss-9","version":"v","layer":"a","kind":"nope"}]}`
		if code := do(bad, "put"); code != 1 || !strings.Contains(errb.String(), "item 2") || strings.Contains(errb.String(), "mss-") {
			t.Fatalf("bad: %d %q", code, errb.String())
		}
		if code := do("", "answers"); code != 0 || out.String() != "[]\n" {
			t.Fatalf("answers: %d %q", code, out.String())
		}
		db, done, err := openDB(mustConfig(t, env))
		if err != nil {
			t.Fatal(err)
		}
		var n int
		db.R.QueryRow(`SELECT count(*) FROM data_held`).Scan(&n)
		db.W.Exec(`INSERT INTO data_answers(key, version, answer, at) VALUES ('a/1', 'v', 'yes', 1798538400)`)
		done()
		if n != 2 {
			t.Fatalf("%d held after a bad put", n)
		}
		if code := do("", "answers"); code != 0 {
			t.Fatal(errb.String())
		}
		var rows []map[string]string
		if err := json.Unmarshal(out.Bytes(), &rows); err != nil || len(rows) != 1 || rows[0]["key"] != "a/1" || rows[0]["answer"] != "yes" || rows[0]["version"] != "v" || rows[0]["at"] != "2026-12-29T10:00:00Z" {
			t.Fatalf("%s %v", out.String(), err)
		}
		for _, args := range [][]string{{}, {"get"}, {"put", "x"}} {
			if code := do("", args...); code != 2 {
				t.Errorf("%v: %d", args, code)
			}
		}
	})
}

func mustConfig(t *testing.T, env map[string]string) *config.Config {
	t.Helper()
	cfg, err := config.Load(envOf(env))
	if err != nil {
		t.Fatal(err)
	}
	return cfg
}
