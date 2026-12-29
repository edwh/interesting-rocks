package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"interestingrocks/internal/store"
)

func TestMovePlacesCommand(t *testing.T) {
	t.Run("SV-CMD-41 move-places takes visits, photos, comments and corrections to a place's new id with its public status, once, in one go; --dry changes nothing; a bad file is refused [REQ-05][REQ-10]", func(t *testing.T) {
		env := testEnv(t, "2026-12-28T12:00:00Z", nil)
		var out, errb bytes.Buffer
		do := func(args ...string) int {
			out.Reset()
			errb.Reset()
			return run(context.Background(), append([]string{"move-places"}, args...), envOf(env), &out, &errb)
		}
		file := filepath.Join(t.TempDir(), "ids.json")
		write := func(s string) {
			if err := os.WriteFile(file, []byte(s), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		write(`{"nhle-1000001": "mss-ch_chwa03", "osm-n1": "mss-ch_chwa04", "osm-n2": "mss-ch_chwa04"}`)
		if code := do(file); code != 1 || !strings.Contains(errb.String(), "no database") {
			t.Fatalf("no database yet: %d %s", code, errb.String())
		}
		if code := run(context.Background(), []string{"migrate"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("migrate: %d %s", code, errb.String())
		}
		db, err := store.OpenWriter(filepath.Join(env["STATE_DIR"], "rocks.db"))
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		exec := func(q string) {
			t.Helper()
			if _, err := db.Exec(q); err != nil {
				t.Fatal(err)
			}
		}
		str := func(q string) string {
			t.Helper()
			var s string
			if err := db.QueryRow(q).Scan(&s); err != nil {
				t.Fatalf("%s: %v", q, err)
			}
			return s
		}
		exec(`INSERT INTO users(id, email, created_at, sync_id) VALUES (1, 'a@example.test', 1, 'AAAAAAAA')`)
		visit := `INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, body, body_hash, created_at) VALUES `
		exec(visit + `('a', 1, 'nhle-1000001', 'milestones', '2026-12-20', 'found', 'at', '{}', x'00', 1), ('b', 1, 'osm-n1', 'milestones', '2026-12-20', 'found', 'at', '{}', x'00', 1), ('c', 1, 'other', 'milestones', '2026-12-20', 'found', 'at', '{}', x'00', 1)`)
		exec(`INSERT INTO corrections(part, place_id, layer, place_name, kind, payload, day, decided_at) VALUES ('gone', 'osm-n1', 'milestones', 'P', 'gone', '{}', '2026-12-08', 1)`)
		exec(`INSERT INTO visit_shares(key, user_id, place_id, day, credit, words, created_at) VALUES ('k', 1, 'osm-n1', '2026-12-20', '', '', 1)`)
		exec(`INSERT INTO place_status(place_id, seq, removed, body, changed_at) VALUES ('nhle-1000001', 1, 0, '{"found":{"n":1,"last":"2026-12-20"},"day":"2026-12-20"}', 1)`)
		places := `SELECT group_concat(place_id, ' ') FROM (SELECT place_id FROM reports ORDER BY id)`

		if code := do(file, "--dry"); code != 0 || !strings.Contains(out.String(), "nhle-1000001 to mss-ch_chwa03: 1 in reports") || !strings.Contains(out.String(), "nothing was changed") {
			t.Fatalf("dry: %d %s %s", code, out.String(), errb.String())
		}
		if got := str(places); got != "nhle-1000001 osm-n1 other" {
			t.Fatalf("the dry run moved something: %s", got)
		}
		if code := do(file); code != 0 || strings.Count(out.String(), "\n") != 4 {
			t.Fatalf("move: %d %s %s", code, out.String(), errb.String())
		}
		if got := str(places); got != "mss-ch_chwa03 mss-ch_chwa04 other" {
			t.Fatalf("reports are at %s", got)
		}
		if got := str(`SELECT place_id FROM corrections`); got != "mss-ch_chwa04" {
			t.Fatalf("the correction is at %s", got)
		}
		if got := str(`SELECT place_id FROM visit_shares`); got != "mss-ch_chwa04" {
			t.Fatalf("the shared visit is at %s", got)
		}
		if got := str(`SELECT removed || ' ' || body FROM place_status WHERE place_id = 'nhle-1000001'`); got != "1 {}" {
			t.Fatalf("the old id's status: %s", got)
		}
		if got := str(`SELECT removed || ' ' || body FROM place_status WHERE place_id = 'mss-ch_chwa03'`); !strings.HasPrefix(got, "0 ") || !strings.Contains(got, `"last":"2026-12-20"`) {
			t.Fatalf("the new id's status: %s", got)
		}
		if code := do(file); code != 0 || !strings.Contains(out.String(), "nothing to move (3 ids in the file)") {
			t.Fatalf("again: %d %s", code, out.String())
		}
		for _, bad := range []string{`[]`, `{"A B": "x"}`, `{"a": "b", "b": "c"}`} {
			write(bad)
			if code := do(file); code != 1 {
				t.Errorf("%s: exit %d", bad, code)
			}
		}
		if code := do(); code != 2 {
			t.Errorf("no file: exit %d", code)
		}
	})
	t.Run("SV-CMD-43 move-places does not bring back a shared visit whose author took the place off their list under the old id; one still on the list moves [REQ-09][REQ-22]", func(t *testing.T) {
		env := testEnv(t, "2026-12-28T12:00:00Z", nil)
		var out, errb bytes.Buffer
		if code := run(context.Background(), []string{"migrate"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("migrate: %d %s", code, errb.String())
		}
		db, err := store.OpenWriter(filepath.Join(env["STATE_DIR"], "rocks.db"))
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		for _, q := range []string{
			`INSERT INTO users(id, email, created_at, sync_id) VALUES (1, 'a@example.test', 1, 'AAAAAAAA'), (2, 'b@example.test', 1, 'BBBBBBBB')`,
			`INSERT INTO visit_shares(key, user_id, place_id, day, credit, words, created_at) VALUES ('gone', 1, 'osm-n1', '2026-12-20', '', '', 1), ('kept', 2, 'osm-n1', '2026-12-20', '', '', 1)`,
			`INSERT INTO sync_items(user_id, kind, place_id, present, at_ms, device_id, seq) VALUES (1, 'visited', 'osm-n1', 0, 5, 'd1', 1), (2, 'visited', 'osm-n1', 1, 5, 'd2', 2)`,
		} {
			if _, err := db.Exec(q); err != nil {
				t.Fatal(err)
			}
		}
		file := filepath.Join(t.TempDir(), "ids.json")
		if err := os.WriteFile(file, []byte(`{"osm-n1": "mss-ch_chwa04"}`), 0o600); err != nil {
			t.Fatal(err)
		}
		if code := run(context.Background(), []string{"move-places", file}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("move: %d %s", code, errb.String())
		}
		var got string
		if err := db.QueryRow(`SELECT group_concat(key || ' ' || place_id, ', ') FROM (SELECT key, place_id FROM visit_shares ORDER BY key)`).Scan(&got); err != nil {
			t.Fatal(err)
		}
		if got != "kept mss-ch_chwa04" {
			t.Errorf("shares after the move: %s", got)
		}
	})
}
