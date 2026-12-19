package main

import (
	"bytes"
	"context"
	"strings"
	"testing"
)

func TestAppVersionCommand(t *testing.T) {
	t.Run("SV-CMD-40 app-version sets, shows and takes off the minimum and recommended version per platform, and refuses a bad platform or version [REQ-26]", func(t *testing.T) {
		env := testEnv(t, "2026-12-19T10:00:00Z", map[string]string{"MIN_APP_VERSION": "0.5.0"})
		var out, errb bytes.Buffer
		do := func(args ...string) int {
			out.Reset()
			errb.Reset()
			return run(context.Background(), append([]string{"app-version"}, args...), envOf(env), &out, &errb)
		}
		if code := do("show"); code != 1 || !strings.Contains(errb.String(), "no database") {
			t.Fatalf("no database yet: %d %s", code, errb.String())
		}
		if code := run(context.Background(), []string{"migrate"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("migrate: %d %s", code, errb.String())
		}
		if code := do("min", "android", "0.9.0"); code != 0 {
			t.Fatalf("min: %d %s", code, errb.String())
		}
		if code := do("recommend", "ios", "0.9.1"); code != 0 {
			t.Fatalf("recommend: %d %s", code, errb.String())
		}
		want := "android  minimum 0.9.0      recommended none\n" +
			"ios      minimum none       recommended 0.9.1\n" +
			"web      minimum none       recommended none\n" +
			"MIN_APP_VERSION 0.5.0 also applies to every platform\n"
		if out.String() != want {
			t.Fatalf("got\n%s\nwant\n%s", out.String(), want)
		}
		if code := do("min", "android", "off"); code != 0 || !strings.HasPrefix(out.String(), "android  minimum none ") {
			t.Fatalf("off: %d %s", code, out.String())
		}
		for _, bad := range [][]string{{"min", "windows", "1.0.0"}, {"min", "android", "1.0"}, {"recommend", "ios"}, {"max", "ios", "1.0.0"}, {}} {
			if code := do(bad...); code != 2 {
				t.Errorf("%v: %d", bad, code)
			}
		}
	})
}
