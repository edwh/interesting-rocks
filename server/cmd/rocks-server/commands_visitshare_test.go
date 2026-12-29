package main

import (
	"bytes"
	"context"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"interestingrocks/internal/store"
	"interestingrocks/internal/testutil/fixtures"
	"interestingrocks/internal/visits"
)

func TestVisitShareCommand(t *testing.T) {
	t.Run("SV-CMD-42 visit-share makes one address for a visit with its newest photo, the photo's name and the note, and takes it down again; anything else is refused [REQ-22]", func(t *testing.T) {
		env := testEnv(t, "2026-12-28T12:00:00Z", nil)
		places := filepath.Join(t.TempDir(), "places.db")
		fixtures.PlacesDB(t, places, []fixtures.PlaceRow{{ID: "stone-1", Layer: "milestones", Name: "Milestone, A99", Kind: "Milestone", Lat5: 5400000, Lon5: -250000}}, map[string]string{"stone-old": "stone-1"})
		var out, errb bytes.Buffer
		do := func(args ...string) int {
			out.Reset()
			errb.Reset()
			return run(context.Background(), append([]string{"visit-share"}, args...), envOf(env), &out, &errb)
		}
		if code := do("make", "1"); code != 1 || !strings.Contains(errb.String(), "no database") {
			t.Fatalf("no database yet: %d %s", code, errb.String())
		}
		if code := run(context.Background(), []string{"migrate"}, envOf(env), &out, &errb); code != 0 {
			t.Fatalf("migrate: %d %s", code, errb.String())
		}
		if code := do("make", "1"); code != 2 || !strings.Contains(errb.String(), "PLACE_PAGES_DB") {
			t.Fatalf("no places: %d %s", code, errb.String())
		}
		env["PLACE_PAGES_DB"] = places
		db, err := store.OpenWriter(filepath.Join(env["STATE_DIR"], "rocks.db"))
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		for _, q := range []string{
			`INSERT INTO users(id, email, created_at, sync_id) VALUES (1, 'a@example.test', 1, 'AAAAAAAA')`,
			`INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, body, body_hash, created_at) VALUES
				('a', 1, 'stone-old', 'milestones', '2026-12-20', 'found', 'at', '{"note":"By the gate."}', x'00', 1), ('b', 1, 'stone-1', 'milestones', '2026-12-21', 'not_found', 'at', '{}', x'00', 1),
				('c', 1, 'nowhere', 'milestones', '2026-12-22', 'found', 'at', '{}', x'00', 1), ('d', 1, 'stone-1', 'milestones', '2026-12-23', 'found', 'at', '{}', x'00', 1)`,
			`INSERT INTO photos(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, report_id, taken_day, source, credit, licence, agreement, agreed_at, sha256, width, height, disk_bytes, state, created_at) VALUES
				('p1', 1, 'k1', 'stone-old', 'milestones', 'M', 0, 0, 'a', '2026-12-20', 'camera', 'Ada L.', 'CC-BY-SA-4.0', 1, 1, x'01', 1, 1, 1, 'pending', 1),
				('p2', 1, 'k2', 'stone-old', 'milestones', 'M', 0, 0, 'a', '2026-12-20', 'camera', 'Ada L.', 'CC-BY-SA-4.0', 1, 1, x'02', 1, 1, 1, 'accepted', 2),
				('p3', 1, 'k3', 'stone-old', 'milestones', 'M', 0, 0, 'a', '2026-12-20', 'camera', 'Ada L.', 'CC-BY-SA-4.0', 1, 1, x'03', 1, 1, 0, 'rejected', 3)`,
		} {
			if _, err := db.Exec(q); err != nil {
				t.Fatal(err)
			}
		}
		if code := do("make", "1"); code != 0 {
			t.Fatalf("make: %d %s", code, errb.String())
		}
		address := strings.TrimSpace(out.String())
		m := regexp.MustCompile(`^https?://[^/]+/visit/([A-Za-z0-9_-]{22})$`).FindStringSubmatch(address)
		if m == nil {
			t.Fatalf("not an address: %q", address)
		}
		var row string
		if err := db.QueryRow(`SELECT place_id || '|' || day || '|' || photo_id || '|' || credit || '|' || words || '|' || report_id FROM visit_shares WHERE key = ?`, m[1]).Scan(&row); err != nil || row != "stone-1|2026-12-20|p2|Ada L.|By the gate.|a" {
			t.Fatalf("%q %v", row, err)
		}
		if code := do("make", "1"); code != 0 || strings.TrimSpace(out.String()) != address {
			t.Errorf("again: %d %s", code, out.String())
		}
		// The person withdraws the report, then removes the photo: the note goes with the one and the name with the other.
		sdb := &store.DB{W: db, R: db}
		shown := func() visits.Share {
			t.Helper()
			v, err := visits.ByKey(context.Background(), sdb, m[1])
			if err != nil {
				t.Fatal(err)
			}
			return v
		}
		if v := shown(); v.Words != "By the gate." || v.Credit != "Ada L." {
			t.Fatalf("as made: %q %q", v.Words, v.Credit)
		}
		if _, err := db.Exec(`UPDATE reports SET status = 'withdrawn', withdrawn_at = 2 WHERE id = 'a'`); err != nil {
			t.Fatal(err)
		}
		if v := shown(); v.Words != "" || v.Credit != "Ada L." {
			t.Errorf("report withdrawn: %q %q", v.Words, v.Credit)
		}
		if _, err := db.Exec(`UPDATE photos SET state = 'removed' WHERE id = 'p2'`); err != nil {
			t.Fatal(err)
		}
		if v := shown(); v.Words != "" || v.Credit != "" {
			t.Errorf("photo removed too: %q %q", v.Words, v.Credit)
		}
		if _, err := db.Exec(`UPDATE reports SET status = 'active', withdrawn_at = NULL WHERE id = 'a'`); err != nil {
			t.Fatal(err)
		}
		if code := do("make", "4"); code != 0 || strings.TrimSpace(out.String()) == address {
			t.Errorf("a visit with no photo and no note: %d %s %s", code, out.String(), errb.String())
		}
		for _, bad := range []string{"2", "3", "99"} { // not found there, no such place, no such report
			if code := do("make", bad); code != 1 {
				t.Errorf("report %s: exit %d %s", bad, code, out.String())
			}
		}
		if code := do("remove", m[1]); code != 0 {
			t.Errorf("remove: %d %s", code, errb.String())
		}
		if code := do("remove", m[1]); code != 1 {
			t.Errorf("remove again: exit %d", code)
		}
		for _, bad := range [][]string{{}, {"make"}, {"make", "x"}, {"show", "1"}} {
			if code := do(bad...); code != 2 {
				t.Errorf("%v: exit %d", bad, code)
			}
		}
	})
}
