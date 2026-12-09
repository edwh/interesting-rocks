package api_test

import (
	"testing"
	"time"

	"interestingrocks/internal/testutil"
)

func syncRow(kind, place string, present bool, at int64) map[string]any {
	m := map[string]any{"kind": kind, "placeId": place, "present": present, "at": at}
	if present {
		m["day"] = "2026-12-07"
		m["name"] = "Place " + place
		m["layer"] = "plaques"
		m["pos"] = []float64{51.50730, -0.12760}
	}
	return m
}

func TestSyncAPI(t *testing.T) {
	t.Run("SV-SYNC-10 TestSync_PushThenPullOnTwoDevices through the API: the device is stamped by the server, the other phone pulls the row [REQ-09]", func(t *testing.T) {
		h := testutil.New(t)
		a := rkAccount(h, "alice@example.org")
		b := h.NewDevice()
		h.SignIn(b, "alice@example.org")
		at := h.Clock.Now().UnixMilli() - 60000
		row := syncRow("visited", "plaques-1201", true, at)
		row["device"] = "forged-device-id" // ignored: the server stamps the caller
		res := h.Do("POST", "/v1/sync", a.Token, map[string]any{"items": []any{row}})
		if res.Status != 200 {
			t.Fatalf("%d %s", res.Status, res.Raw)
		}
		body := res.JSON()
		if body["accepted"] != float64(1) || body["serverNowMs"] != float64(h.Clock.Now().UnixMilli()) || body["more"] != false {
			t.Fatalf("push %s", res.Raw)
		}
		items := body["items"].([]any)
		if len(items) != 1 || items[0].(map[string]any)["device"] != a.ID {
			t.Fatalf("push items %s", rkJSON(items))
		}
		pulled := h.Do("POST", "/v1/sync", b.Token, map[string]any{"items": []any{}}).JSON()
		got := pulled["items"].([]any)
		if len(got) != 1 || rkJSON(got[0]) != `{"at":`+rkJSON(at)+`,"day":"2026-12-07","device":"`+a.ID+`","kind":"visited","layer":"plaques","name":"Place plaques-1201","placeId":"plaques-1201","pos":[51.5073,-0.1276],"present":true}` {
			t.Fatalf("pull %s", rkJSON(got))
		}
		again := h.Do("POST", "/v1/sync", b.Token, map[string]any{"cursor": pulled["cursor"], "items": []any{}}).JSON()
		if len(again["items"].([]any)) != 0 || again["cursor"] != pulled["cursor"] {
			t.Fatalf("second pull %s", rkJSON(again))
		}
	})

	t.Run("SV-SYNC-11 TestSync_CursorFromOtherAccountIs409 [REQ-09] [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		a := rkAccount(h, "alice@example.org")
		first := h.Do("POST", "/v1/sync", a.Token, map[string]any{"items": []any{syncRow("visited", "p-1", true, 1796644800000)}}).JSON()
		h.Clock.Advance(time.Minute)
		h.SignIn(a, "bob@example.org")
		res := h.Do("POST", "/v1/sync", a.Token, map[string]any{"cursor": first["cursor"], "items": []any{}})
		if res.Status != 409 || res.Str("error") != "cursor_mismatch" {
			t.Fatalf("%d %s", res.Status, res.Raw)
		}
		if res := h.Do("POST", "/v1/sync", a.Token, map[string]any{"items": []any{}}); res.Status != 200 || len(res.JSON()["items"].([]any)) != 0 {
			t.Fatalf("bob sees alice's rows: %s", res.Raw)
		}
	})

	t.Run("SV-SYNC-12 TestSync_FullAccount: at 50,000 rows a new row is 409 sync_full; an existing row can still change [REQ-09]", func(t *testing.T) {
		h := testutil.New(t)
		a := rkAccount(h, "alice@example.org")
		uid := h.SQLInt("SELECT id FROM users")
		h.MustExec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 50000)
			INSERT INTO sync_items(user_id, kind, place_id, present, at_ms, device_id, seq) SELECT ?, 'wishlist', 'p-' || i, 0, 1, 'x', 0 FROM n`, uid)
		res := h.Do("POST", "/v1/sync", a.Token, map[string]any{"items": []any{syncRow("visited", "p-1", true, 1796644800000)}})
		if res.Status != 409 || res.Str("error") != "sync_full" {
			t.Fatalf("new row: %d %s", res.Status, res.Raw)
		}
		res = h.Do("POST", "/v1/sync", a.Token, map[string]any{"limit": 1, "items": []any{syncRow("wishlist", "p-7", true, 1796644800000)}})
		if res.Status != 200 || res.JSON()["accepted"] != float64(1) {
			t.Fatalf("existing row: %d %s", res.Status, res.Raw)
		}
	})

	t.Run("SV-SYNC-13 bad requests: too many items, a limit out of range, a body that is not the shape; sync needs an account [REQ-09]", func(t *testing.T) {
		h := testutil.New(t)
		a := rkAccount(h, "alice@example.org")
		many := make([]any, 501)
		for i := range many {
			many[i] = syncRow("visited", "p-1", false, 1)
		}
		if res := h.Do("POST", "/v1/sync", a.Token, map[string]any{"items": many}); res.Status != 400 || res.Str("field") != "items" {
			t.Fatalf("501 items: %d %s", res.Status, res.Raw)
		}
		if res := h.Do("POST", "/v1/sync", a.Token, map[string]any{"limit": 501, "items": []any{}}); res.Status != 400 || res.Str("field") != "limit" {
			t.Fatalf("limit: %d %s", res.Status, res.Raw)
		}
		if res := h.Do("POST", "/v1/sync", a.Token, map[string]any{"items": "no"}); res.Status != 400 {
			t.Fatalf("items not a list: %d %s", res.Status, res.Raw)
		}
		d := h.NewDevice()
		if res := h.Do("POST", "/v1/sync", d.Token, map[string]any{"items": []any{}}); res.Status != 403 || res.Str("error") != "not_signed_in" {
			t.Fatalf("anonymous: %d %s", res.Status, res.Raw)
		}
		res := h.Do("POST", "/v1/sync", a.Token, map[string]any{"items": []any{"not an object", syncRow("visited", "p-2", true, 1796644800000)}})
		if res.Status != 200 || res.JSON()["accepted"] != float64(1) || len(res.JSON()["rejected"].([]any)) != 1 {
			t.Fatalf("a non-object row: %d %s", res.Status, res.Raw)
		}
	})
}
