package syncstore

import (
	"bytes"
	"context"
	"encoding/json"
	"path/filepath"
	"reflect"
	"sort"
	"testing"
	"time"

	"interestingrocks/internal/store"
	"interestingrocks/internal/testutil/fixtures"
)

func TestMerge(t *testing.T) {
	t.Run("SV-SYNC-01 the merge rule gives every row of sync-cases.json its expected outcome and winner [REQ-09]", func(t *testing.T) {
		var cases []struct {
			Name     string `json:"name"`
			Stored   *Stamp `json:"stored"`
			Incoming Stamp  `json:"incoming"`
			Expect   string `json:"expect"`
			Winner   *Stamp `json:"winner"`
		}
		fixtures.JSON(t, "reports/sync-cases.json", &cases)
		if len(cases) < 20 {
			t.Fatalf("only %d cases", len(cases))
		}
		for _, c := range cases {
			got := Merge(c.Stored, c.Incoming)
			if got != c.Expect {
				t.Errorf("%s: %s, want %s", c.Name, got, c.Expect)
			}
			if c.Expect == Lost && (c.Winner == nil || *c.Winner != *c.Stored) {
				t.Errorf("%s: the winner reported would be %+v, fixture says %+v", c.Name, c.Stored, c.Winner)
			}
		}
	})
}

type wireRow struct {
	Kind    string `json:"kind"`
	PlaceID string `json:"placeId"`
	Present bool   `json:"present"`
	At      int64  `json:"at"`
	Device  string `json:"device"`
}

func openDB(t *testing.T, now time.Time) (*store.DB, int64) {
	db, err := store.Open(filepath.Join(t.TempDir(), "rocks.db"), store.Options{Now: func() time.Time { return now }})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if _, err := db.W.Exec(`INSERT INTO users(email, created_at, sync_id) VALUES ('a@example.org', 1, 'k3v9x2ab')`); err != nil {
		t.Fatal(err)
	}
	return db, 1
}

func decodeItems(t *testing.T, raw json.RawMessage) []map[string]any {
	var list []json.RawMessage
	if err := json.Unmarshal(raw, &list); err != nil {
		t.Fatal(err)
	}
	out := []map[string]any{}
	for _, r := range list {
		d := json.NewDecoder(bytes.NewReader(r))
		d.UseNumber()
		var m map[string]any
		if err := d.Decode(&m); err != nil {
			t.Fatal(err)
		}
		out = append(out, m)
	}
	return out
}

func asWire(t *testing.T, v any) []wireRow {
	raw, _ := json.Marshal(v)
	var out []wireRow
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	if out == nil {
		out = []wireRow{}
	}
	return out
}

func TestScenarios(t *testing.T) {
	var f struct {
		ServerNowMs int64             `json:"serverNowMs"`
		Devices     map[string]string `json:"devices"`
		Scenarios   []struct {
			Name  string `json:"name"`
			Steps []struct {
				Device string          `json:"device"`
				Items  json.RawMessage `json:"items"`
				Limit  int             `json:"limit"`
				Cursor string          `json:"cursor"`
				Expect struct {
					Accepted int             `json:"accepted"`
					Lost     json.RawMessage `json:"lost"`
					Rejected json.RawMessage `json:"rejected"`
					More     bool            `json:"more"`
					Returned []wireRow       `json:"returned"`
				} `json:"expect"`
			} `json:"steps"`
			Final []wireRow `json:"final"`
		} `json:"scenarios"`
	}
	fixtures.JSON(t, "reports/sync-scenarios.json", &f)
	t.Run("SV-SYNC-02 every multi-device scenario of sync-scenarios.json (TestSync_PushThenPullOnTwoDevices, LaterWriterWins, TieBreakOnDevice, DeletionIsRemembered, ResurrectOnlyByLaterWrite, ReplayIsNoOp, WeeksOfflineBothPhones, FirstSyncAfterSignInMergesLocalRows, FutureAtRejected, PagesWithMore) [REQ-09]", func(t *testing.T) {
		if len(f.Scenarios) < 10 {
			t.Fatalf("only %d scenarios", len(f.Scenarios))
		}
		now := time.UnixMilli(f.ServerNowMs).UTC()
		for _, sc := range f.Scenarios {
			db, user := openDB(t, now)
			cursors := map[string]string{}
			for i, st := range sc.Steps {
				if st.Cursor == "none" {
					cursors[st.Device] = ""
				}
				limit := st.Limit
				if limit == 0 {
					limit = DefaultLimit
				}
				res, err := Sync(context.Background(), db, now, user, "k3v9x2ab", f.Devices[st.Device], cursors[st.Device], limit, decodeItems(t, st.Items))
				if err != nil {
					t.Fatalf("%s step %d: %v", sc.Name, i, err)
				}
				cursors[st.Device] = res.Cursor
				if res.Accepted != st.Expect.Accepted || res.More != st.Expect.More {
					t.Errorf("%s step %d: accepted %d more %v, want %d %v", sc.Name, i, res.Accepted, res.More, st.Expect.Accepted, st.Expect.More)
				}
				for _, pair := range [][2]any{{res.Lost, st.Expect.Lost}, {res.Rejected, st.Expect.Rejected}} {
					var got, want any
					raw, _ := json.Marshal(pair[0])
					json.Unmarshal(raw, &got)
					json.Unmarshal(pair[1].(json.RawMessage), &want)
					if want == nil {
						want = []any{}
					}
					if !reflect.DeepEqual(got, want) {
						t.Errorf("%s step %d: got %s, want %s", sc.Name, i, raw, pair[1])
					}
				}
				if got := asWire(t, res.Items); !reflect.DeepEqual(got, st.Expect.Returned) && !(len(got) == 0 && len(st.Expect.Returned) == 0) {
					t.Errorf("%s step %d: returned %+v, want %+v", sc.Name, i, got, st.Expect.Returned)
				}
			}
			all, err := Sync(context.Background(), db, now, user, "k3v9x2ab", "zzzz", "", MaxLimit, nil)
			if err != nil {
				t.Fatal(err)
			}
			final := asWire(t, all.Items)
			sort.Slice(final, func(i, j int) bool {
				if final[i].Kind != final[j].Kind {
					return final[i].Kind < final[j].Kind
				}
				return final[i].PlaceID < final[j].PlaceID
			})
			if !reflect.DeepEqual(final, sc.Final) {
				t.Errorf("%s final %+v, want %+v", sc.Name, final, sc.Final)
			}
		}
	})

	t.Run("SV-SYNC-03 a cursor from another account, or ahead of the counter, is a cursor mismatch [REQ-09]", func(t *testing.T) {
		now := time.UnixMilli(f.ServerNowMs)
		db, user := openDB(t, now)
		for _, c := range []string{"otherid1.0", "k3v9x2ab.99", "k3v9x2ab", "k3v9x2ab.-1"} {
			if _, err := Sync(context.Background(), db, now, user, "k3v9x2ab", "dev", c, 10, nil); err != ErrCursorMismatch {
				t.Errorf("%q: %v", c, err)
			}
		}
	})
}
