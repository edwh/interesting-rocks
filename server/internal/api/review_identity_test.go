package api_test

import (
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/review"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

// What the review pages say about a place comes from our own places data, not from what the sender's phone claimed
// (decision I-80; security review F41, F92, F94, F206, F207, F243, F244, F249, F263, F297), and the evidence they
// count is one per person, from accounts old enough to count (F51, F233, F256). Every place here is made up.

var checkedPlaces = []fixtures.PlaceRow{
	{ID: "plaques-1201", Layer: "artwork", Name: "Blue plaque, Ada Lovelace", Kind: "Plaque", Lat5: 5150730, Lon5: -12760, Detail: map[string]any{"src": "openplaques 1201"}},
	{ID: "goldsworthy-12", Layer: "artwork", Name: "Sheepfold at Rydal", Kind: "Sheepfold", Lat5: 5445123, Lon5: -299871},
}

// checkedHarness is a reviewer's server with our places database, photos and comments on.
func checkedHarness(t *testing.T, opts ...testutil.Option) (*testutil.Harness, testutil.Device) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "places.db")
	fixtures.PlacesDB(t, path, checkedPlaces, map[string]string{"old-plaque": "plaques-1201"})
	return reviewHarness(t, append([]testutil.Option{testutil.Unlimited(), testutil.WithEnv(map[string]string{
		"PLACE_PAGES_DB": path, "PHOTOS_ENABLED": "1", "COMMENTS_ENABLED": "1"})}, opts...)...)
}

func reviewPageOf(t *testing.T, h *testutil.Harness, path string) string {
	t.Helper()
	res := h.Do("GET", path, "", nil, cookie(reviewSession(t, h, owner)))
	if res.Status != 200 {
		t.Fatalf("%s: %d %s", path, res.Status, res.Raw)
	}
	return string(res.Raw)
}

func mustHave(t *testing.T, page string, want ...string) {
	t.Helper()
	for _, w := range want {
		if !strings.Contains(page, w) {
			t.Fatalf("the page lacks %q:\n%s", w, page)
		}
	}
}

func queueItem(t *testing.T, q map[string]any, placeID, part string) map[string]any {
	t.Helper()
	for _, it := range q["items"].([]any) {
		m := it.(map[string]any)
		if m["placeId"] == placeID && m["part"] == part {
			return m
		}
	}
	t.Fatalf("no %s %s in %s", placeID, part, rkJSON(q))
	return nil
}

func TestReviewPlaceIdentity(t *testing.T) {
	t.Run("SV-PLCHK-01 F92 F243 F297 with our places data the queue shows our name, layer and pin, measures the move from our pin, and warns of each thing the phone sent differently [REQ-10]", func(t *testing.T) {
		h, rv := checkedHarness(t)
		a := rkAccount(h, "a@example.org")
		// The phone claims a pin 445 m north of ours and proposes a spot 5 m from that pin: 450 m from ours.
		forged := rkRep("plaques-1201", "plaques").with("place", map[string]any{"id": "plaques-1201", "layer": "plaques", "name": "Town museum", "pos": []float64{51.5113, -0.1276}},
			"position", map[string]any{"lat": 51.51135, "lon": -0.1276, "method": "map"}, "fix", map[string]any{"lat": 51.5113, "lon": -0.1276, "accuracyM": 5})
		rkPost(t, h, a, forged, 201)
		it := queueItem(t, queueOf(t, h, rv, ""), "plaques-1201", "position")
		if it["placeName"] != "Blue plaque, Ada Lovelace" || it["layer"] != "artwork" {
			t.Fatalf("not our name and layer: %s", rkJSON(it))
		}
		if rkJSON(it["payload"]) != `{"from":[51.5073,-0.1276],"method":"map","movedM":450,"to":[51.51135,-0.1276]}` {
			t.Fatalf("the move is not measured from our pin: %s", rkJSON(it["payload"]))
		}
		if f := it["fix"].(map[string]any); f["distanceM"] != float64(445) {
			t.Fatalf("the phone's position is not measured from our pin: %s", rkJSON(f))
		}
		pc := it["placeCheck"].(map[string]any)
		if rkJSON(pc["warnings"]) != `["name","layer","pos"]` || pc["checked"] != true || pc["known"] != true || pc["offM"] != float64(445) {
			t.Fatalf("placeCheck %s", rkJSON(pc))
		}
		page := reviewPageOf(t, h, "/review")
		mustHave(t, page, "<h2>Blue plaque, Ada Lovelace (artwork)</h2>",
			`The phone called it &#34;Town museum&#34;, which is not its name in our data.`,
			"The phone put it under plaques, but our data has it under artwork.",
			"The phone showed the pin 445 m north of where our data has it.",
			"51.51135, -0.1276, 450 m north of where it is now")
	})

	t.Run("SV-PLCHK-02 F243 a place id our data does not have is flagged; one the phone describes as we do has no warning; a source id that is not ours is flagged [REQ-10]", func(t *testing.T) {
		h, rv := checkedHarness(t)
		a := rkAccount(h, "a@example.org")
		rkPost(t, h, a, rkRep("no-such-place", "artwork").with("access", "open"), 201)
		rkPost(t, h, a, rkRep("plaques-1201", "artwork").with("place", map[string]any{"id": "plaques-1201", "layer": "artwork", "name": "Blue plaque, Ada Lovelace", "pos": []float64{51.5073, -0.1276}, "src": "openplaques 1201"}, "access", "open"), 201)
		rkPost(t, h, a, rkRep("plaques-1201", "artwork").with("place", map[string]any{"id": "plaques-1201", "layer": "artwork", "name": "Blue plaque, Ada Lovelace", "pos": []float64{51.5073, -0.1276}, "src": "openplaques 99"}, "gone", true, "outcome", "not_found"), 201)
		q := queueOf(t, h, rv, "")
		if w := rkJSON(queueItem(t, q, "no-such-place", "access")["placeCheck"].(map[string]any)["warnings"]); w != `["unknown"]` {
			t.Fatalf("unknown id: %s", w)
		}
		if w := rkJSON(queueItem(t, q, "plaques-1201", "access")["placeCheck"].(map[string]any)["warnings"]); w != `[]` {
			t.Fatalf("a true description warned: %s", w)
		}
		if w := rkJSON(queueItem(t, q, "plaques-1201", "gone")["placeCheck"].(map[string]any)["warnings"]); w != `["src"]` {
			t.Fatalf("a foreign source id: %s", w)
		}
		page := reviewPageOf(t, h, "/review")
		mustHave(t, page, "This place id is not in our data, so the name and pin are as the phone sent them. Check it before you accept.",
			"The phone gave the source openplaques 99, but our data has openplaques 1201.")
		if strings.Count(page, `<p class="notice">`) != 2 {
			t.Fatalf("a warning where nothing is wrong:\n%s", page)
		}
	})

	t.Run("SV-PLCHK-03 without our places data the page says the name and pin are as the phone sent them [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t, testutil.Unlimited())
		rkPost(t, h, rkAccount(h, "a@example.org"), rkRep("plaques-1201", "plaques").with("access", "open"), 201)
		mustHave(t, reviewPageOf(t, h, "/review"), "This server has no copy of the places data, so the name and pin are as the phone sent them.")
	})

	t.Run("SV-PLCHK-04 F41 F206 F249 a photo is shown under our name for its place id, its distance from our pin, with a warning for the phone's name and pin, in the page and the JSON [REQ-10][REQ-21]", func(t *testing.T) {
		h, rv := checkedHarness(t)
		a := rkAccount(h, "a@example.org")
		uploadKey(t, h, a, 1, func(rec map[string]any) {
			rec["place"] = map[string]any{"id": "plaques-1201", "layer": "artwork", "name": "Town museum", "pos": []float64{51.6, -0.1276}}
			rec["pos"] = map[string]any{"lat": 51.60003, "lon": -0.1276, "accuracyM": 8, "from": "phone"}
		})
		res := h.Do("GET", "/v1/review/photos", rv.Token, nil)
		if res.Status != 200 {
			t.Fatalf("%d %s", res.Status, res.Raw)
		}
		p := res.JSON()["photos"].([]any)[0].(map[string]any)
		pl := p["place"].(map[string]any)
		if pl["name"] != "Blue plaque, Ada Lovelace" || rkJSON(pl["warnings"]) != `["name","pos"]` || rkJSON(pl["sent"].(map[string]any)["name"]) != `"Town museum"` {
			t.Fatalf("place %s", rkJSON(pl))
		}
		if d := p["pos"].(map[string]any)["distanceM"].(float64); d < 10300 || d > 10400 {
			t.Fatalf("the distance is not from our pin: %v", d)
		}
		page := reviewPageOf(t, h, "/review/photos")
		mustHave(t, page, "<h2>Blue plaque, Ada Lovelace (artwork)</h2>", `alt="The photo sent for Blue plaque, Ada Lovelace"`,
			`The phone called it &#34;Town museum&#34;, which is not its name in our data.`, "where our data has it.")
		if strings.Contains(page, "Taken 3 m") {
			t.Fatal("measured from the phone's pin")
		}
	})

	t.Run("SV-PLCHK-05 F94 F207 F244 a comment is shown under our name and layer for its place id, with a warning for what the writer's phone sent, in the page and the JSON [REQ-10][REQ-22]", func(t *testing.T) {
		h, rv := checkedHarness(t)
		h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
		a := rkAccount(h, "a@example.org")
		written(t, h, a, 1, "text", "Free to go in, just use the side door.", "placeId", "plaques-1201")
		res := h.Do("GET", "/v1/review/comments", rv.Token, nil)
		if res.Status != 200 {
			t.Fatalf("%d %s", res.Status, res.Raw)
		}
		pl := res.JSON()["comments"].([]any)[0].(map[string]any)["place"].(map[string]any)
		if pl["name"] != "Blue plaque, Ada Lovelace" || pl["layer"] != "artwork" || rkJSON(pl["warnings"]) != `["name","layer","pos"]` {
			t.Fatalf("place %s", rkJSON(pl))
		}
		page := reviewPageOf(t, h, "/review/comments")
		mustHave(t, page, "<h2>Blue plaque, Ada Lovelace (artwork)</h2>", "on Blue plaque, Ada Lovelace.",
			`The phone called it &#34;Sheepfold at Rydal&#34;, which is not its name in our data.`, "The phone put it under goldsworthy, but our data has it under artwork.")
	})

	t.Run("SV-PLCHK-06 F263 found-it positions are measured from our pin, never from the pin a queued report claims [REQ-10]", func(t *testing.T) {
		anyAge(t)
		h, _ := checkedHarness(t)
		honest := rkAccount(h, "b@example.org")
		rkPost(t, h, honest, rkRep("plaques-1201", "artwork").with("fix", map[string]any{"lat": 51.50731, "lon": -0.1276, "accuracyM": 5}), 201)
		// A gone report (first in the queue) that claims a pin 300 m south-west.
		rkPost(t, h, rkAccount(h, "a@example.org"), rkRep("plaques-1201", "artwork").with("place", map[string]any{"id": "plaques-1201", "layer": "artwork", "name": "Blue plaque, Ada Lovelace", "pos": []float64{51.5054, -0.1306}},
			"outcome", "not_found", "gone", true), 201)
		mustHave(t, reviewPageOf(t, h, "/review"), "Of the people who found it, 1 sent their position. Allowing for accuracy, 1 of them stood within 30 m of the pin.")
	})

	t.Run("SV-FIX-21 F263 without our places data found-it positions are measured from the middle of the pins their own reports showed, not from one queued report's [REQ-10]", func(t *testing.T) {
		anyAge(t)
		h, _ := reviewHarness(t, testutil.Unlimited())
		for i, n := range []string{"b", "c", "d"} {
			rkPost(t, h, rkAccount(h, n+"@example.org"), rkRep("plaques-1201", "plaques").with("fix", map[string]any{"lat": 51.50731 + float64(i)*0.00001, "lon": -0.1276, "accuracyM": 5}), 201)
		}
		rkPost(t, h, rkAccount(h, "a@example.org"), rkRep("plaques-1201", "plaques").with("place", map[string]any{"id": "plaques-1201", "layer": "plaques", "name": "Place plaques-1201", "pos": []float64{51.5054, -0.1306}},
			"outcome", "not_found", "gone", true), 201)
		mustHave(t, reviewPageOf(t, h, "/review"), "Of the people who found it, 3 sent their position. Allowing for accuracy, 3 of them stood within 30 m of the pin.")
	})
}

func TestReviewEvidencePerPerson(t *testing.T) {
	t.Run("SV-FIX-20 F51 F256 a place's found-it positions count each account once (its newest), and not accounts under 48 hours old unless they are reviewers [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t, testutil.Unlimited())
		old := rkAccount(h, "old@example.org")
		// Twenty finds by one account, all 200 m north of the pin.
		for i := range 20 {
			rkPost(t, h, old, rkRep("plaques-1201", "plaques").with("day", fmt.Sprintf("2026-11-%02d", i+1), "fix", map[string]any{"lat": 51.5091, "lon": -0.1276, "accuracyM": 5}), 201)
		}
		h.Clock.Advance(49 * time.Hour)
		fresh := rkAccount(h, "fresh@example.org")
		rkPost(t, h, fresh, rkRep("plaques-1201", "plaques").with("fix", map[string]any{"lat": 51.5091, "lon": -0.1276, "accuracyM": 5}, "note", "Moss."), 201)
		page := reviewPageOf(t, h, "/review")
		mustHave(t, page, "Of the people who found it, 1 sent their position. Allowing for accuracy, 0 of them stood within 30 m of the pin.")
		// The reviewer's own account counts at once.
		rkPost(t, h, rkAccount(h, owner), rkRep("plaques-1201", "plaques").with("fix", map[string]any{"lat": 51.5073, "lon": -0.1276, "accuracyM": 5}), 201)
		mustHave(t, reviewPageOf(t, h, "/review"), "Of the people who found it, 2 sent their position. Allowing for accuracy, 1 of them stood within 30 m of the pin.")
	})

	t.Run("SV-FIX-22 F250 at most the newest 200 accounts' positions are read for a place, once for each place id whatever the layer [REQ-10]", func(t *testing.T) {
		anyAge(t)
		h, _ := reviewHarness(t, testutil.Unlimited())
		a := rkAccount(h, "a@example.org")
		rkPost(t, h, a, rkRep("plaques-1201", "plaques").with("note", "Moss.", "fix", map[string]any{"lat": 51.5073, "lon": -0.1276, "accuracyM": 5}), 201)
		seq := h.SQLInt(`SELECT seq FROM reports`)
		now := h.Clock.Now().Unix()
		h.MustExec(`INSERT INTO users(email, created_at, sync_id) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300)
			SELECT printf('f%d@example.org', i), ?, printf('f%07d', i) FROM n`, now-86400*30)
		h.MustExec(`INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, condition, access, gone, needs, body, body_hash, flags, status, created_at)
			SELECT printf('01a25518-8500-7c3a-9d4e-%012x', 5000 + u.id), u.id, t.place_id, 'layer-' || (u.id % 50), t.day, 'found', t.band, t.condition, t.access, t.gone, t.needs,
			  replace(t.body, '"note":"Moss."', '"note":"x"'), t.body_hash, t.flags, 'active', t.created_at
			FROM users u JOIN reports t ON t.seq = ? WHERE u.email LIKE 'f%@example.org'`, seq)
		mustHave(t, reviewPageOf(t, h, "/review"), "Of the people who found it, 200 sent their position.", "Only the newest 20 are listed.")
	})

	t.Run("SV-REV-30 F256 agreement counts only accounts at least 48 hours old, or reviewers [REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t, testutil.Unlimited())
		a := rkAccount(h, "a@example.org")
		rkPost(t, h, a, rkRep("x-1", "rocks").with("outcome", "not_found", "gone", true), 201)
		for _, n := range []string{"me+1", "me+2", "me+3"} {
			rkPost(t, h, rkAccount(h, n+"@example.org"), rkRep("x-1", "rocks").with("outcome", "not_found", "gone", true), 201)
		}
		corr := func() string {
			var out []string
			for _, it := range queueOf(t, h, rv, "")["items"].([]any) {
				out = append(out, rkJSON(it.(map[string]any)["corroboratedBy"]))
			}
			return strings.Join(out, ",")
		}
		if got := corr(); got != "0,0,0,0" {
			t.Fatalf("accounts made that minute agree: %s", got)
		}
		h.Clock.Advance(49 * time.Hour)
		if got := corr(); got != "3,3,3,3" {
			t.Fatalf("after 48 hours: %s", got)
		}
		b := rkAccount(h, "b@example.org")
		rkPost(t, h, b, rkRep("x-1", "rocks").with("outcome", "not_found", "gone", true), 201)
		// b's own item has four old accounts behind it; b, an hour old, is not one of the others' agreement.
		if got := corr(); got != "4,3,3,3,3" {
			t.Fatalf("a new account counted: %s", got)
		}
		rkPost(t, h, rkAccount(h, owner), rkRep("x-1", "rocks").with("outcome", "not_found", "gone", true), 201)
		if got := corr(); got != "5,4,4,4,4,4" {
			t.Fatalf("a reviewer's new account does not count: %s", got)
		}
	})

	t.Run("SV-REV-31 F233 reports that name another record (another source id or layer) for the same place id do not agree with it [REQ-10]", func(t *testing.T) {
		anyAge(t)
		h, rv := reviewHarness(t, testutil.Unlimited())
		for _, n := range []string{"a", "b", "c"} {
			rkPost(t, h, rkAccount(h, n+"@example.org"), rkRep("op-1", "plaques").with("outcome", "not_found", "gone", true), 201)
		}
		forged := rkRep("op-1", "plaques").with("outcome", "not_found", "gone", true,
			"place", map[string]any{"id": "op-1", "layer": "plaques", "name": "Famous plaque", "pos": []float64{51.5073, -0.1276}, "src": "openplaques 2"})
		rkPost(t, h, rkAccount(h, "d@example.org"), forged, 201)
		other := rkRep("op-1", "artwork").with("outcome", "not_found", "gone", true)
		rkPost(t, h, rkAccount(h, "e@example.org"), other, 201)
		for _, it := range queueOf(t, h, rv, "")["items"].([]any) {
			m := it.(map[string]any)
			want := float64(2)
			if m["placeSrc"] == "openplaques 2" || m["layer"] == "artwork" {
				want = 0
			}
			if m["corroboratedBy"] != want {
				t.Fatalf("%s", rkJSON(m))
			}
		}
	})

	t.Run("SV-REV-32 F14 F117 F138 one account's flood is read only up to the window, so other people's parts stay in it, and the counts stay right [REQ-10]", func(t *testing.T) {
		anyAge(t)
		h, rv := reviewHarness(t, testutil.Unlimited())
		flood := rkAccount(h, "flood@example.org")
		rkPost(t, h, flood, rkRep("x-1", "rocks").with("position", map[string]any{"lat": 51.50741, "lon": -0.12771, "method": "map"}), 201)
		seq := h.SQLInt(`SELECT seq FROM reports`)
		// 999 more of the same account at one place, older than everyone else's.
		h.MustExec(`INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, condition, access, gone, needs, body, body_hash, flags, status, created_at)
			WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 999)
			SELECT printf('01a25518-8500-7c3a-9d4e-%012x', 9000 + i), t.user_id, t.place_id, t.layer, t.day, t.outcome, t.band, t.condition, t.access, t.gone, t.needs, t.body, t.body_hash, t.flags, 'active', t.created_at - i
			FROM n JOIN reports t ON t.seq = ?`, seq)
		h.MustExec(`INSERT INTO report_parts(report_seq, part, review, created_at) SELECT seq, 'position', 'pending', created_at FROM reports WHERE seq > ?`, seq)
		h.Clock.Advance(time.Minute)
		b := rkAccount(h, "b@example.org")
		rkPost(t, h, b, rkRep("x-2", "rocks").with("access", "open"), 201)
		q := queueOf(t, h, rv, "?limit=100")
		if q["pending"] != float64(1001) || q["waiting"] != float64(1001-review.QueueWindow) {
			t.Fatalf("counts: pending %v waiting %v", q["pending"], q["waiting"])
		}
		found := false
		for q != nil {
			for _, it := range q["items"].([]any) {
				if it.(map[string]any)["placeId"] == "x-2" {
					found = true
				}
			}
			if q["next"] == nil {
				break
			}
			q = queueOf(t, h, rv, "?limit=100&cursor="+strings.ReplaceAll(q["next"].(string), ".", "%2E"))
		}
		if !found {
			t.Fatal("one account's flood pushed another person's report out of the window")
		}
		if n := queueOf(t, h, rv, "?kind=access")["waiting"]; n != float64(0) {
			t.Fatalf("waiting of a kind: %v", n)
		}
	})
}

func TestPlaceReviewOthersBounded(t *testing.T) {
	t.Run("SV-PLACE-30 F22 the other proposals shown around one are the nearest 20, without muted or sandbox senders' [REQ-23]", func(t *testing.T) {
		h, rv := placeReviewHarness(t)
		a := rkAccount(h, alice)
		b := rkAccount(h, bob)
		proposed(t, h, a, 1)
		h.Clock.Advance(time.Minute)
		proposed(t, h, b, 2, "name", "Lifeboat bell", "fix", nil, "pos", map[string]any{"lat": 54.12365, "lon": -3.23456, "method": "gps", "accuracyM": 6})
		var cols []string
		rows, err := h.DB.R.Query(`SELECT name FROM pragma_table_info('proposals') WHERE name NOT IN ('seq', 'id', 'lat5')`)
		if err != nil {
			t.Fatal(err)
		}
		for rows.Next() {
			var c string
			rows.Scan(&c)
			cols = append(cols, c)
		}
		rows.Close()
		list := strings.Join(cols, ", ")
		// 40 more of bob's, each 1.1 m further north than the last: 23 m to 67 m away.
		h.MustExec(`INSERT INTO proposals(id, lat5, `+list+`) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 40)
			SELECT printf('copy-%d', i), lat5 + i, `+list+` FROM n JOIN proposals ON id = ?`, placeID(2))
		// The nearest of all, a metre away, from a muted account.
		m := rkAccount(h, "muted@example.org")
		proposed(t, h, m, 3, "name", "Muted one", "fix", nil, "pos", map[string]any{"lat": 54.12346, "lon": -3.23456, "method": "gps", "accuracyM": 6})
		h.MustExec(`UPDATE users SET muted_at = 1 WHERE email = 'muted@example.org'`)
		var first map[string]any
		for _, x := range reviewPlaces(t, h, rv, "?limit=100")["places"].([]any) {
			if x.(map[string]any)["id"] == placeID(1) {
				first = x.(map[string]any)
			}
		}
		others := first["others"].([]any)
		if len(others) != 20 {
			t.Fatalf("%d others", len(others))
		}
		if o := others[0].(map[string]any); o["name"] != "Lifeboat bell" || o["distanceM"] != 22.0 {
			t.Fatalf("not the nearest first, or the muted one shown: %v", o)
		}
		if o := others[19].(map[string]any); o["distanceM"] != 43.0 {
			t.Fatalf("the twentieth is not the twentieth nearest: %v", o)
		}
	})
}
