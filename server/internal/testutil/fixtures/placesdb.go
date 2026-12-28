package fixtures

import (
	"database/sql"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	_ "modernc.org/sqlite" // the database driver
)

// PlaceRow is one place of a test's places database. Layer is the key of one of the four layers PlacesDB makes:
// milestones, artwork, listed and prehistoric. Detail holds columns of place_detail by name.
type PlaceRow struct {
	ID, Layer                string
	Tier, Access             int
	Lat5, Lon5               int
	Name, Kind, Grade, Where string
	Detail                   map[string]any
}

var createRE = regexp.MustCompile("(?s)`(CREATE [^`]+)`")

// PlacesDB writes a small places database to path, with the schema the data build itself uses (scripts/app/lib/schema.mjs),
// so a change there that the server cannot read fails a test. aliases are old ids and the ids they moved to. The file is
// put in place by a rename, as a deployment does it.
func PlacesDB(t testing.TB, path string, rows []PlaceRow, aliases map[string]string) {
	t.Helper()
	src, err := os.ReadFile(filepath.Join(Root(t), "..", "..", "scripts", "app", "lib", "schema.mjs"))
	if err != nil {
		t.Fatal(err)
	}
	next := path + ".next"
	os.Remove(next)
	db, err := sql.Open("sqlite", "file:"+next)
	if err != nil {
		t.Fatal(err)
	}
	run := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatalf("places database: %v\n%s", err, q)
		}
	}
	for _, m := range createRE.FindAllStringSubmatch(string(src), -1) {
		run(m[1])
	}
	for k, v := range map[string]any{"schema_version": 1, "place_count": 245148, "grid_origin_lat5": 4900000, "grid_origin_lon5": -1100000,
		"grid_lat_e5": 1000, "grid_lon_e5": 2000, "grid_stride": 2048} {
		run(`INSERT INTO meta(key, value) VALUES (?, ?)`, k, v)
	}
	layers := map[string]int{}
	for i, l := range []struct{ key, name, icon, color, attribution, kinds string }{
		{"milestones", "Milestones and guide posts", "fingerpost", "#6250d6",
			"Milestone data © The Milestone Society, milestonesociety.co.uk, used with permission (spreadsheets revised between 1 May 2025 and 2 June 2026). Contains Historic England data © Historic England.", ""},
		{"artwork", "Public art", "star", "#e34948", "© OpenStreetMap contributors (ODbL); Wikidata (CC0).", ""},
		{"listed", "Listed buildings", "columns", "#5b6770", "Contains Historic England data © Historic England.", `{"I":"Listed building, Grade I"}`},
		{"prehistoric", "Stone circles and standing stones", "stones", "#6250d6", "Wikidata (CC0).", ""},
	} {
		layers[l.key] = i
		run(`INSERT INTO layers(idx, key, name, icon, family, color, ink, description, source, licence, attribution, curated, compact, default_on,
			default_access, place_count, tier1_count, photo_count, kinds) VALUES (?, ?, ?, ?, 'old', ?, '#ffffff', '', '', '', ?, 0, 0, 1, 0, 0, 0, 0, nullif(?, ''))`,
			i, l.key, l.name, l.icon, l.color, l.attribution, l.kinds)
	}
	for n, r := range rows {
		run(`INSERT INTO places(n, id, layer, tier, access, photos, lat5, lon5, cell, name, kind, grade, place)
			VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, nullif(?, ''), nullif(?, ''), nullif(?, ''))`,
			n+1, r.ID, layers[r.Layer], max(r.Tier, 1), r.Access, r.Lat5, r.Lon5, (r.Lat5-4900000)/1000*2048+(r.Lon5+1100000)/2000, r.Name, r.Kind, r.Grade, r.Where)
		cols, marks, args := []string{"n"}, []string{"?"}, []any{n + 1}
		for k, v := range r.Detail {
			cols, marks, args = append(cols, k), append(marks, "?"), append(args, v)
		}
		run(`INSERT INTO place_detail(`+strings.Join(cols, ", ")+`) VALUES (`+strings.Join(marks, ", ")+`)`, args...)
	}
	for old, id := range aliases {
		run(`INSERT INTO id_aliases(old_id, id) VALUES (?, ?)`, old, id)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(next, path); err != nil {
		t.Fatal(err)
	}
}
