package main

import (
	"bytes"
	"context"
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
		if code := do("owner@example.org", "--to", "/review/photos"); code != 0 || !strings.HasSuffix(out.String(), "&to=/review/photos\n") {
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

func mustConfig(t *testing.T, env map[string]string) *config.Config {
	t.Helper()
	cfg, err := config.Load(envOf(env))
	if err != nil {
		t.Fatal(err)
	}
	return cfg
}
