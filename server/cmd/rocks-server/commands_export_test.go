package main

import (
	"bytes"
	"context"
	"path/filepath"
	"strings"
	"testing"

	"interestingrocks/internal/store"
)

func TestCorrectionsCommands(t *testing.T) {
	t.Run("SV-CMD-20 corrections-current prints the whole list and changes nothing; corrections-published marks what it is given, once, and refuses anything else [REQ-10]", func(t *testing.T) {
		env := devEnv(t, map[string]string{"PUBLIC_URL": "https://rocks.example.invalid"})
		var out, errb bytes.Buffer
		do := func(in string, args ...string) int {
			out.Reset()
			errb.Reset()
			stdin = strings.NewReader(in)
			return run(context.Background(), args, envOf(env), &out, &errb)
		}
		t.Cleanup(func() { stdin = nil })
		if code := do("", "corrections-current"); code != 1 {
			t.Fatalf("no database: exit %d", code)
		}
		if code := do("", "migrate"); code != 0 {
			t.Fatalf("migrate: %d %s", code, errb.String())
		}
		sql := func(q string) (n int) {
			db, err := store.OpenWriter(filepath.Join(env["STATE_DIR"], "rocks.db"))
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			if strings.HasPrefix(q, "SELECT") {
				err = db.QueryRow(q).Scan(&n)
			} else {
				_, err = db.Exec(q)
			}
			if err != nil {
				t.Fatal(err)
			}
			return n
		}
		sql(`INSERT INTO corrections(part, place_id, layer, place_name, kind, payload, day, decided_at) VALUES ('gone', 'p-1', 'plaques', 'P', 'gone', '{}', '2026-12-08', 1)`)
		if code := do("", "corrections-current"); code != 0 || !strings.Contains(out.String(), `"site": "https://rocks.example.invalid"`) || !strings.Contains(out.String(), `"gone": "2026-12-08"`) || !strings.Contains(errb.String(), "places 1, moves 0, gone 1") {
			t.Fatalf("current: %d %s %s", code, out.String(), errb.String())
		}
		first := out.String()
		for _, bad := range []string{"", "[]", `{"ids":null}`, `{"ids":["1"]}`, `{"id":[1]}`} {
			if code := do(bad, "corrections-published"); code != 1 || errb.Len() == 0 {
				t.Errorf("%q: exit %d", bad, code)
			}
		}
		if n := sql("SELECT count(*) FROM corrections WHERE exported_in IS NOT NULL"); n != 0 {
			t.Fatal("asking, or a refused list, marked something")
		}
		if code := do(`{"ids":[1,7]}`, "corrections-published"); code != 0 || out.String() != "published 1\n" {
			t.Fatalf("published: %d %q %s", code, out.String(), errb.String())
		}
		if code := do(`{"ids":[1]}`, "corrections-published"); code != 0 || out.String() != "published 0\n" {
			t.Fatalf("again: %d %q", code, out.String())
		}
		strip := func(s string) string { return s[strings.Index(s, `"version"`):] }
		if code := do("", "corrections-current"); code != 0 || strip(out.String()) != strip(first) {
			t.Fatalf("a live correction left the list: %s", out.String())
		}
		for _, args := range [][]string{{"corrections-current", "x"}, {"corrections-published", "x"}} {
			if code := do("", args...); code != 2 {
				t.Errorf("%v: exit %d", args, code)
			}
		}
		sql(`INSERT INTO corrections(part, place_id, layer, place_name, kind, payload, day, decided_at) VALUES ('position', 'p-2', 'plaques', 'P', 'move', '{"from":[51.5,-0.1],"to":[40,0]}', '2026-12-08', 2)`)
		if code := do("", "corrections-current"); code != 1 || out.Len() != 0 {
			t.Fatalf("a refused move: exit %d %s", code, out.String())
		}
	})
}
