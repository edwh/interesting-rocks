package api_test

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/api"
	"interestingrocks/internal/store"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

// New places, build step 2 of docs/app/design/new-places.md: proposing (E39), one's own (E40), removal (E41), the
// feature flag of E03, the limits, and who sees what.

// placeFx is core/fixtures/places/proposals.json, read as the server's tests read it.
type placeFx struct {
	NowMs     int64                      `json:"nowMs"`
	Agreement int64                      `json:"agreementVersion"`
	Base      map[string]json.RawMessage `json:"base"`
	Invalid   []struct {
		Name   string                     `json:"name"`
		Change map[string]json.RawMessage `json:"change"`
		Record json.RawMessage            `json:"record"`
		Status int                        `json:"status"`
		Error  string                     `json:"error"`
		Field  string                     `json:"field"`
		Reason string                     `json:"reason"`
	} `json:"invalid"`
}

func readPlaceFx(t *testing.T) placeFx {
	t.Helper()
	var fx placeFx
	fixtures.JSON(t, "places/proposals.json", &fx)
	return fx
}

// placesOn is a server with PLACES_ENABLED=1 (and env), its clock at the instant of the fixtures.
func placesOn(t *testing.T, opts ...testutil.Option) *testutil.Harness {
	t.Helper()
	h := testutil.New(t, append([]testutil.Option{testutil.WithEnv(map[string]string{"PLACES_ENABLED": "1"})}, opts...)...)
	h.Clock.Set(time.UnixMilli(readPlaceFx(t).NowMs))
	return h
}

// placeID is the n-th UUIDv7 made at the fixtures' instant.
func placeID(n int) string {
	ms := fmt.Sprintf("%012x", int64(1796731200000))
	return fmt.Sprintf("%s-%s-7000-8000-%012x", ms[:8], ms[8:12], n)
}

// placeRec is the fixtures' base record with the id of n and the given changes (nil removes a key).
func placeRec(t *testing.T, n int, kv ...any) map[string]any {
	t.Helper()
	fx := readPlaceFx(t)
	m := map[string]any{}
	for k, v := range fx.Base {
		var x any
		json.Unmarshal(v, &x)
		m[k] = x
	}
	m["id"] = placeID(n)
	for i := 0; i+1 < len(kv); i += 2 {
		if kv[i+1] == nil {
			delete(m, kv[i].(string))
		} else {
			m[kv[i].(string)] = kv[i+1]
		}
	}
	return m
}

func propose(h *testutil.Harness, token string, rec map[string]any) *testutil.Response {
	h.T.Helper()
	return h.Do("POST", "/v1/places", token, rec)
}

func placeOf(t *testing.T, r *testutil.Response) map[string]any {
	t.Helper()
	p, ok := r.JSON()["place"].(map[string]any)
	if !ok {
		t.Fatalf("no place in %d %s", r.Status, r.Raw)
	}
	return p
}

func myPlaces(t *testing.T, h *testutil.Harness, token string) []any {
	t.Helper()
	r := h.Do("GET", "/v1/me/places", token, nil)
	if r.Status != 200 {
		t.Fatalf("E40 %d %s", r.Status, r.Raw)
	}
	l, _ := r.JSON()["places"].([]any)
	return l
}

func TestPlaces_Migration(t *testing.T) {
	t.Run("SV-PLACE-01 migration 0006 on a database holding rows of every earlier table keeps them, and every read of the places package runs [REQ-23]", func(t *testing.T) {
		raw, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "m.db")+"?_pragma=foreign_keys(1)")
		if err != nil {
			t.Fatal(err)
		}
		defer raw.Close()
		raw.SetMaxOpenConns(1)
		now := time.Unix(1796724900, 0)
		if err := store.MigrateUpTo(raw, 5, now); err != nil {
			t.Fatal(err)
		}
		for _, s := range []string{
			"INSERT INTO meta(key, value) VALUES ('created_at', '1')",
			"INSERT INTO users(id, email, created_at, sync_id, muted_at) VALUES (1, 'a@example.org', 100, 'syncid01', NULL), (2, 'b@example.org', 100, 'syncid02', 200)",
			"INSERT INTO devices(id, token_hash, user_id, platform, created_at, last_seen_day) VALUES ('dev1', x'0102', 1, 'android', 100, 20000)",
			"INSERT INTO logins(request, link_hash, kind, device_id, email, created_at, expires_at, approved_at, user_id) VALUES ('req1', x'0a0b', 'app', 'dev1', 'a@example.org', 100, 1000, 120, 1)",
			"INSERT INTO deletions(id, user_id, link_hash, code_hash, created_at, expires_at) VALUES ('del1', 1, x'0c', x'0d', 100, 1000)",
			"INSERT INTO web_sessions(id_hash, user_id, created_at, expires_at, last_seen_at) VALUES (x'0e', 1, 100, 1000, 100)",
			"INSERT INTO mail_log(at, kind) VALUES (100, 'signin')",
			"INSERT INTO blocked_emails(email_hmac, created_at) VALUES (x'0f', 100)",
			"INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, body, body_hash, created_at) VALUES ('r1', 1, 'p1', 'plaques', '2026-12-01', 'found', 'at', '{}', x'00', 100)",
			"INSERT INTO report_parts(report_seq, part, created_at) VALUES (1, 'note', 100)",
			"INSERT INTO export_batches(created_at, changes, file) VALUES (100, 1, 'x.json')",
			"INSERT INTO corrections(report_seq, part, place_id, layer, place_name, kind, payload, day, decided_at, exported_in) VALUES (1, 'note', 'p1', 'plaques', 'P', 'note', '{}', '2026-12-01', 100, 1)",
			"INSERT INTO place_status(place_id, seq, body, changed_at) VALUES ('p1', 1, '{}', 100)",
			"INSERT INTO sync_items(user_id, kind, place_id, present, day, at_ms, device_id, seq) VALUES (1, 'visited', 'p1', 1, '2026-12-01', 1000, 'dev1', 1)",
			"INSERT INTO suggestions(id, user_id, name, covers, format, licence, body_hash, created_at, updated_at) VALUES ('s1', 1, 'N', 'C', 'csv', 'OGL', x'01', 100, 100)",
			`INSERT INTO photos(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, taken_day, source, credit, licence, agreement,
				agreed_at, sha256, width, height, disk_bytes, created_at) VALUES ('ph1', 1, 'key1', 'p1', 'plaques', 'P', 5150730, -12760, '2026-12-01',
				'camera', 'Ada', 'CC-BY-SA-4.0', 1, 100, x'00', 10, 10, 0, 100)`,
			"INSERT INTO photo_flags(photo_seq, device_id, reason, created_at) VALUES (1, 'dev1', 'other', 100)",
		} {
			if _, err := raw.Exec(s); err != nil {
				t.Fatalf("seed: %v\n%s", err, s)
			}
		}
		count := func() map[string]int {
			out := map[string]int{}
			rows, err := raw.Query("SELECT name FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%'")
			if err != nil {
				t.Fatal(err)
			}
			var names []string
			for rows.Next() {
				var n string
				rows.Scan(&n)
				names = append(names, n)
			}
			rows.Close()
			for _, n := range names {
				var c int
				raw.QueryRow("SELECT count(*) FROM " + n).Scan(&c)
				out[n] = c
			}
			return out
		}
		before := count()
		for tbl, n := range before {
			if n == 0 && tbl != "schema_migrations" {
				t.Errorf("table %s has no seed row", tbl)
			}
		}
		if err := store.MigrateUpTo(raw, 6, now); err != nil {
			t.Fatalf("0006: %v", err)
		}
		after := count()
		for tbl, n := range before {
			if want := n + map[bool]int{true: 1}[tbl == "schema_migrations"]; after[tbl] != want {
				t.Errorf("%s: %d rows after 0006, %d before", tbl, after[tbl], n)
			}
		}
		if _, ok := after["proposals"]; !ok {
			t.Fatal("no proposals table")
		}
		var strict int
		raw.QueryRow("SELECT strict FROM pragma_table_list WHERE name = 'proposals'").Scan(&strict)
		if strict != 1 {
			t.Error("proposals is not STRICT")
		}
		// A row in every state, then every registered read of the places package.
		for i, st := range []string{"pending", "accepted", "rejected", "expired", "taken_down"} {
			if _, err := raw.Exec(`INSERT INTO proposals(id, user_id, name, note, lat5, lon5, method, seen_day, agreement, agreed_at, body_hash, state, created_at)
				VALUES (?, 1, 'Harbour wall plaque', 'Brass plaque on the wall.', 5412345, -323456, 'map', '2026-12-08', 1, 100, x'00', ?, 100)`,
				fmt.Sprint("id", i), st); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := raw.Exec(`INSERT INTO proposals(id, user_id, name, lat5, lon5, method, seen_day, agreement, agreed_at, body_hash, state, created_at)
			VALUES ('bad', 1, 'X', 1, 1, 'map', 'd', 1, 1, x'', 'removed', 1)`); err == nil {
			t.Error("a state outside the design's list was stored")
		}
		if _, err := raw.Exec(`DELETE FROM users WHERE id = 1`); err != nil {
			t.Fatal(err)
		}
		if n := 0; raw.QueryRow("SELECT count(*) FROM proposals WHERE user_id IS NULL").Scan(&n) == nil && n != 5 {
			t.Errorf("a users row gone leaves its proposals with no user: %d", n)
		}
		qs := map[string]string{}
		for name, q := range store.RegisteredQueries() {
			if strings.HasPrefix(name, "place.") {
				qs[name] = q
			}
		}
		if len(qs) < 5 {
			t.Fatalf("only %d place queries registered", len(qs))
		}
		if errs := store.CheckQueries(raw, qs); len(errs) > 0 {
			t.Fatalf("place queries that do not run: %v", errs)
		}
	})
}

func TestPlaces_Propose(t *testing.T) {
	t.Run("SV-PLACE-02 E39 is 201 with the E40 item; a repeat is 200 with the same answer; the same id with other content, or from another account, is 409 [REQ-23]", func(t *testing.T) {
		h := placesOn(t)
		d := rkAccount(h, alice)
		r := propose(h, d.Token, placeRec(t, 1))
		if r.Status != 201 {
			t.Fatalf("propose %d %s", r.Status, r.Raw)
		}
		p := placeOf(t, r)
		want := fmt.Sprintf(`{"agreement":{"version":1},"createdDay":"2026-12-08","day":"2026-12-08","decidedDay":null,"final":null,"fix":{"accuracyM":9,"lat":54.12361,"lon":-3.23411},`+
			`"id":"%s","layer":"plaques","name":"Harbour wall plaque","note":"Brass plaque on the harbour wall, left of the steps down to the slipway.",`+
			`"placeId":"ir-%s","pos":{"lat":54.12345,"lon":-3.23456,"method":"map"},"reason":null,"state":"pending"}`, placeID(1), placeID(1))
		if got, _ := json.Marshal(p); string(got) != want {
			t.Fatalf("item\n got %s\nwant %s", got, want)
		}
		again := propose(h, d.Token, placeRec(t, 1))
		if again.Status != 200 || string(again.Raw) != string(r.Raw) {
			t.Fatalf("repeat %d %s", again.Status, again.Raw)
		}
		// Unknown fields and padding change nothing of the canonical record: still a repeat.
		padded := placeRec(t, 1, "name", "  Harbour wall plaque ", "extra", true)
		if r := propose(h, d.Token, padded); r.Status != 200 {
			t.Fatalf("the same record padded %d %s", r.Status, r.Raw)
		}
		if c := propose(h, d.Token, placeRec(t, 1, "name", "Harbour steps plaque")); c.Status != 409 || c.Str("error") != "id_conflict" {
			t.Fatalf("other content %d %s", c.Status, c.Raw)
		}
		e := rkAccount(h, bob)
		if c := propose(h, e.Token, placeRec(t, 1)); c.Status != 409 || c.Str("error") != "id_conflict" {
			t.Fatalf("same id, other account %d %s", c.Status, c.Raw)
		}
		if n := h.SQLInt("SELECT count(*) FROM proposals"); n != 1 {
			t.Fatalf("%d rows", n)
		}
		// A gps position carries its accuracy and no fix; "not sure" is a null layer.
		g := propose(h, d.Token, placeRec(t, 2, "layer", nil, "fix", nil, "name", "Old milestone",
			"pos", map[string]any{"lat": 54.2, "lon": -3.1, "method": "gps", "accuracyM": 7}))
		if g.Status != 201 {
			t.Fatalf("gps %d %s", g.Status, g.Raw)
		}
		gp := placeOf(t, g)
		if gp["layer"] != nil || gp["fix"] != nil || fmt.Sprint(gp["pos"]) != "map[accuracyM:7 lat:54.2 lon:-3.1 method:gps]" {
			t.Fatalf("gps item %s", g.Raw)
		}
		if n := h.SQLInt("SELECT flags FROM proposals WHERE id = ?", placeID(1)); n != 0 {
			t.Fatalf("flags %d", n)
		}
	})

	t.Run("SV-PLACE-02 signed out 403 not_signed_in, no bearer 401; E03 names places beside photos; a body over 16 KB is 413 and not JSON 415 [REQ-23]", func(t *testing.T) {
		h := placesOn(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1"}))
		anon := h.NewDevice()
		if r := propose(h, anon.Token, placeRec(t, 1)); r.Status != 403 || r.Str("error") != "not_signed_in" {
			t.Fatalf("anonymous device %d %s", r.Status, r.Raw)
		}
		if r := propose(h, "", placeRec(t, 1)); r.Status != 401 {
			t.Fatalf("no bearer %d", r.Status)
		}
		for _, c := range [][2]string{{"GET", "/v1/me/places"}, {"DELETE", "/v1/places/" + placeID(1)}} {
			if r := h.Do(c[0], c[1], anon.Token, nil); r.Status != 403 {
				t.Errorf("%s %s anonymous %d", c[0], c[1], r.Status)
			}
		}
		if r := h.Do("GET", "/v1/me", anon.Token, nil); fmt.Sprint(r.JSON()["features"]) != "map[photos:true places:true]" {
			t.Fatalf("E03 with photos and places on: %s", r.Raw)
		}
		d := rkAccount(h, alice)
		big := placeRec(t, 1, "note", strings.Repeat("Brass plaque. ", 1300))
		if r := propose(h, d.Token, big); r.Status != 413 || r.Str("error") != "too_large" {
			t.Fatalf("17 KB %d %s", r.Status, r.Raw)
		}
		if r := h.Do("POST", "/v1/places", d.Token, nil, testutil.RawBody("text/plain", "{}")); r.Status != 415 {
			t.Fatalf("text/plain %d %s", r.Status, r.Raw)
		}
		only := placesOn(t)
		if r := only.Do("GET", "/v1/me", anon.Token, nil); r.Status == 200 {
			t.Fatal("a device of another server was known")
		}
		o := only.NewDevice()
		if r := only.Do("GET", "/v1/me", o.Token, nil); fmt.Sprint(r.JSON()["features"]) != "map[places:true]" {
			t.Fatalf("E03 with places alone: %s", r.Raw)
		}
	})

	t.Run("SV-PLACE-02 with PLACES_ENABLED empty every place route is 404, E03 has no places, and nothing is stored [REQ-23]", func(t *testing.T) {
		off := testutil.New(t)
		d := rkAccount(off, alice)
		if r := propose(off, d.Token, placeRec(t, 1)); r.Status != 404 || r.Str("error") != "not_found" {
			t.Fatalf("off: propose %d %s", r.Status, r.Raw)
		}
		for _, c := range [][2]string{
			{"GET", "/v1/me/places"}, {"DELETE", "/v1/places/" + placeID(1)}, {"GET", "/v1/review/places"},
			{"POST", "/v1/review/places/decisions"}, {"GET", "/review/places"}, {"POST", "/review/places/decide"},
		} {
			if r := off.Do(c[0], c[1], d.Token, nil); r.Status != 404 {
				t.Errorf("off: %s %s %d %s", c[0], c[1], r.Status, r.Raw)
			}
		}
		if r := off.Do("GET", "/v1/me", d.Token, nil); r.JSON()["features"] != nil || strings.Contains(string(r.Raw), "places") {
			t.Fatalf("off: E03 %s", r.Raw)
		}
		for _, rt := range off.Server.Routes() {
			if strings.Contains(rt.Pattern, "/places") && !strings.Contains(rt.Pattern, "/photos") {
				t.Errorf("off: route %s", rt.Pattern)
			}
		}
		if n := off.SQLInt("SELECT count(*) FROM proposals"); n != 0 {
			t.Fatalf("off: %d rows", n)
		}
	})

	t.Run("SV-PLACE-02 with PLACES_ENABLED=1 the place routes are E39 to E41, each with who may call it [REQ-23]", func(t *testing.T) {
		h := placesOn(t)
		want := map[string]api.Who{"POST /v1/places": api.Account, "GET /v1/me/places": api.Account, "DELETE /v1/places/{id}": api.Account}
		seen := 0
		for _, rt := range h.Server.Routes() {
			if !strings.HasPrefix(rt.Pattern, "POST /v1/places") && !strings.Contains(rt.Pattern, "/me/places") && !strings.HasPrefix(rt.Pattern, "DELETE /v1/places") {
				continue
			}
			seen++
			if who, ok := want[rt.Pattern]; !ok || who != rt.Who {
				t.Errorf("route %s who %v", rt.Pattern, rt.Who)
			}
		}
		if seen != len(want) {
			t.Errorf("%d place routes, want %d", seen, len(want))
		}
	})
}

func TestPlaces_Validation(t *testing.T) {
	t.Run("SV-PLACE-03 by HTTP: every invalid record of core/fixtures/places/proposals.json is answered with its status, error, field and reason, and nothing is stored [REQ-23]", func(t *testing.T) {
		// The shared fixtures are written for a server whose agreement in force is theirs and which takes no older one.
		fx := readPlaceFx(t)
		v := strconv.FormatInt(fx.Agreement, 10)
		h := placesOn(t, testutil.Unlimited(), testutil.WithEnv(map[string]string{"PLACE_AGREEMENT": v, "PLACE_AGREEMENT_MIN": v}))
		d := rkAccount(h, alice)
		for _, c := range fx.Invalid {
			body := c.Record
			if body == nil {
				m := map[string]json.RawMessage{}
				for k, v := range fx.Base {
					m[k] = v
				}
				for k, v := range c.Change {
					if string(v) == "null" {
						delete(m, k)
					} else {
						m[k] = v
					}
				}
				body, _ = json.Marshal(m)
			}
			r := h.Do("POST", "/v1/places", d.Token, []byte(body))
			if r.Status != c.Status || r.Str("error") != c.Error || r.Str("field") != c.Field || r.Str("reason") != c.Reason {
				t.Errorf("%s: %d %s", c.Name, r.Status, r.Raw)
			}
		}
		if n := h.SQLInt("SELECT count(*) FROM proposals"); n != 0 {
			t.Fatalf("%d rows", n)
		}
	})
}

func TestPlaces_Limits(t *testing.T) {
	t.Run("SV-PLACE-04 10 a day (429, Retry-After to the oldest's 24 h), 20 pending (409 place_limit pending), 500 in all (409 place_limit total) [REQ-23]", func(t *testing.T) {
		h := placesOn(t, testutil.Unlimited())
		d := rkAccount(h, alice)
		start := h.Clock.Now()
		for i := 1; i <= 10; i++ {
			r := propose(h, d.Token, placeRec(t, i, "name", fmt.Sprintf("Plaque number %d", i)))
			if r.Status != 201 {
				t.Fatalf("%d: %d %s", i, r.Status, r.Raw)
			}
			h.Clock.Advance(time.Minute)
		}
		r := propose(h, d.Token, placeRec(t, 11, "name", "Plaque number 11"))
		if r.Status != 429 || r.Str("error") != "rate_limited" || r.Header.Get("Retry-After") != fmt.Sprint(24*3600-600) {
			t.Fatalf("the 11th in a day: %d %s %s", r.Status, r.Header.Get("Retry-After"), r.Raw)
		}
		// A day later ten more; then the 21st pending is refused, its id unused.
		h.Clock.Set(start.Add(25 * time.Hour))
		for i := 11; i <= 20; i++ {
			if r := propose(h, d.Token, placeRec(t, i, "name", fmt.Sprintf("Plaque number %d", i))); r.Status != 201 {
				t.Fatalf("%d: %d %s", i, r.Status, r.Raw)
			}
		}
		h.Clock.Set(start.Add(50 * time.Hour))
		r = propose(h, d.Token, placeRec(t, 21, "name", "Plaque number 21"))
		if r.Status != 409 || r.Str("error") != "place_limit" || r.Str("reason") != "pending" {
			t.Fatalf("the 21st pending: %d %s", r.Status, r.Raw)
		}
		// Decided rows count toward the 500 held, not the 20 pending.
		h.MustExec("UPDATE proposals SET state = 'rejected'")
		for i := 0; i < 480; i++ {
			h.MustExec(`INSERT INTO proposals(id, user_id, name, note, lat5, lon5, method, seen_day, agreement, agreed_at, body_hash, state, created_at)
				SELECT ?, user_id, 'Old', 'An old proposal.', 5000000, 0, 'map', '2026-01-01', 1, 1, x'00', 'expired', 1 FROM proposals LIMIT 1`, fmt.Sprint("old-", i))
		}
		r = propose(h, d.Token, placeRec(t, 22, "name", "Plaque number 22"))
		if r.Status != 409 || r.Str("error") != "place_limit" || r.Str("reason") != "total" {
			t.Fatalf("the 501st: %d %s", r.Status, r.Raw)
		}
		// Another account is not affected.
		e := rkAccount(h, bob)
		if r := propose(h, e.Token, placeRec(t, 23)); r.Status != 201 {
			t.Fatalf("bob %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-PLACE-04 the same folded name within 25 m of one's own pending or accepted proposal is 409 place_exists; farther, another name, a rejected one or another account's is not [REQ-23]", func(t *testing.T) {
		h := placesOn(t, testutil.Unlimited())
		d := rkAccount(h, alice)
		if r := propose(h, d.Token, placeRec(t, 1)); r.Status != 201 {
			t.Fatalf("first %d %s", r.Status, r.Raw)
		}
		// 54.12345,-3.23456 moved 0.0002 degrees of latitude is about 22 m.
		near := map[string]any{"lat": 54.12365, "lon": -3.23456, "method": "map"}
		if r := propose(h, d.Token, placeRec(t, 2, "name", "HARBOUR-WALL plaque!", "pos", near)); r.Status != 409 || r.Str("error") != "place_exists" {
			t.Fatalf("same folded name 22 m away: %d %s", r.Status, r.Raw)
		}
		far := map[string]any{"lat": 54.12375, "lon": -3.23456, "method": "map"}
		if r := propose(h, d.Token, placeRec(t, 3, "pos", far)); r.Status != 201 {
			t.Fatalf("33 m away: %d %s", r.Status, r.Raw)
		}
		if r := propose(h, d.Token, placeRec(t, 4, "name", "Harbour wall bench", "pos", near)); r.Status != 201 {
			t.Fatalf("another name: %d %s", r.Status, r.Raw)
		}
		e := rkAccount(h, bob)
		if r := propose(h, e.Token, placeRec(t, 5)); r.Status != 201 {
			t.Fatalf("another account: %d %s", r.Status, r.Raw)
		}
		// Accepted with a corrected name: the corrected one counts too; once rejected the place may be proposed again.
		h.MustExec("UPDATE proposals SET state = 'accepted', final_name = 'Lifeboat plaque', final_lat5 = lat5, final_lon5 = lon5 WHERE id = ?", placeID(1))
		if r := propose(h, d.Token, placeRec(t, 6, "name", "Lifeboat Plaque", "pos", near)); r.Status != 409 || r.Str("error") != "place_exists" {
			t.Fatalf("the accepted name: %d %s", r.Status, r.Raw)
		}
		h.MustExec("UPDATE proposals SET state = 'rejected', reason = 'exists' WHERE user_id = (SELECT id FROM users WHERE email = ?)", alice)
		if r := propose(h, d.Token, placeRec(t, 7, "pos", near)); r.Status != 201 {
			t.Fatalf("after rejection: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-PLACE-04 the rate place_user: 10 at once, then one a minute (429 with Retry-After) [REQ-23]", func(t *testing.T) {
		h := placesOn(t)
		d := rkAccount(h, alice)
		for i := 1; i <= 10; i++ {
			// Invalid records count against the rate as well: the limiter runs before the body is read.
			if r := propose(h, d.Token, placeRec(t, i, "v", 2)); r.Status != 422 {
				t.Fatalf("%d: %d %s", i, r.Status, r.Raw)
			}
		}
		r := propose(h, d.Token, placeRec(t, 11))
		if r.Status != 429 || r.Str("error") != "rate_limited" || r.Header.Get("Retry-After") == "" {
			t.Fatalf("the 11th at once: %d %s", r.Status, r.Raw)
		}
		h.Clock.Advance(61 * time.Second)
		if r := propose(h, d.Token, placeRec(t, 11)); r.Status != 201 {
			t.Fatalf("a minute later: %d %s", r.Status, r.Raw)
		}
	})
}

func TestPlaces_WhoSees(t *testing.T) {
	t.Run("SV-PLACE-05 E40 lists the sender's own proposals in every state, newest first, with cursor; another account, a signed-out device and every public path see nothing of them [REQ-23][REQ-14]", func(t *testing.T) {
		h := placesOn(t, testutil.Unlimited())
		d := rkAccount(h, alice)
		states := []string{"pending", "accepted", "rejected", "expired", "taken_down"}
		for i := range states {
			if r := propose(h, d.Token, placeRec(t, i+1, "name", fmt.Sprintf("Secret plaque %d", i+1))); r.Status != 201 {
				t.Fatalf("%d: %d %s", i, r.Status, r.Raw)
			}
		}
		for i, st := range states {
			h.MustExec("UPDATE proposals SET state = ?, decided_at = ? WHERE id = ?", st, h.Clock.Now().Unix()+86400, placeID(i+1))
		}
		h.MustExec(`UPDATE proposals SET final_layer = 'museums', final_name = 'Lifeboat museum', final_lat5 = 5412400, final_lon5 = -323500
			WHERE id = ?`, placeID(2))
		h.MustExec("UPDATE proposals SET reason = 'exists' WHERE id = ?", placeID(3))
		list := myPlaces(t, h, d.Token)
		if len(list) != 5 {
			t.Fatalf("E40 lists %d", len(list))
		}
		for i, x := range list {
			p := x.(map[string]any)
			n := 5 - i
			if p["id"] != placeID(n) || p["state"] != states[n-1] || p["decidedDay"] != "2026-12-09" {
				t.Errorf("row %d: %v", i, p)
			}
		}
		acc := list[3].(map[string]any)
		if fmt.Sprint(acc["final"]) != "map[layer:museums name:Lifeboat museum pos:map[lat:54.124 lon:-3.235]]" || acc["name"] != "Secret plaque 2" {
			t.Errorf("accepted %v", acc)
		}
		if list[2].(map[string]any)["reason"] != "exists" || list[2].(map[string]any)["final"] != nil {
			t.Errorf("rejected %v", list[2])
		}
		r := h.Do("GET", "/v1/me/places?limit=2", d.Token, nil)
		page := r.JSON()
		if l := page["places"].([]any); len(l) != 2 || page["next"] == nil {
			t.Fatalf("page 1 %s", r.Raw)
		}
		r = h.Do("GET", "/v1/me/places?limit=2&cursor="+page["next"].(string), d.Token, nil)
		if l := r.JSON()["places"].([]any); len(l) != 2 || l[0].(map[string]any)["id"] != placeID(3) {
			t.Fatalf("page 2 %s", r.Raw)
		}
		for _, q := range []string{"limit=0", "limit=501", "cursor=x"} {
			if r := h.Do("GET", "/v1/me/places?"+q, d.Token, nil); r.Status != 400 {
				t.Errorf("%s: %d", q, r.Status)
			}
		}
		if r := h.Do("GET", "/v1/me/places?limit=500", d.Token, nil); r.Status != 200 {
			t.Errorf("limit=500: %d", r.Status)
		}

		e := rkAccount(h, bob)
		if l := myPlaces(t, h, e.Token); len(l) != 0 {
			t.Fatalf("bob sees %v", l)
		}
		if r := h.Do("DELETE", "/v1/places/"+placeID(1), e.Token, nil); r.Status != 404 {
			t.Fatalf("bob removes alice's: %d %s", r.Status, r.Raw)
		}
		anon := h.NewDevice()
		var public []*testutil.Response
		for _, p := range []string{
			"/v1/status?ids=ir-" + placeID(1) + ",ir-" + placeID(2), "/v1/status/changes?since=0", "/", "/privacy", "/v1/health",
			"/v1/places/ir-" + placeID(2) + "/photos", "/data/manifest.json",
		} {
			public = append(public, h.Do("GET", p, anon.Token, nil), h.Do("GET", p, e.Token, nil), h.Do("GET", p, "", nil))
		}
		for _, r := range public {
			if strings.Contains(string(r.Raw), "Secret plaque") || strings.Contains(string(r.Raw), placeID(1)) || strings.Contains(string(r.Raw), "Lifeboat") {
				t.Errorf("a public path shows a proposal: %s", r.Raw)
			}
		}
	})
}

func TestPlaces_Remove(t *testing.T) {
	t.Run("SV-PLACE-06 E41: a never-exported, not-accepted row is deleted; an accepted or exported one is released (note, fix, nearby and user gone; the place kept); a repeat is 404 (done for the phone); another's 404 [REQ-23][REQ-14]", func(t *testing.T) {
		h := placesOn(t, testutil.Unlimited())
		d := rkAccount(h, alice)
		for i := 1; i <= 4; i++ {
			if r := propose(h, d.Token, placeRec(t, i, "name", fmt.Sprintf("Plaque %d", i))); r.Status != 201 {
				t.Fatalf("%d: %d %s", i, r.Status, r.Raw)
			}
		}
		h.MustExec("INSERT INTO export_batches(created_at, changes, file) VALUES (1, 0, 'x.json')")
		h.MustExec("UPDATE proposals SET state = 'accepted', final_name = 'Plaque two', final_layer = 'plaques', final_lat5 = lat5, final_lon5 = lon5 WHERE id = ?", placeID(2))
		h.MustExec("UPDATE proposals SET state = 'taken_down', final_name = name, final_layer = layer, final_lat5 = lat5, final_lon5 = lon5, exported_in = 1 WHERE id = ?", placeID(3))
		h.MustExec("UPDATE proposals SET state = 'rejected', reason = 'exists' WHERE id = ?", placeID(4))
		e := rkAccount(h, bob)
		if r := h.Do("DELETE", "/v1/places/"+placeID(1), e.Token, nil); r.Status != 404 || r.Str("error") != "not_found" {
			t.Fatalf("another's: %d %s", r.Status, r.Raw)
		}
		for i, want := range map[int]string{1: "deleted", 2: "released", 3: "released", 4: "deleted"} {
			r := h.Do("DELETE", "/v1/places/"+placeID(i), d.Token, nil)
			if r.Status != 200 || r.Str("id") != placeID(i) || r.Str("removed") != want {
				t.Errorf("%d: %d %s", i, r.Status, r.Raw)
			}
			if again := h.Do("DELETE", "/v1/places/"+placeID(i), d.Token, nil); again.Status != 404 {
				t.Errorf("%d again: %d %s", i, again.Status, again.Raw)
			}
		}
		if n := h.SQLInt("SELECT count(*) FROM proposals"); n != 2 {
			t.Fatalf("%d rows left", n)
		}
		if n := h.SQLInt(`SELECT count(*) FROM proposals WHERE user_id IS NULL AND note IS NULL AND fix_lat5 IS NULL AND fix_lon5 IS NULL
			AND fix_acc_m IS NULL AND nearby = '[]' AND length(body_hash) = 0 AND name LIKE 'Plaque %' AND lat5 = 5412345 AND state IN ('accepted','taken_down')
			AND final_name IS NOT NULL`); n != 2 {
			t.Fatalf("released rows: %d as the design says", n)
		}
		if l := myPlaces(t, h, d.Token); len(l) != 0 {
			t.Fatalf("E40 still lists %v", l)
		}
		// A released id cannot be taken again by anyone.
		if r := propose(h, d.Token, placeRec(t, 2, "name", "Plaque 2")); r.Status != 409 || r.Str("error") != "id_conflict" {
			t.Fatalf("a released id again: %d %s", r.Status, r.Raw)
		}
		if r := h.Do("DELETE", "/v1/places/not-an-id", d.Token, nil); r.Status != 404 {
			t.Fatalf("a malformed id: %d", r.Status)
		}
	})
}

func TestPlaces_Privacy(t *testing.T) {
	t.Run("SV-PLACE-11 deleting an account deletes its unaccepted, never-exported proposals and releases accepted or exported ones; nothing left refers to the person; another account's stay [REQ-23][REQ-14]", func(t *testing.T) {
		h := placesOn(t, testutil.Unlimited())
		a := rkAccount(h, alice)
		b := rkAccount(h, bob)
		for i := 1; i <= 4; i++ {
			if r := propose(h, a.Token, placeRec(t, i, "name", fmt.Sprintf("Plaque %d", i), "note", "Seen by alice on her walk.")); r.Status != 201 {
				t.Fatalf("%d: %d %s", i, r.Status, r.Raw)
			}
		}
		if r := propose(h, b.Token, placeRec(t, 5, "name", "Plaque 5")); r.Status != 201 {
			t.Fatalf("bob: %d %s", r.Status, r.Raw)
		}
		h.MustExec("INSERT INTO export_batches(created_at, changes, file) VALUES (1, 0, 'x.json')")
		h.MustExec("UPDATE proposals SET state = 'accepted', final_name = name, final_layer = layer, final_lat5 = lat5, final_lon5 = lon5 WHERE id = ?", placeID(2))
		h.MustExec("UPDATE proposals SET state = 'taken_down', final_name = name, final_layer = layer, final_lat5 = lat5, final_lon5 = lon5, exported_in = 1 WHERE id = ?", placeID(3))
		h.MustExec("UPDATE proposals SET state = 'rejected', reason = 'rules' WHERE id = ?", placeID(4))
		uid := h.SQLInt("SELECT id FROM users WHERE email = ?", alice)
		h.Do("POST", "/v1/me/deletion", a.Token, nil)
		code, _ := deletionMail(t, h)
		res := h.Do("POST", "/v1/me/delete", a.Token, map[string]string{"code": code})
		if res.Status != 200 || strings.Contains(string(res.Raw), "place") {
			t.Fatalf("delete: %d %s", res.Status, res.Raw)
		}
		if n := h.SQLInt("SELECT count(*) FROM proposals WHERE id IN (?, ?)", placeID(1), placeID(4)); n != 0 {
			t.Fatalf("%d unaccepted rows left", n)
		}
		if n := h.SQLInt(`SELECT count(*) FROM proposals WHERE id IN (?, ?) AND user_id IS NULL AND note IS NULL AND fix_lat5 IS NULL
			AND nearby = '[]' AND length(body_hash) = 0`, placeID(2), placeID(3)); n != 2 {
			t.Fatalf("released rows: %d", n)
		}
		if n := h.SQLInt("SELECT count(*) FROM proposals WHERE user_id = ? OR decided_by = ?", uid, uid); n != 0 {
			t.Fatalf("%d rows still refer to the account", n)
		}
		if tbl := tablesHolding(t, h, "Seen by alice"); len(tbl) != 0 {
			t.Fatalf("the note is still in %v", tbl)
		}
		if l := myPlaces(t, h, b.Token); len(l) != 1 || l[0].(map[string]any)["note"] == nil {
			t.Fatalf("bob's proposal: %v", l)
		}
	})

	t.Run("SV-PLACE-12 E19 lists every own proposal as E40 gives it, note and fix included; with places off the key is there only when the account holds some [REQ-23][REQ-14]", func(t *testing.T) {
		h := placesOn(t, testutil.Unlimited())
		a := rkAccount(h, alice)
		b := rkAccount(h, bob)
		propose(h, a.Token, placeRec(t, 1))
		propose(h, a.Token, placeRec(t, 2, "name", "Old milestone", "fix", nil, "pos", map[string]any{"lat": 54.2, "lon": -3.1, "method": "gps", "accuracyM": 7}))
		propose(h, b.Token, placeRec(t, 3, "name", "Bob's plaque"))
		h.MustExec("UPDATE proposals SET state = 'rejected', reason = 'exists', decided_at = created_at WHERE id = ?", placeID(2))
		res := h.Do("GET", "/v1/me/export", a.Token, nil)
		var m map[string]any
		if res.Status != 200 || json.Unmarshal(res.Raw, &m) != nil {
			t.Fatalf("export %d", res.Status)
		}
		list, _ := m["places"].([]any)
		if len(list) != 2 {
			t.Fatalf("%d places in the export: %s", len(list), res.Raw)
		}
		own := myPlaces(t, h, a.Token)
		for i, x := range list {
			got, _ := json.Marshal(x)
			want, _ := json.Marshal(own[1-i]) // the export is oldest first, E40 newest first
			if string(got) != string(want) {
				t.Errorf("export item %d\n got %s\nwant %s", i, got, want)
			}
		}
		p1 := list[0].(map[string]any)
		if p1["note"] == nil || p1["fix"] == nil {
			t.Fatalf("note or fix missing: %v", p1)
		}
		if strings.Contains(string(res.Raw), "Bob's plaque") {
			t.Fatal("another account's proposal in the export")
		}
		if res := h.Do("GET", "/v1/me/export", b.Token, nil); !strings.Contains(string(res.Raw), `"places":[{`) {
			t.Fatalf("bob's export: %s", res.Raw)
		}
		c := rkAccount(h, "carol@example.org")
		if res := h.Do("GET", "/v1/me/export", c.Token, nil); !strings.Contains(string(res.Raw), `"places":[]`) {
			t.Fatalf("no places key while places are on: %s", res.Raw)
		}
		off := testutil.New(t)
		d := rkAccount(off, alice)
		if res := off.Do("GET", "/v1/me/export", d.Token, nil); strings.Contains(string(res.Raw), `"places"`) {
			t.Fatalf("off and none held: %s", res.Raw)
		}
	})
}
