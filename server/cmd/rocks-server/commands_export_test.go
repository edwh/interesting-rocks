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

func TestExportCommand(t *testing.T) {
	t.Run("SV-CMD-20 export-corrections writes the file with its summary, then says no new corrections; --dry-run prints and marks nothing; a refused move exits 2 [REQ-10]", func(t *testing.T) {
		env := devEnv(t, map[string]string{"PUBLIC_URL": "https://rocks.example.invalid"})
		var out, errb bytes.Buffer
		if code := run(context.Background(), []string{"migrate"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("migrate: %d %s", code, errb.String())
		}
		db, err := store.OpenWriter(filepath.Join(env["STATE_DIR"], "rocks.db"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO corrections(part, place_id, layer, place_name, kind, payload, day, decided_at) VALUES ('gone', 'p-1', 'plaques', 'P', 'gone', '{}', '2026-12-08', 1)`); err != nil {
			t.Fatal(err)
		}
		db.Close()

		out.Reset()
		if code := run(context.Background(), []string{"export-corrections", "--dry-run"}, envOf(env), &out, &errb); code != 0 || !strings.Contains(out.String(), `"site": "https://rocks.example.invalid"`) {
			t.Fatalf("dry run: %d %s %s", code, out.String(), errb.String())
		}
		file := filepath.Join(t.TempDir(), "c.json")
		out.Reset()
		if code := run(context.Background(), []string{"export-corrections", "--out", file, "--site", "https://other.example"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("export: %d %s", code, errb.String())
		}
		if !strings.Contains(out.String(), "places 1, moves 0, gone 1") {
			t.Fatalf("summary %q", out.String())
		}
		raw, _ := os.ReadFile(file)
		if !strings.Contains(string(raw), `"site": "https://other.example"`) || !strings.Contains(string(raw), `"gone": "2026-12-08"`) {
			t.Fatalf("file %s", raw)
		}
		errb.Reset()
		if code := run(context.Background(), []string{"export-corrections", "--out", file + "2"}, envOf(env), &out, &errb); code != 0 || !strings.Contains(errb.String(), "no new corrections") {
			t.Fatalf("second: %d %s", code, errb.String())
		}
		if _, err := os.Stat(file + "2"); err == nil {
			t.Fatal("a file was written with nothing new")
		}

		db, _ = store.OpenWriter(filepath.Join(env["STATE_DIR"], "rocks.db"))
		db.Exec(`INSERT INTO corrections(part, place_id, layer, place_name, kind, payload, day, decided_at) VALUES ('position', 'p-2', 'plaques', 'P', 'move', '{"from":[51.5,-0.1],"to":[40,0]}', '2026-12-08', 2)`)
		db.Close()
		if code := run(context.Background(), []string{"export-corrections", "--out", file + "3"}, envOf(env), &out, &errb); code != 2 {
			t.Fatalf("refused move: exit %d", code)
		}
	})
}
