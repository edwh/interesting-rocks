package syncstore

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

// The longest place name in the shipped data (nhle-1392166, 358 code points): 74 places are over 200 (review
// round 2, SL-01). A visited row carries the name as a snapshot; refusing it dropped the visit for good.
const longName = "1-12, Felton House, with Attached Walls, Fences and Pergolas, 1-8 (Including Shop), Headlam House with Attached Walls, " +
	"Fences and Pergolas, 1-43 Long Headlam, 1-81 Felton Walk with Attached Walls, Fences and Pergolas, St Lawrence Rc Church, " +
	"Spires Lane and Attached Church Hall, Byker Crescent and 1-28 Byker Crescent with Attached Walls, Fences and Pergolas"

func longRow(name string, at int64) map[string]any {
	return map[string]any{"kind": "visited", "placeId": "nhle-1392166", "present": true, "at": json.Number(itoa(at)),
		"day": "2026-12-07", "name": name, "layer": "listed", "pos": []any{json.Number("54.97"), json.Number("-1.58")}}
}

func itoa(n int64) string { b, _ := json.Marshal(n); return string(b) }

func TestLongNames(t *testing.T) {
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	t.Run("SV-SYNC-04 a place name over 200 code points is kept as its first 200, never refused; 200 and under are kept whole [REQ-09]", func(t *testing.T) {
		if n := utf8.RuneCountInString(longName); n != 358 {
			t.Fatalf("the name is %d code points", n)
		}
		row, reason := Check(longRow(longName, now.UnixMilli()-1000), now)
		if reason != "" {
			t.Fatalf("refused: %s", reason)
		}
		want := strings.TrimRight(string([]rune(longName)[:MaxNameLen]), " ")
		if row.Name != want || utf8.RuneCountInString(row.Name) > MaxNameLen {
			t.Fatalf("kept %q", row.Name)
		}
		// Code points, not bytes: 201 three-byte characters are cut to 200 whole ones.
		row, reason = Check(longRow(strings.Repeat("渡", 201), now.UnixMilli()-1000), now)
		if reason != "" || row.Name != strings.Repeat("渡", 200) {
			t.Fatalf("cut %q %s", row.Name, reason)
		}
		exact := strings.Repeat("a", 200)
		if row, reason := Check(longRow(exact, now.UnixMilli()-1000), now); reason != "" || row.Name != exact {
			t.Fatalf("200 code points: %q %s", row.Name, reason)
		}
		if _, reason := Check(longRow("Bad\x07name", now.UnixMilli()-1000), now); reason != "bad_name" {
			t.Fatalf("a control character: %q", reason)
		}

		db, user := openDB(t, now)
		res, err := Sync(context.Background(), db, now, user, "k3v9x2ab", "dev", "", 10, []map[string]any{longRow(longName, now.UnixMilli()-1000)})
		if err != nil || res.Accepted != 1 || len(res.Rejected) != 0 || len(res.Items) != 1 || res.Items[0].Name != want {
			t.Fatalf("sync: %v %+v", err, res)
		}
	})
}
