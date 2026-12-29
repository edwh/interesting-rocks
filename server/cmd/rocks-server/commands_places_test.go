package main

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	_ "modernc.org/sqlite"
)

// placeRow inserts a proposal straight into the database: n names its id, state and the agreement as given, with an
// optional accepted name.
func placeRow(t *testing.T, db *sql.DB, n int, user any, state string, agreement int, layer any, extra string) string {
	t.Helper()
	id := fmt.Sprintf("01a2554f-7380-7b2c-8d3e-%012x", n)
	_, err := db.Exec(`INSERT INTO proposals(id, user_id, layer, name, note, lat5, lon5, method, seen_day, agreement, agreed_at, body_hash, state, created_at)
		VALUES (?, ?, ?, ?, 'A stone by the gate.', 5412345, -323456, 'map', '2026-12-08', ?, 1, x'00', ?, 1796731200)`,
		id, user, layer, fmt.Sprintf("Place %d", n), agreement, state)
	if err != nil {
		t.Fatal(err)
	}
	if extra != "" {
		if _, err := db.Exec(`UPDATE proposals SET `+extra+` WHERE id = ?`, id); err != nil {
			t.Fatal(err)
		}
	}
	return "ir-" + id
}

func TestPlacesCommands(t *testing.T) {
	t.Run("SV-CMD-60 places-current prints the places that belong on the map, marking nothing; places-published records exactly the list, twice safely, refuses an unknown id or a bad list whole, and an empty list without --none [REQ-23]", func(t *testing.T) {
		env := testEnv(t, "2026-12-29T10:00:00Z", nil)
		var out, errb bytes.Buffer
		do := func(in string, args ...string) int {
			out.Reset()
			errb.Reset()
			stdin = strings.NewReader(in)
			return run(context.Background(), args, envOf(env), &out, &errb)
		}
		t.Cleanup(func() { stdin = nil })
		if code := do("", "places-current"); code != 1 || !strings.Contains(errb.String(), "no database") {
			t.Fatalf("no database: %d %s", code, errb.String())
		}
		if code := do("", "migrate"); code != 0 {
			t.Fatalf("migrate: %d %s", code, errb.String())
		}
		db, err := sql.Open("sqlite", filepath.Join(env["STATE_DIR"], "rocks.db"))
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		db.Exec(`INSERT INTO users(email, created_at, sync_id) VALUES ('a@example.org', 1, 'aaaaaaaa')`)
		p1 := placeRow(t, db, 1, 1, "pending", 3, "plaques", "")
		p2 := placeRow(t, db, 2, 1, "accepted", 1, "plaques", "final_layer = 'wells', final_name = 'Holy well', final_lat5 = 5400000, final_lon5 = -300000, about = 'A well.', decided_at = 1796817600")
		placeRow(t, db, 3, 1, "pending", 2, "plaques", "")  // the old words: waits
		placeRow(t, db, 4, 1, "rejected", 3, "plaques", "") // refused: absent
		placeRow(t, db, 5, 1, "pending", 3, nil, "")        // not sure of its layer: waits
		want := `{"places":[{"id":"` + p1 + `","layer":"plaques","name":"Place 1","ll":[54.12345,-3.23456],"about":"A stone by the gate.","added":"2026-12-08"},` +
			`{"id":"` + p2 + `","layer":"wells","name":"Holy well","ll":[54,-3],"about":"A well.","added":"2026-12-09"}]}` + "\n"
		if code := do("", "places-current"); code != 0 || out.String() != want {
			t.Fatalf("places-current: %d\n got %s\nwant %s%s", code, out.String(), want, errb.String())
		}
		if code := do(`{"ids":["`+p1+`","`+p2+`"]}`, "places-published"); code != 0 || out.String() != "published 2, removed 0, back 0\n" {
			t.Fatalf("published: %d %q %q", code, out.String(), errb.String())
		}
		if code := do(`{"ids":["`+p1+`","`+p2+`"]}`, "places-published"); code != 0 || out.String() != "published 0, removed 0, back 0\n" {
			t.Fatalf("again: %d %q", code, out.String())
		}
		count := func(q string) (n int) { db.QueryRow(q).Scan(&n); return }
		batches := count(`SELECT count(*) FROM export_batches`)
		for what, in := range map[string]string{
			"unknown id":       `{"ids":["` + p1 + `","ir-01a2554f-7380-7b2c-8d3e-0000000000ff"]}`,
			"bad id":           `{"ids":["plaques-1201"]}`,
			"not a list":       `{"ids":"` + p1 + `"}`,
			"other key":        `{"places":[]}`,
			"no input":         ``,
			"empty, no --none": `{"ids":[]}`,
		} {
			if code := do(in, "places-published"); code != 1 || out.Len() != 0 || errb.Len() == 0 {
				t.Errorf("%s: %d %q %q", what, code, out.String(), errb.String())
			}
		}
		if count(`SELECT count(*) FROM export_batches`) != batches || count(`SELECT count(*) FROM proposals WHERE removed_in IS NOT NULL`) != 0 {
			t.Fatal("a refused list changed something")
		}
		// one gone from the data: removed; back again: back
		if code := do(`{"ids":["`+p2+`"]}`, "places-published"); code != 0 || out.String() != "published 0, removed 1, back 0\n" {
			t.Fatalf("one gone: %d %q", code, out.String())
		}
		if code := do(`{"ids":["`+p1+`","`+p2+`"]}`, "places-published"); code != 0 || out.String() != "published 0, removed 0, back 1\n" {
			t.Fatalf("back: %d %q", code, out.String())
		}
		if code := do(`{"ids":[]}`, "places-published", "--none"); code != 0 || out.String() != "published 0, removed 2, back 0\n" {
			t.Fatalf("--none: %d %q %q", code, out.String(), errb.String())
		}
		if code := do("", "places-current", "extra"); code != 2 {
			t.Fatalf("a wrong use: %d", code)
		}
		if strings.Contains(out.String()+errb.String(), "example.org") {
			t.Fatal("an account detail was printed")
		}
	})
}
