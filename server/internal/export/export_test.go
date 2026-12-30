package export

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/store"
)

var at = time.Date(2026, 12, 8, 10, 15, 0, 0, time.UTC)

func move(id int64, place, day string, from, to [2]float64) Row {
	p, _ := json.Marshal(map[string]any{"from": from, "to": to, "movedM": 1, "method": "gps"})
	return Row{ID: id, PlaceID: place, Layer: "plaques", PlaceName: "Blue plaque", Kind: "move", Payload: string(p), Day: day, DecidedAt: id}
}

func row(id int64, place, kind, payload, day string) Row {
	return Row{ID: id, PlaceID: place, Layer: "plaques", PlaceName: "Blue plaque", Kind: kind, Payload: payload, Day: day, DecidedAt: id}
}

func buildAll(t *testing.T, rows ...Row) []Change {
	t.Helper()
	f, _, err := Build(rows, at, "https://rocks.example.invalid")
	if err != nil {
		t.Fatal(err)
	}
	return f.Changes
}

// build is what the mapping says of the places, without which rows said it and when (SV-EXP-12 tests those).
func build(t *testing.T, rows ...Row) []Change {
	t.Helper()
	cs := buildAll(t, rows...)
	for i := range cs {
		cs[i].Rows, cs[i].Decided = nil, ""
	}
	return cs
}

func js(v any) string {
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	e.Encode(v)
	return strings.TrimSpace(b.String())
}

func TestBuild(t *testing.T) {
	t.Run("SV-EXP-01 TestExport_MappingFixtures: every row of the mapping table of design 8.3 [REQ-10]", func(t *testing.T) {
		a, b, c := [2]float64{51.5073, -0.1276}, [2]float64{51.50741, -0.12771}, [2]float64{51.5075, -0.1278}
		rows := []Row{
			move(1, "p-1", "2026-12-01", a, b),
			row(2, "p-1", "set", `{"field":"name","text":"Old wording"}`, "2026-12-01"),
			row(3, "p-1", "note", `{"text":"First note."}`, "2026-12-02"),
			move(4, "p-1", "2026-12-03", b, c),
			row(5, "p-1", "set", `{"field":"name","text":"Ada Lovelace plaque"}`, "2026-12-03"),
			row(6, "p-1", "set", `{"field":"description","text":"About it"}`, "2026-12-03"),
			row(7, "p-1", "set", `{"field":"kind","text":"plaque"}`, "2026-12-03"),
			row(8, "p-1", "set", `{"field":"year","text":"1990"}`, "2026-12-03"),
			row(9, "p-1", "set", `{"field":"artist","text":"Someone"}`, "2026-12-03"),
			row(10, "p-1", "note", `{"text":"Second note."}`, "2026-12-04"),
		}
		for i := range rows {
			rows[i].PlaceSrc = "openplaques 1201"
		}
		rows[9].PlaceName = "Blue plaque, renamed snapshot"
		got := js(build(t, rows...))
		want := `[{"id":"p-1","layer":"plaques","name":"Blue plaque | Blue plaque, renamed snapshot","src":"openplaques 1201","from":[51.5073,-0.1276],"to":[51.5075,-0.1278],"moved":"2026-12-03",` +
			`"set":{"about":"About it","artist":"Someone","kind":"plaque","name":"Ada Lovelace plaque","year":"1990"},` +
			`"notes":[{"d":"2026-12-02","text":"First note."},{"d":"2026-12-04","text":"Second note."}],"n":10}]`
		if got != want {
			t.Fatalf("\n got %s\nwant %s", got, want)
		}
	})

	t.Run("SV-EXP-02 TestExport_GoneThenAccessGivesGoneFalse, and access then gone gives the gone day with no access [REQ-10]", func(t *testing.T) {
		got := js(build(t, row(1, "p-1", "gone", `{}`, "2026-12-01"), row(2, "p-1", "access", `{"value":"open"}`, "2026-12-05")))
		if got != `[{"id":"p-1","layer":"plaques","name":"Blue plaque","gone":false,"access":"open","n":2}]` {
			t.Fatal(got)
		}
		got = js(build(t, row(1, "p-1", "access", `{"value":"limited"}`, "2026-12-01"), row(2, "p-1", "gone", `{}`, "2026-12-05")))
		if got != `[{"id":"p-1","layer":"plaques","name":"Blue plaque","gone":"2026-12-05","n":2}]` {
			t.Fatal(got)
		}
		got = js(build(t, row(1, "p-1", "access", `{"value":"open"}`, "2026-12-01")))
		if got != `[{"id":"p-1","layer":"plaques","name":"Blue plaque","access":"open","n":1}]` {
			t.Fatalf("access alone sets no gone: %s", got)
		}
	})

	t.Run("SV-EXP-03 TestExport_RestrictedBecomesLimitedWithNote: after the published notes [REQ-10]", func(t *testing.T) {
		got := js(build(t, row(1, "p-1", "note", `{"text":"Gate locked."}`, "2026-12-01"), row(2, "p-1", "access", `{"value":"restricted"}`, "2026-12-02")))
		want := `[{"id":"p-1","layer":"plaques","name":"Blue plaque","access":"limited","notes":[{"d":"2026-12-01","text":"Gate locked."},{"d":"2026-12-02","text":"` + restrictedNote() + `"}],"n":2}]`
		if got != want {
			t.Fatalf("\n got %s\nwant %s", got, want)
		}
	})

	t.Run("SV-EXP-04 TestExport_FirstFromKept: the earliest move's from, the latest move's to and day [REQ-10]", func(t *testing.T) {
		a, b, c := [2]float64{52, -1}, [2]float64{52.0001, -1}, [2]float64{52.0002, -1}
		got := js(build(t, move(2, "p-1", "2026-12-02", b, c), move(1, "p-1", "2026-12-01", a, b)))
		if got != `[{"id":"p-1","layer":"plaques","name":"Blue plaque","from":[52,-1],"to":[52.0002,-1],"moved":"2026-12-02","n":2}]` {
			t.Fatal(got)
		}
	})

	t.Run("SV-EXP-05 TestExport_RefusesOutOfArea: a move outside the box or over 50 km is refused [REQ-10]", func(t *testing.T) {
		for _, to := range [][2]float64{{48.85, 2.35}, {51.5, 1.0}} {
			_, _, err := Build([]Row{move(1, "p-1", "2026-12-01", [2]float64{51.5, -0.1}, to)}, at, "")
			if !errors.Is(err, ErrRefused) {
				t.Errorf("%v: %v", to, err)
			}
		}
	})

	t.Run("SV-EXP-06 F269 a name change is carried whatever name the reports typed: apply-corrections.mjs leaves it out by the built record's name when the id is its slug (design 8.4) [REQ-10]", func(t *testing.T) {
		r := row(1, "blue-plaque", "set", `{"field":"name","text":"Another name"}`, "2026-12-01")
		r2 := row(2, "blue-plaque", "set", `{"field":"year","text":"1901"}`, "2026-12-01")
		if got := js(build(t, r, r2)); got != `[{"id":"blue-plaque","layer":"plaques","name":"Blue plaque","set":{"name":"Another name","year":"1901"},"n":2}]` {
			t.Fatal(got)
		}
		// Another row typed a name whose slug is the id ("op 1201"): it no longer drops the approved name change.
		a := row(1, "op-1201", "set", `{"field":"name","text":"Ada Lovelace"}`, "2026-12-01")
		b := row(2, "op-1201", "access", `{"value":"open"}`, "2026-12-02")
		a.PlaceName, b.PlaceName = "Ada Lovelace plaque", "op 1201"
		if got := js(build(t, a, b)); got != `[{"id":"op-1201","layer":"plaques","name":"Ada Lovelace plaque | op 1201","access":"open","set":{"name":"Ada Lovelace"},"n":2}]` {
			t.Fatal(got)
		}
	})

	t.Run("SV-EXP-14 F34 rows of one place that name different source ids are separate changes, each with its own source; none takes another's [REQ-10]", func(t *testing.T) {
		honest := row(1, "op-1", "gone", `{}`, "2026-12-01")
		honest.PlaceName = "Plaque X"
		other := row(2, "op-1", "set", `{"field":"year","text":"1890"}`, "2026-12-02")
		other.PlaceName, other.PlaceSrc = "Plaque Y", "openplaques 2"
		got := js(build(t, honest, other))
		want := `[{"id":"op-1","layer":"plaques","name":"Plaque X","gone":"2026-12-01","n":1},{"id":"op-1","layer":"plaques","name":"Plaque Y","src":"openplaques 2","set":{"year":"1890"},"n":1}]`
		if got != want {
			t.Fatalf("\n got %s\nwant %s", got, want)
		}
	})

	t.Run("SV-EXP-07 TestExport_NoPersonalDataInFile: only the file's keys, sorted by layer then id, no time but the export's [REQ-14]", func(t *testing.T) {
		rows := []Row{row(1, "z-9", "gone", `{}`, "2026-12-01"), row(2, "a-1", "note", `{"text":"x"}`, "2026-12-01")}
		rows[1].Layer = "artwork"
		f, _, err := Build(rows, at, "https://rocks.example.invalid")
		if err != nil {
			t.Fatal(err)
		}
		raw := string(Encode(f))
		if !strings.HasPrefix(raw, "{\n \"app\": \"Interesting Rocks\",\n \"site\": \"https://rocks.example.invalid\",\n \"exported\": \"2026-12-08T10:15:00.000Z\",\n \"version\": 2,") {
			t.Fatalf("head:\n%s", raw)
		}
		if f.Changes[0].Layer != "artwork" || f.Changes[1].ID != "z-9" {
			t.Fatalf("order %s", js(f.Changes))
		}
		var m map[string]any
		json.Unmarshal([]byte(raw), &m)
		allowed := map[string]bool{"id": true, "layer": true, "name": true, "src": true, "from": true, "to": true, "moved": true, "gone": true, "access": true, "set": true, "notes": true, "n": true, "decided": true, "rows": true}
		for _, c := range m["changes"].([]any) {
			for k := range c.(map[string]any) {
				if !allowed[k] {
					t.Errorf("key %s", k)
				}
			}
		}
		if regexp.MustCompile(`T\d\d:`).FindAllString(raw, -1)[0] != "T10:" || len(regexp.MustCompile(`T\d\d:`).FindAllString(raw, -1)) != 1 {
			t.Fatal("a time other than the export's")
		}
	})
}

func openDB(t *testing.T) *store.DB {
	db, err := store.Open(filepath.Join(t.TempDir(), "rocks.db"), store.Options{Now: func() time.Time { return at }})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func addCorrection(t *testing.T, db *store.DB, place, kind, payload string) {
	t.Helper()
	if _, err := db.W.Exec(`INSERT INTO corrections(report_seq, part, place_id, layer, place_name, kind, payload, day, decided_at) VALUES (NULL, 'note', ?, 'plaques', 'P', ?, ?, '2026-12-08', 1)`,
		place, kind, payload); err != nil {
		t.Fatal(err)
	}
}

func count(t *testing.T, db *store.DB, q string) int {
	var n int
	if err := db.R.QueryRow(q).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestCurrentAndPublished(t *testing.T) {
	ctx := context.Background()
	t.Run("SV-EXP-10 every accepted correction is in the list each time, live or not, and asking changes nothing; published marks those named once, passes over one undone since, and takes nothing back [REQ-10]", func(t *testing.T) {
		db := openDB(t)
		addCorrection(t, db, "p-1", "gone", `{}`)
		addCorrection(t, db, "p-2", "access", `{"value":"open"}`)
		list := func() string {
			f, _, err := Current(ctx, db, at, "https://s.example")
			if err != nil {
				t.Fatal(err)
			}
			return string(Encode(f))
		}
		first := list()
		if !strings.Contains(first, `"p-1"`) || !strings.Contains(first, `"p-2"`) || count(t, db, "SELECT count(*) FROM corrections WHERE exported_in IS NOT NULL") != 0 {
			t.Fatalf("the first list: %s", first)
		}
		if n, err := Published(ctx, db, at, []int64{2, 2, 99}); err != nil || n != 1 {
			t.Fatalf("published %d %v", n, err)
		}
		if n, err := Published(ctx, db, at.Add(time.Hour), []int64{2}); err != nil || n != 0 {
			t.Fatalf("the same again: %d %v", n, err)
		}
		if n := count(t, db, "SELECT count(*) FROM export_batches"); n != 1 {
			t.Fatalf("%d batches", n)
		}
		if count(t, db, "SELECT count(*) FROM corrections WHERE id = 2 AND exported_in = 1") != 1 || count(t, db, "SELECT count(*) FROM corrections WHERE id = 1 AND exported_in IS NULL") != 1 {
			t.Fatal("the wrong correction is live")
		}
		if again := list(); again != first {
			t.Fatalf("the list changed once one was live:\n%s\n%s", first, again)
		}
		if _, err := Published(ctx, db, at, make([]int64, PublishedMax+1)); err == nil {
			t.Fatal("a list over the bound was taken")
		}
	})

	t.Run("SV-EXP-11 a move out of the area refuses the whole list [REQ-10]", func(t *testing.T) {
		db := openDB(t)
		addCorrection(t, db, "p-2", "move", `{"from":[51.5,-0.1],"to":[48.85,2.35],"movedM":1,"method":"gps"}`)
		if _, _, err := Current(ctx, db, at, "s"); !errors.Is(err, ErrRefused) {
			t.Fatalf("refused move: %v", err)
		}
	})

	t.Run("SV-EXP-12 a change names the corrections it carries and the day of the latest; one a later decision replaced is not named, one that agrees with it is [REQ-10]", func(t *testing.T) {
		a, b, c := [2]float64{51.5073, -0.1276}, [2]float64{51.50741, -0.12771}, [2]float64{51.5075, -0.1278}
		got := buildAll(t,
			move(1, "p-1", "2026-12-01", a, b), move(2, "p-1", "2026-12-02", b, c),
			row(3, "p-1", "set", `{"field":"description","text":"Old"}`, "2026-12-01"), row(4, "p-1", "set", `{"field":"description","text":"New"}`, "2026-12-01"),
			row(5, "p-1", "gone", `{}`, "2026-12-01"),
			row(6, "p-1", "access", `{"value":"open"}`, "2026-12-01"), row(7, "p-1", "access", `{"value":"restricted"}`, "2026-12-01"), row(8, "p-1", "access", `{"value":"restricted"}`, "2026-12-01"),
			row(9, "p-1", "note", `{"text":"x"}`, "2026-12-01"),
			row(86400*3, "p-2", "gone", `{}`, "2026-12-01"))
		if want := `[{"id":2,"as":"to"},{"id":4,"as":"set.about"},{"id":7,"as":"access"},{"id":8,"as":"access"},{"id":9,"as":"note"}]`; js(got[0].Rows) != want {
			t.Fatalf("rows %s\nwant %s", js(got[0].Rows), want)
		}
		if js(got[1].Rows) != `[{"id":259200,"as":"gone"}]` || got[1].Decided != "1970-01-04" || got[0].Decided != "1970-01-01" {
			t.Fatalf("%s %s %s", js(got[1].Rows), got[0].Decided, got[1].Decided)
		}
	})
}
