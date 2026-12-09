package syncstore

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"
)

// D-API-27: an account holds at most 50,000 rows; a push that would add more is 409 sync_full, and rows that
// already exist can still be updated (review round 2, SL-04: a mixed batch rolled back its updates too).
func TestSync_FullAccount_MixedBatchAppliesUpdates(t *testing.T) {
	t.Run("SV-SYNC-05 at the cap a batch with updates and new rows applies the updates and the new rows that fit, then answers sync_full; the same batch again changes nothing more [REQ-09]", func(t *testing.T) {
		now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
		db, user := openDB(t, now)
		if _, err := db.W.Exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
			INSERT INTO sync_items(user_id, kind, place_id, present, day, at_ms, device_id, name, layer, lat5, lon5, seq)
			SELECT ?, 'visited', 'fill-' || i, 1, '2026-12-01', 1, 'x', 'Fill', 'plaques', 5150000, -10000, 0 FROM n`, MaxRows-1, user); err != nil {
			t.Fatal(err)
		}
		at := json.Number("1796731100000")
		gone := map[string]any{"kind": "visited", "placeId": "fill-5", "present": false, "at": at}
		row := func(id string) map[string]any {
			return map[string]any{"kind": "visited", "placeId": id, "present": true, "at": at, "day": "2026-12-07",
				"name": "New " + id, "layer": "plaques", "pos": []any{json.Number("51.5"), json.Number("-0.1")}}
		}
		batch := []map[string]any{row("new-1"), gone, row("new-2"), row("new-3")}
		count := func(q string) int {
			var n int
			if err := db.R.QueryRow(q).Scan(&n); err != nil {
				t.Fatal(err)
			}
			return n
		}
		_, err := Sync(context.Background(), db, now, user, "k3v9x2ab", "dev", "", 10, batch)
		if !errors.Is(err, ErrFull) {
			t.Fatalf("err %v, want ErrFull", err)
		}
		if count(`SELECT present FROM sync_items WHERE place_id = 'fill-5'`) != 0 {
			t.Fatal("the update of an existing row was not applied")
		}
		if count(`SELECT count(*) FROM sync_items WHERE place_id = 'new-1'`) != 1 {
			t.Fatal("the new row that fits under the cap was not kept")
		}
		if count(`SELECT count(*) FROM sync_items WHERE place_id IN ('new-2', 'new-3')`) != 0 {
			t.Fatal("rows past the cap were kept")
		}
		if n := count(`SELECT count(*) FROM sync_items`); n != MaxRows {
			t.Fatalf("%d rows", n)
		}
		top := count(`SELECT value FROM counters WHERE name = 'sync'`)
		// The client keeps the rows and sends the batch again: nothing more changes, and it is still sync_full.
		if _, err := Sync(context.Background(), db, now, user, "k3v9x2ab", "dev", "", 10, batch); !errors.Is(err, ErrFull) {
			t.Fatalf("again: %v", err)
		}
		if count(`SELECT value FROM counters WHERE name = 'sync'`) != top {
			t.Fatal("the second push changed rows")
		}
		// Only updates: answered as usual.
		res, err := Sync(context.Background(), db, now, user, "k3v9x2ab", "dev", "", 10, []map[string]any{gone, row("new-1")})
		if err != nil || res.Accepted != 2 {
			t.Fatalf("updates only: %v %+v", err, res)
		}
	})
}
