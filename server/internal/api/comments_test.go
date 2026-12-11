package api_test

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/api"
	"interestingrocks/internal/review"
	"interestingrocks/internal/store"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

// Comments on a place, build step 2 of docs/app/design/comments.md (section 4): writing (E45), a place's accepted
// comments (E46), one's own (E47), removal (E48), reports (E49), the feature flag of E03, the limits, and who sees
// what.

// commentFx is core/fixtures/comments/records.json, read as the server's tests read it.
type commentFx struct {
	NowMs int64                      `json:"nowMs"`
	Base  map[string]json.RawMessage `json:"base"`
	Valid []struct {
		Name   string                     `json:"name"`
		Change map[string]json.RawMessage `json:"change"`
		Flags  []string                   `json:"flags"`
	} `json:"valid"`
	Invalid []struct {
		Name   string                     `json:"name"`
		Change map[string]json.RawMessage `json:"change"`
		Record json.RawMessage            `json:"record"`
		Status int                        `json:"status"`
		Error  string                     `json:"error"`
		Field  string                     `json:"field"`
		Reason string                     `json:"reason"`
	} `json:"invalid"`
}

func readCommentFx(t *testing.T) commentFx {
	t.Helper()
	var fx commentFx
	fixtures.JSON(t, "comments/records.json", &fx)
	return fx
}

func (fx commentFx) build(record json.RawMessage, change map[string]json.RawMessage) []byte {
	if record != nil {
		return record
	}
	m := map[string]json.RawMessage{}
	for k, v := range fx.Base {
		m[k] = v
	}
	for k, v := range change {
		if string(v) == "null" {
			delete(m, k)
		} else {
			m[k] = v
		}
	}
	b, _ := json.Marshal(m)
	return b
}

// commentsOn is a server with COMMENTS_ENABLED=1 (and env), its clock at the instant of the fixtures.
func commentsOn(t *testing.T, opts ...testutil.Option) *testutil.Harness {
	t.Helper()
	h := testutil.New(t, append([]testutil.Option{testutil.WithEnv(map[string]string{"COMMENTS_ENABLED": "1"})}, opts...)...)
	h.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
	return h
}

// commentID is the n-th UUIDv7 made at the fixtures' instant.
func commentID(n int) string {
	ms := fmt.Sprintf("%012x", int64(1796731200000))
	return fmt.Sprintf("%s-%s-7000-8000-%012x", ms[:8], ms[8:12], n)
}

// commentRec is the fixtures' base record with the id of n and the given changes (nil removes a key). "placeId"
// sets place.id alone.
func commentRec(t *testing.T, n int, kv ...any) map[string]any {
	t.Helper()
	fx := readCommentFx(t)
	m := map[string]any{}
	for k, v := range fx.Base {
		var x any
		json.Unmarshal(v, &x)
		m[k] = x
	}
	m["id"] = commentID(n)
	for i := 0; i+1 < len(kv); i += 2 {
		k := kv[i].(string)
		switch {
		case k == "placeId":
			p := m["place"].(map[string]any)
			p["id"] = kv[i+1]
		case kv[i+1] == nil:
			delete(m, k)
		default:
			m[k] = kv[i+1]
		}
	}
	return m
}

func postComment(h *testutil.Harness, token string, rec map[string]any) *testutil.Response {
	h.T.Helper()
	return h.Do("POST", "/v1/comments", token, rec)
}

func commentOf(t *testing.T, r *testutil.Response) map[string]any {
	t.Helper()
	c, ok := r.JSON()["comment"].(map[string]any)
	if !ok {
		t.Fatalf("no comment in %d %s", r.Status, r.Raw)
	}
	return c
}

func myComments(t *testing.T, h *testutil.Harness, token string) []any {
	t.Helper()
	r := h.Do("GET", "/v1/me/comments", token, nil)
	if r.Status != 200 {
		t.Fatalf("E47 %d %s", r.Status, r.Raw)
	}
	l, _ := r.JSON()["comments"].([]any)
	return l
}

func placeComments(t *testing.T, h *testutil.Harness, token, place string) map[string]any {
	t.Helper()
	r := h.Do("GET", "/v1/places/"+place+"/comments", token, nil)
	if r.Status != 200 {
		t.Fatalf("E46 %d %s", r.Status, r.Raw)
	}
	return r.JSON()
}

// shown is the texts E46 gives for a place, in its order.
func shown(t *testing.T, h *testutil.Harness, token, place string) []string {
	t.Helper()
	var out []string
	l, _ := placeComments(t, h, token, place)["comments"].([]any)
	for _, x := range l {
		out = append(out, x.(map[string]any)["text"].(string))
	}
	return out
}

// seedComments inserts n comments of an account directly, in a state, on a place.
func seedComments(h *testutil.Harness, email, place, state string, n int) {
	h.T.Helper()
	uid := h.SQLInt("SELECT id FROM users WHERE email = ?", email)
	for i := 0; i < n; i++ {
		k := fmt.Sprintf("seed%s%s%d_%d", state, place, h.SQLInt("SELECT count(*) FROM comments"), i)
		h.MustExec(`INSERT INTO comments(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, day, body, credit, licence,
			agreement, agreed_at, body_hash, state, created_at) VALUES (?, ?, ?, ?, 'goldsworthy', 'P', 5445123, -299871, '2026-12-01',
			?, 'Jo', 'CC-BY-SA-4.0', 1, 100, x'00', ?, 1)`, "seed-"+k, uid, k, place, "Seeded comment "+k, state)
	}
}

// commentRoutes are E45 to E52 as method and path, for the tests of the switch.
var commentRoutes = [][2]string{
	{"POST", "/v1/comments"}, {"GET", "/v1/places/goldsworthy-12/comments"}, {"GET", "/v1/me/comments"},
	{"DELETE", "/v1/comments/" + commentID(1)}, {"POST", "/v1/comments/AAAAAAAAAAAAAAAAAAAAAA/flags"},
	{"GET", "/v1/review/comments"}, {"GET", "/v1/review/comment-flags"}, {"POST", "/v1/review/comments/decisions"},
	{"GET", "/review/comments"}, {"GET", "/review/comments?tab=reported"}, {"POST", "/review/comments/decide"},
}

func TestComments_Migration(t *testing.T) {
	t.Run("SV-COMMENT-01 migration 0007 on a database holding rows of every earlier table keeps them, and every read of the comments package runs [REQ-22]", func(t *testing.T) {
		raw, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "m.db")+"?_pragma=foreign_keys(1)")
		if err != nil {
			t.Fatal(err)
		}
		defer raw.Close()
		raw.SetMaxOpenConns(1)
		now := time.Unix(1796724900, 0)
		if err := store.MigrateUpTo(raw, 6, now); err != nil {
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
			`INSERT INTO proposals(id, user_id, name, note, lat5, lon5, method, seen_day, agreement, agreed_at, body_hash, created_at)
				VALUES ('pr1', 1, 'Harbour wall plaque', 'Brass plaque on the wall.', 5412345, -323456, 'map', '2026-12-08', 1, 100, x'00', 100)`,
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
		if err := store.MigrateUpTo(raw, 7, now); err != nil {
			t.Fatalf("0007: %v", err)
		}
		after := count()
		for tbl, n := range before {
			if want := n + map[bool]int{true: 1}[tbl == "schema_migrations"]; after[tbl] != want {
				t.Errorf("%s: %d rows after 0007, %d before", tbl, after[tbl], n)
			}
		}
		for _, tbl := range []string{"comments", "comment_flags"} {
			if _, ok := after[tbl]; !ok {
				t.Fatalf("no %s table", tbl)
			}
			var strict int
			raw.QueryRow("SELECT strict FROM pragma_table_list WHERE name = ?", tbl).Scan(&strict)
			if strict != 1 {
				t.Errorf("%s is not STRICT", tbl)
			}
		}
		// A row in every state, a report of one, then every registered read of the comments package.
		for i, st := range []string{"pending", "accepted", "rejected", "removed", "taken_down", "expired"} {
			if _, err := raw.Exec(`INSERT INTO comments(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, day, body, credit,
				licence, agreement, agreed_at, body_hash, state, created_at) VALUES (?, 1, ?, 'p1', 'plaques', 'P', 5150730, -12760, '2026-12-08',
				'Moss on the north side.', 'Ada', 'CC-BY-SA-4.0', 1, 100, x'00', ?, 100)`, fmt.Sprint("id", i), fmt.Sprint("key", i), st); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := raw.Exec("INSERT INTO comment_flags(comment_seq, device_id, reason, created_at) VALUES (2, 'dev1', 'spam', 100)"); err != nil {
			t.Fatal(err)
		}
		for _, bad := range []string{
			`INSERT INTO comments(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, day, body, credit, licence, agreement,
				agreed_at, body_hash, state, created_at) VALUES ('x', 1, 'kx', 'p1', 'l', 'P', 1, 1, 'd', 'b', 'c', 'CC-BY-SA-4.0', 1, 1, x'', 'deleted', 1)`,
			`INSERT INTO comments(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, day, body, credit, licence, agreement,
				agreed_at, body_hash, created_at) VALUES ('y', 1, 'ky', 'p1', 'l', 'P', 1, 1, 'd', 'b', 'c', 'CC-BY-4.0', 1, 1, x'', 1)`,
			`INSERT INTO comments(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, day, body, credit, licence, agreement,
				agreed_at, body_hash, created_at) VALUES ('id0', 1, 'kz', 'p1', 'l', 'P', 1, 1, 'd', 'b', 'c', 'CC-BY-SA-4.0', 1, 1, x'', 1)`,
			"INSERT INTO comment_flags(comment_seq, device_id, reason, created_at) VALUES (2, 'dev1', 'other', 100)",
			"INSERT INTO comment_flags(comment_seq, device_id, reason, created_at) VALUES (2, 'dev2', 'person', 100)",
		} {
			if _, err := raw.Exec(bad); err == nil {
				t.Errorf("stored against the design's rules: %s", bad)
			}
		}
		qs := map[string]string{}
		for name, q := range store.RegisteredQueries() {
			if strings.HasPrefix(name, "comment.") {
				qs[name] = q
			}
		}
		if len(qs) < 8 {
			t.Fatalf("only %d comment queries registered", len(qs))
		}
		if errs := store.CheckQueries(raw, qs); len(errs) > 0 {
			t.Fatalf("comment queries that do not run: %v", errs)
		}
		// The users row gone takes its comments and their reports with it.
		if _, err := raw.Exec(`DELETE FROM users WHERE id = 1`); err != nil {
			t.Fatal(err)
		}
		var n, f int
		raw.QueryRow("SELECT count(*) FROM comments").Scan(&n)
		raw.QueryRow("SELECT count(*) FROM comment_flags").Scan(&f)
		if n != 0 || f != 0 {
			t.Errorf("after the users row went: %d comments and %d reports", n, f)
		}
	})
}

func TestComments_Create(t *testing.T) {
	t.Run("SV-COMMENT-02 E45 is 201 with the E47 item; a repeat is 200 with the same answer; the same id with other content is 409; another account's own id is its own [REQ-22]", func(t *testing.T) {
		h := commentsOn(t)
		d := rkAccount(h, alice)
		r := postComment(h, d.Token, commentRec(t, 1))
		if r.Status != 201 {
			t.Fatalf("E45 %d %s", r.Status, r.Raw)
		}
		c := commentOf(t, r)
		key, _ := c["key"].(string)
		if len(key) != 22 || strings.Trim(key, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_") != "" {
			t.Fatalf("key %q", key)
		}
		delete(c, "key")
		want := fmt.Sprintf(`{"createdDay":"2026-12-08","credit":"Jo Bloggs","day":"2026-12-08","decidedDay":null,"id":"%s",`+
			`"place":{"layer":"goldsworthy","name":"Sheepfold at Rydal"},"placeId":"goldsworthy-12","reason":null,"state":"pending",`+
			`"text":"The fold is in good repair. Park in the lay-by and follow the wall uphill for ten minutes."}`, commentID(1))
		if got, _ := json.Marshal(c); string(got) != want {
			t.Fatalf("item\n got %s\nwant %s", got, want)
		}
		again := postComment(h, d.Token, commentRec(t, 1))
		if again.Status != 200 || string(again.Raw) != string(r.Raw) {
			t.Fatalf("repeat %d %s", again.Status, again.Raw)
		}
		// Unknown fields and padding change nothing of the canonical record: still a repeat.
		padded := commentRec(t, 1, "text", "  The fold is in good repair. Park in the lay-by and follow the wall uphill for ten minutes.\n", "extra", true)
		if r := postComment(h, d.Token, padded); r.Status != 200 {
			t.Fatalf("the same record padded %d %s", r.Status, r.Raw)
		}
		if c := postComment(h, d.Token, commentRec(t, 1, "text", "Another text")); c.Status != 409 || c.Str("error") != "id_conflict" {
			t.Fatalf("other content %d %s", c.Status, c.Raw)
		}
		e := rkAccount(h, bob)
		o := postComment(h, e.Token, commentRec(t, 1))
		if o.Status != 201 || commentOf(t, o)["key"] == key {
			t.Fatalf("the same id from another account %d %s", o.Status, o.Raw)
		}
		if n := h.SQLInt("SELECT count(*) FROM comments"); n != 2 {
			t.Fatalf("%d rows", n)
		}
		if n := h.SQLInt("SELECT count(*) FROM comments WHERE length(body_hash) = 32 AND flags = 0 AND state = 'pending' AND hidden = 0 AND agreed_at = 1796727000"); n != 2 {
			t.Fatalf("stored rows: %d as the design says", n)
		}
	})

	t.Run("SV-COMMENT-02 signed out 403 not_signed_in, no bearer 401; E03 names comments beside photos and places; a body over 16 KB is 413 and not JSON 415; a muted writer is answered the same [REQ-22]", func(t *testing.T) {
		h := commentsOn(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1", "PLACES_ENABLED": "1"}))
		anon := h.NewDevice()
		if r := postComment(h, anon.Token, commentRec(t, 1)); r.Status != 403 || r.Str("error") != "not_signed_in" {
			t.Fatalf("anonymous device %d %s", r.Status, r.Raw)
		}
		if r := postComment(h, "", commentRec(t, 1)); r.Status != 401 {
			t.Fatalf("no bearer %d", r.Status)
		}
		for _, c := range [][2]string{{"GET", "/v1/me/comments"}, {"DELETE", "/v1/comments/" + commentID(1)}} {
			if r := h.Do(c[0], c[1], anon.Token, nil); r.Status != 403 {
				t.Errorf("%s %s anonymous %d", c[0], c[1], r.Status)
			}
		}
		if r := h.Do("GET", "/v1/me", anon.Token, nil); fmt.Sprint(r.JSON()["features"]) != "map[comments:true photos:true places:true]" {
			t.Fatalf("E03 with all three on: %s", r.Raw)
		}
		d := rkAccount(h, alice)
		big := commentRec(t, 1, "text", strings.Repeat("Moss on the wall. ", 1000))
		if r := postComment(h, d.Token, big); r.Status != 413 || r.Str("error") != "too_large" {
			t.Fatalf("18 KB %d %s", r.Status, r.Raw)
		}
		if r := h.Do("POST", "/v1/comments", d.Token, nil, testutil.RawBody("text/plain", "{}")); r.Status != 415 {
			t.Fatalf("text/plain %d %s", r.Status, r.Raw)
		}
		h.MustExec("UPDATE users SET muted_at = 1 WHERE email = ?", alice)
		r := postComment(h, d.Token, commentRec(t, 2))
		if r.Status != 201 || commentOf(t, r)["state"] != "pending" {
			t.Fatalf("muted writer %d %s", r.Status, r.Raw)
		}
		if l := myComments(t, h, d.Token); len(l) != 1 {
			t.Fatalf("the muted writer's own list %v", l)
		}
		only := commentsOn(t)
		o := only.NewDevice()
		if r := only.Do("GET", "/v1/me", o.Token, nil); fmt.Sprint(r.JSON()["features"]) != "map[comments:true]" {
			t.Fatalf("E03 with comments alone: %s", r.Raw)
		}
	})

	t.Run("SV-COMMENT-02 with COMMENTS_ENABLED empty E45 to E52 are 404, E03 has no comments, and nothing is stored [REQ-22]", func(t *testing.T) {
		off := testutil.New(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1", "PLACES_ENABLED": "1", "REVIEWER_EMAILS": owner}))
		off.Clock.Set(time.UnixMilli(readCommentFx(t).NowMs))
		d := rkAccount(off, alice)
		rv := rkAccount(off, owner)
		if r := postComment(off, d.Token, commentRec(t, 1)); r.Status != 404 || r.Str("error") != "not_found" {
			t.Fatalf("off: E45 %d %s", r.Status, r.Raw)
		}
		for _, c := range commentRoutes {
			for _, tok := range []string{d.Token, rv.Token} {
				if r := off.Do(c[0], c[1], tok, map[string]any{}); r.Status != 404 {
					t.Errorf("off: %s %s %d %s", c[0], c[1], r.Status, r.Raw)
				}
			}
		}
		if r := off.Do("GET", "/v1/me", d.Token, nil); fmt.Sprint(r.JSON()["features"]) != "map[photos:true places:true]" || strings.Contains(string(r.Raw), "comment") {
			t.Fatalf("off: E03 %s", r.Raw)
		}
		for _, rt := range off.Server.Routes() {
			if strings.Contains(rt.Pattern, "comment") {
				t.Errorf("off: route %s", rt.Pattern)
			}
		}
		if n := off.SQLInt("SELECT count(*) FROM comments"); n != 0 {
			t.Fatalf("off: %d rows", n)
		}
		none := testutil.New(t)
		n := none.NewDevice()
		if r := none.Do("GET", "/v1/me", n.Token, nil); r.JSON()["features"] != nil {
			t.Fatalf("all off: E03 %s", r.Raw)
		}
	})

	t.Run("SV-COMMENT-02 with COMMENTS_ENABLED=1 the comment routes are E45 to E52, each with who may call it [REQ-22]", func(t *testing.T) {
		h := commentsOn(t)
		want := map[string]api.Who{
			"POST /v1/comments": api.Account, "GET /v1/places/{placeId}/comments": api.Device, "GET /v1/me/comments": api.Account,
			"DELETE /v1/comments/{id}": api.Account, "POST /v1/comments/{key}/flags": api.Device,
			"GET /v1/review/comments": api.Reviewer, "GET /v1/review/comment-flags": api.Reviewer, "POST /v1/review/comments/decisions": api.Reviewer,
			"GET /review/comments": api.Anyone, "POST /review/comments/decide": api.Anyone, "GET /rules": api.Anyone,
		}
		n := 0
		for _, rt := range h.Server.Routes() {
			if strings.Contains(rt.Pattern, "comment") {
				n++
			}
		}
		if n != len(want)-1 {
			t.Errorf("%d comment routes, want %d", n, len(want)-1)
		}
		for p, who := range want {
			found := false
			for _, rt := range h.Server.Routes() {
				if rt.Pattern == p {
					found = true
					if rt.Who != who {
						t.Errorf("route %s who %v, want %v", p, rt.Who, who)
					}
				}
			}
			if !found {
				t.Errorf("no route %s", p)
			}
		}
	})
}

func TestComments_Validation(t *testing.T) {
	t.Run("SV-COMMENT-03 by HTTP: every invalid record of core/fixtures/comments/records.json is answered with its status, error, field and reason, and nothing is stored [REQ-22]", func(t *testing.T) {
		h := commentsOn(t, testutil.Unlimited())
		d := rkAccount(h, alice)
		fx := readCommentFx(t)
		if len(fx.Invalid) < 70 {
			t.Fatalf("%d invalid cases", len(fx.Invalid))
		}
		for _, c := range fx.Invalid {
			r := h.Do("POST", "/v1/comments", d.Token, fx.build(c.Record, c.Change))
			if r.Status != c.Status || r.Str("error") != c.Error || r.Str("field") != c.Field || r.Str("reason") != c.Reason {
				t.Errorf("%s: %d %s", c.Name, r.Status, r.Raw)
			}
		}
		if n := h.SQLInt("SELECT count(*) FROM comments"); n != 0 {
			t.Fatalf("%d rows", n)
		}
	})

	t.Run("SV-COMMENT-03 by HTTP: every valid record is stored, its text as cleaned and its text flags as the fixtures name them [REQ-22]", func(t *testing.T) {
		h := commentsOn(t, testutil.Unlimited())
		fx := readCommentFx(t)
		for i, c := range fx.Valid {
			d := rkAccount(h, fmt.Sprintf("writer%d@example.org", i))
			r := h.Do("POST", "/v1/comments", d.Token, fx.build(nil, c.Change))
			if r.Status != 201 {
				t.Errorf("%s: %d %s", c.Name, r.Status, r.Raw)
				continue
			}
			item := commentOf(t, r)
			var flags int64
			h.DB.R.QueryRow("SELECT flags FROM comments WHERE key = ?", item["key"]).Scan(&flags)
			var names []string
			for bit, n := range map[int64]string{1: "url", 2: "email", 4: "phone"} {
				if flags&bit != 0 {
					names = append(names, n)
				}
			}
			sort.Strings(names)
			want := slices.Clone(c.Flags)
			sort.Strings(want)
			if !slices.Equal(names, want) {
				t.Errorf("%s: flags %v, want %v", c.Name, names, c.Flags)
			}
			if c.Name == "normalised-trimmed-rounded-unknown-dropped" {
				if item["text"] != "Moss on the north side.\n\n  Café by the gate, open in summer." || item["credit"] != "Siobhán O’Neill" ||
					fmt.Sprint(item["place"]) != "map[layer:goldsworthy name:Café Róise’s fold]" {
					t.Errorf("%s: item %v", c.Name, item)
				}
				if n := h.SQLInt("SELECT count(*) FROM comments WHERE key = ? AND place_lat5 = 5445123 AND place_lon5 = -299872", item["key"]); n != 1 {
					t.Errorf("%s: the place's position as rounded is not stored", c.Name)
				}
			}
		}
	})
}

func TestComments_Limits(t *testing.T) {
	t.Run("SV-COMMENT-04 10 a day (429, Retry-After to the oldest's 24 h), 20 pending (409 comment_limit pending), 5 on one place (per_place), 500 in all (total) [REQ-22]", func(t *testing.T) {
		h := commentsOn(t, testutil.Unlimited())
		d := rkAccount(h, alice)
		start := h.Clock.Now()
		for i := 1; i <= 10; i++ {
			r := postComment(h, d.Token, commentRec(t, i, "placeId", fmt.Sprintf("goldsworthy-%d", i), "text", fmt.Sprintf("Comment number %d", i)))
			if r.Status != 201 {
				t.Fatalf("%d: %d %s", i, r.Status, r.Raw)
			}
			h.Clock.Advance(time.Minute)
		}
		r := postComment(h, d.Token, commentRec(t, 11, "placeId", "goldsworthy-11", "text", "Comment number 11"))
		if r.Status != 429 || r.Str("error") != "rate_limited" || r.Header.Get("Retry-After") != fmt.Sprint(24*3600-600) {
			t.Fatalf("the 11th in a day: %d %s %s", r.Status, r.Header.Get("Retry-After"), r.Raw)
		}
		// Removed ones count toward the day.
		if r := h.Do("DELETE", "/v1/comments/"+commentID(1), d.Token, nil); r.Status != 200 {
			t.Fatalf("remove %d %s", r.Status, r.Raw)
		}
		if r := postComment(h, d.Token, commentRec(t, 11, "placeId", "goldsworthy-11", "text", "Comment number 11")); r.Status != 429 {
			t.Fatalf("the 11th in a day after a removal: %d %s", r.Status, r.Raw)
		}
		// A day later ten more (19 pending, one removed); then one more is the 20th, and the 21st pending is refused.
		h.Clock.Set(start.Add(25 * time.Hour))
		for i := 11; i <= 22; i++ {
			if i == 21 {
				h.Clock.Set(start.Add(50 * time.Hour))
			}
			r := postComment(h, d.Token, commentRec(t, i, "placeId", fmt.Sprintf("goldsworthy-%d", i), "text", fmt.Sprintf("Comment number %d", i)))
			if i < 22 && r.Status != 201 {
				t.Fatalf("%d: %d %s", i, r.Status, r.Raw)
			}
			if i == 22 && (r.Status != 409 || r.Str("error") != "comment_limit" || r.Str("reason") != "pending") {
				t.Fatalf("the 21st pending: %d %s", r.Status, r.Raw)
			}
		}
		// Five pending or accepted on one place; rejected, removed and expired ones do not count.
		h.MustExec("UPDATE comments SET state = 'accepted'")
		seedComments(h, alice, "goldsworthy-12", "accepted", 3)
		seedComments(h, alice, "goldsworthy-12", "rejected", 2)
		seedComments(h, alice, "goldsworthy-12", "expired", 1)
		seedComments(h, alice, "goldsworthy-12", "removed", 1)
		h.Clock.Set(start.Add(75 * time.Hour))
		if r := postComment(h, d.Token, commentRec(t, 30, "text", "The fifth here")); r.Status != 201 {
			t.Fatalf("the fifth on one place: %d %s", r.Status, r.Raw)
		}
		r = postComment(h, d.Token, commentRec(t, 31, "text", "The sixth here"))
		if r.Status != 409 || r.Str("error") != "comment_limit" || r.Str("reason") != "per_place" {
			t.Fatalf("the sixth on one place: %d %s", r.Status, r.Raw)
		}
		// 500 pending or accepted in all.
		have := h.SQLInt("SELECT count(*) FROM comments WHERE state IN ('pending','accepted')")
		for i := have; i < 500; i++ {
			seedComments(h, alice, fmt.Sprintf("trees-%d", i), "accepted", 1)
		}
		r = postComment(h, d.Token, commentRec(t, 32, "placeId", "goldsworthy-99", "text", "One more"))
		if r.Status != 409 || r.Str("error") != "comment_limit" || r.Str("reason") != "total" {
			t.Fatalf("the 501st: %d %s", r.Status, r.Raw)
		}
		// Another account is not affected.
		e := rkAccount(h, bob)
		if r := postComment(h, e.Token, commentRec(t, 33)); r.Status != 201 {
			t.Fatalf("bob %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-COMMENT-04 the same folded text on the same place as one's own pending or accepted comment is 409 comment_exists; another place, another text, a rejected or removed one or another account's is not [REQ-22]", func(t *testing.T) {
		h := commentsOn(t, testutil.Unlimited())
		d := rkAccount(h, alice)
		if r := postComment(h, d.Token, commentRec(t, 1, "text", "Moss on the north side.")); r.Status != 201 {
			t.Fatalf("first %d %s", r.Status, r.Raw)
		}
		if r := postComment(h, d.Token, commentRec(t, 2, "text", "MOSS on the north-side!")); r.Status != 409 || r.Str("error") != "comment_exists" {
			t.Fatalf("the same folded text: %d %s", r.Status, r.Raw)
		}
		if r := postComment(h, d.Token, commentRec(t, 3, "text", "Moss on the north side.", "placeId", "goldsworthy-13")); r.Status != 201 {
			t.Fatalf("another place: %d %s", r.Status, r.Raw)
		}
		if r := postComment(h, d.Token, commentRec(t, 4, "text", "Moss on the south side.")); r.Status != 201 {
			t.Fatalf("another text: %d %s", r.Status, r.Raw)
		}
		e := rkAccount(h, bob)
		if r := postComment(h, e.Token, commentRec(t, 5, "text", "Moss on the north side.")); r.Status != 201 {
			t.Fatalf("another account: %d %s", r.Status, r.Raw)
		}
		h.MustExec("UPDATE comments SET state = 'accepted' WHERE id = ?", commentID(1))
		if r := postComment(h, d.Token, commentRec(t, 6, "text", "moss on the north side")); r.Status != 409 || r.Str("error") != "comment_exists" {
			t.Fatalf("the same as an accepted one: %d %s", r.Status, r.Raw)
		}
		h.MustExec("UPDATE comments SET state = 'rejected', reason = 'rules' WHERE id = ?", commentID(1))
		if r := postComment(h, d.Token, commentRec(t, 7, "text", "Moss on the north side.")); r.Status != 201 {
			t.Fatalf("after rejection: %d %s", r.Status, r.Raw)
		}
		if r := h.Do("DELETE", "/v1/comments/"+commentID(7), d.Token, nil); r.Status != 200 {
			t.Fatalf("remove %d", r.Status)
		}
		if r := postComment(h, d.Token, commentRec(t, 8, "text", "Moss on the north side.")); r.Status != 201 {
			t.Fatalf("after removal: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-COMMENT-04 the rate comment_user: 10 at once, then one a minute (429 with Retry-After) [REQ-22]", func(t *testing.T) {
		h := commentsOn(t)
		d := rkAccount(h, alice)
		for i := 1; i <= 10; i++ {
			// Invalid records count against the rate as well: the limiter runs before the body is read.
			if r := postComment(h, d.Token, commentRec(t, i, "v", 2)); r.Status != 422 {
				t.Fatalf("%d: %d %s", i, r.Status, r.Raw)
			}
		}
		r := postComment(h, d.Token, commentRec(t, 11))
		if r.Status != 429 || r.Str("error") != "rate_limited" || r.Header.Get("Retry-After") == "" {
			t.Fatalf("the 11th at once: %d %s", r.Status, r.Raw)
		}
		h.Clock.Advance(61 * time.Second)
		if r := postComment(h, d.Token, commentRec(t, 11)); r.Status != 201 {
			t.Fatalf("a minute later: %d %s", r.Status, r.Raw)
		}
	})
}

func TestComments_OfPlace(t *testing.T) {
	t.Run("SV-COMMENT-05 E46: accepted only, not hidden, not muted or the store reviewer's, newest day first, at most 20 with more; no id, position, email or handle [REQ-22][REQ-14]", func(t *testing.T) {
		h := commentsOn(t, testutil.Unlimited())
		a := rkAccount(h, alice)
		b := rkAccount(h, bob)
		c := rkAccount(h, "sandy@example.org")
		anon := h.NewDevice()
		post := func(d testutil.Device, n int, text, day string) {
			t.Helper()
			if r := postComment(h, d.Token, commentRec(t, n, "text", text, "day", day)); r.Status != 201 {
				t.Fatalf("%s: %d %s", text, r.Status, r.Raw)
			}
		}
		post(a, 1, "Alice accepted older", "2026-12-01")
		post(a, 2, "Alice accepted newer", "2026-12-07")
		post(a, 3, "Alice pending", "2026-12-08")
		post(b, 4, "Bob accepted same day", "2026-12-07")
		post(b, 5, "Bob hidden", "2026-12-08")
		post(c, 6, "Sandy accepted", "2026-12-08")
		post(a, 7, "Alice elsewhere", "2026-12-08")
		h.MustExec("UPDATE comments SET place_id = 'goldsworthy-13' WHERE body = 'Alice elsewhere'")
		h.MustExec("UPDATE comments SET state = 'accepted', decided_at = 1 WHERE body <> 'Alice pending'")
		h.MustExec("UPDATE comments SET hidden = 1 WHERE body = 'Bob hidden'")
		h.MustExec("UPDATE users SET sandbox = 1 WHERE email = 'sandy@example.org'")
		for _, st := range []string{"rejected", "removed", "taken_down", "expired"} {
			seedComments(h, alice, "goldsworthy-12", st, 1)
		}
		got := shown(t, h, anon.Token, "goldsworthy-12")
		if want := []string{"Bob accepted same day", "Alice accepted newer", "Alice accepted older"}; !slices.Equal(got, want) {
			t.Fatalf("E46 shows %q, want %q", got, want)
		}
		body := placeComments(t, h, anon.Token, "goldsworthy-12")
		if body["more"] != false || body["day"] != "2026-12-08" {
			t.Fatalf("E46 %v", body)
		}
		item := body["comments"].([]any)[0].(map[string]any)
		var keys []string
		for k := range item {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		if fmt.Sprint(keys) != "[author credit day key licence text]" || item["licence"] != "CC-BY-SA-4.0" || item["credit"] != "Jo Bloggs" || item["day"] != "2026-12-07" {
			t.Fatalf("E46 item %v", item)
		}
		raw := string(h.Do("GET", "/v1/places/goldsworthy-12/comments", anon.Token, nil).Raw)
		for _, leak := range []string{commentID(1), "54.45", "5445123", alice, bob, review.Handle(h.Secret, h.SQLInt("SELECT id FROM users WHERE email = ?", alice))} {
			if strings.Contains(raw, leak) {
				t.Errorf("E46 holds %q: %s", leak, raw)
			}
		}
		// Muted: out at once; unmuted: back.
		h.MustExec("UPDATE users SET muted_at = 1 WHERE email = ?", bob)
		if got := shown(t, h, anon.Token, "goldsworthy-12"); len(got) != 2 {
			t.Fatalf("with bob muted %q", got)
		}
		h.MustExec("UPDATE users SET muted_at = NULL WHERE email = ?", bob)
		if got := shown(t, h, anon.Token, "goldsworthy-12"); len(got) != 3 {
			t.Fatalf("with bob unmuted %q", got)
		}
		// At most 20, with more.
		seedComments(h, bob, "goldsworthy-12", "accepted", 18)
		body = placeComments(t, h, anon.Token, "goldsworthy-12")
		if l := body["comments"].([]any); len(l) != 20 || body["more"] != true {
			t.Fatalf("21 accepted: %d shown, more %v", len(l), body["more"])
		}
		h.MustExec("UPDATE comments SET state = 'removed' WHERE body = 'Alice accepted older'")
		body = placeComments(t, h, anon.Token, "goldsworthy-12")
		if l := body["comments"].([]any); len(l) != 20 || body["more"] != false {
			t.Fatalf("20 accepted: %d shown, more %v", len(l), body["more"])
		}
		for _, p := range []string{"Goldsworthy%2012", "a%2Fb", strings.Repeat("a", 81)} {
			if r := h.Do("GET", "/v1/places/"+p+"/comments", anon.Token, nil); r.Status != 400 {
				t.Errorf("place id %q: %d %s", p, r.Status, r.Raw)
			}
		}
		if r := h.Do("GET", "/v1/places/goldsworthy-12/comments", "", nil); r.Status != 401 {
			t.Errorf("no bearer: %d", r.Status)
		}
		if got := shown(t, h, anon.Token, "nowhere-1"); len(got) != 0 {
			t.Errorf("a place with none: %q", got)
		}
	})

	t.Run("SV-COMMENT-05 E46's author is E33's for the same account, through one helper, and differs from the review handle and between accounts [REQ-22][REQ-14]", func(t *testing.T) {
		h := commentsOn(t, testutil.Unlimited(), testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1"}))
		a := rkAccount(h, alice)
		b := rkAccount(h, bob)
		for i, d := range []testutil.Device{a, b} {
			if r := postComment(h, d.Token, commentRec(t, i+1, "text", fmt.Sprint("Comment ", i))); r.Status != 201 {
				t.Fatalf("%d %s", r.Status, r.Raw)
			}
		}
		h.MustExec("UPDATE comments SET state = 'accepted'")
		uid := h.SQLInt("SELECT id FROM users WHERE email = ?", alice)
		h.MustExec(`INSERT INTO photos(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, taken_day, source, credit, licence,
			agreement, agreed_at, sha256, width, height, disk_bytes, state, created_at, decided_at) VALUES ('ph1', ?, 'photokeyphotokeyphotok',
			'goldsworthy-12', 'goldsworthy', 'P', 5445123, -299871, '2026-12-01', 'camera', 'Jo', 'CC-BY-SA-4.0', 1, 100, x'00', 10, 10, 0,
			'accepted', 1, 1)`, uid)
		photos := h.Do("GET", "/v1/places/goldsworthy-12/photos", a.Token, nil).JSON()["photos"].([]any)
		if len(photos) != 1 {
			t.Fatalf("E33 %v", photos)
		}
		photoAuthor := photos[0].(map[string]any)["author"].(string)
		authors := map[string]string{}
		for _, x := range placeComments(t, h, a.Token, "goldsworthy-12")["comments"].([]any) {
			c := x.(map[string]any)
			authors[c["text"].(string)] = c["author"].(string)
		}
		if authors["Comment 0"] != photoAuthor || len(photoAuthor) != 12 {
			t.Fatalf("E46 author %q, E33 author %q", authors["Comment 0"], photoAuthor)
		}
		if authors["Comment 1"] == photoAuthor || authors["Comment 1"] == "" {
			t.Fatalf("two accounts share an author: %v", authors)
		}
		if strings.HasPrefix(review.Handle(h.Secret, uid), photoAuthor) || strings.Contains(photoAuthor, review.Handle(h.Secret, uid)) {
			t.Fatal("the author is the review handle")
		}
	})
}

func TestComments_Own(t *testing.T) {
	t.Run("SV-COMMENT-06 E47 lists the writer's own in every state with its reason, newest first, with cursor; another account sees none [REQ-22][REQ-14]", func(t *testing.T) {
		h := commentsOn(t, testutil.Unlimited())
		d := rkAccount(h, alice)
		states := []string{"pending", "accepted", "rejected", "taken_down", "expired", "removed"}
		for i := range states {
			if r := postComment(h, d.Token, commentRec(t, i+1, "placeId", fmt.Sprintf("goldsworthy-%d", i+1), "text", fmt.Sprintf("Secret words %d", i+1))); r.Status != 201 {
				t.Fatalf("%d: %d %s", i, r.Status, r.Raw)
			}
		}
		for i, st := range states {
			h.MustExec("UPDATE comments SET state = ?, decided_at = ? WHERE id = ?", st, h.Clock.Now().Unix()+86400, commentID(i+1))
		}
		h.MustExec("UPDATE comments SET reason = 'personal' WHERE id = ?", commentID(3))
		h.MustExec("UPDATE comments SET body = '' WHERE id = ?", commentID(6))
		list := myComments(t, h, d.Token)
		if len(list) != 6 {
			t.Fatalf("E47 lists %d", len(list))
		}
		for i, x := range list {
			c := x.(map[string]any)
			n := 6 - i
			if c["id"] != commentID(n) || c["state"] != states[n-1] || c["decidedDay"] != "2026-12-09" || c["placeId"] != fmt.Sprintf("goldsworthy-%d", n) {
				t.Errorf("row %d: %v", i, c)
			}
		}
		if list[3].(map[string]any)["reason"] != "personal" || list[0].(map[string]any)["text"] != "" || list[2].(map[string]any)["reason"] != nil {
			t.Errorf("reasons and texts %v", list)
		}
		r := h.Do("GET", "/v1/me/comments?limit=2", d.Token, nil)
		page := r.JSON()
		if l := page["comments"].([]any); len(l) != 2 || page["next"] == nil {
			t.Fatalf("page 1 %s", r.Raw)
		}
		r = h.Do("GET", "/v1/me/comments?limit=2&cursor="+page["next"].(string), d.Token, nil)
		if l := r.JSON()["comments"].([]any); len(l) != 2 || l[0].(map[string]any)["id"] != commentID(4) {
			t.Fatalf("page 2 %s", r.Raw)
		}
		for _, q := range []string{"limit=0", "limit=501", "cursor=x", "cursor=0"} {
			if r := h.Do("GET", "/v1/me/comments?"+q, d.Token, nil); r.Status != 400 {
				t.Errorf("%s: %d", q, r.Status)
			}
		}
		if r := h.Do("GET", "/v1/me/comments?limit=500", d.Token, nil); r.Status != 200 || r.JSON()["next"] != nil {
			t.Errorf("limit=500: %d %s", r.Status, r.Raw)
		}
		e := rkAccount(h, bob)
		if l := myComments(t, h, e.Token); len(l) != 0 {
			t.Fatalf("bob sees %v", l)
		}
		anon := h.NewDevice()
		for _, p := range []string{"/v1/places/goldsworthy-1/comments", "/v1/places/goldsworthy-3/comments", "/", "/privacy", "/v1/health"} {
			for _, tok := range []string{anon.Token, e.Token} {
				if r := h.Do("GET", p, tok, nil); strings.Contains(string(r.Raw), "Secret words") && p != "/v1/places/goldsworthy-2/comments" {
					t.Errorf("%s shows another's comment: %s", p, r.Raw)
				}
			}
		}
	})

	t.Run("SV-COMMENT-06 E48 removes in any state, clears the text and takes it out of E46 at once; a repeat is 200; another's or an unknown id 404; the row goes 30 days later [REQ-22][REQ-14]", func(t *testing.T) {
		h := commentsOn(t, testutil.Unlimited())
		d := rkAccount(h, alice)
		anon := h.NewDevice()
		for i := 1; i <= 3; i++ {
			if r := postComment(h, d.Token, commentRec(t, i, "text", fmt.Sprintf("My words %d", i))); r.Status != 201 {
				t.Fatalf("%d %s", r.Status, r.Raw)
			}
		}
		h.MustExec("UPDATE comments SET state = 'accepted' WHERE id IN (?, ?)", commentID(1), commentID(2))
		h.MustExec("UPDATE comments SET state = 'rejected', reason = 'rules' WHERE id = ?", commentID(3))
		if got := shown(t, h, anon.Token, "goldsworthy-12"); len(got) != 2 {
			t.Fatalf("before: %q", got)
		}
		e := rkAccount(h, bob)
		if r := h.Do("DELETE", "/v1/comments/"+commentID(1), e.Token, nil); r.Status != 404 || r.Str("error") != "not_found" {
			t.Fatalf("another's: %d %s", r.Status, r.Raw)
		}
		for i := 1; i <= 3; i++ {
			r := h.Do("DELETE", "/v1/comments/"+commentID(i), d.Token, nil)
			c := commentOf(t, r)
			if r.Status != 200 || c["state"] != "removed" || c["text"] != "" || c["decidedDay"] != "2026-12-08" || c["id"] != commentID(i) {
				t.Errorf("%d: %d %s", i, r.Status, r.Raw)
			}
			again := h.Do("DELETE", "/v1/comments/"+commentID(i), d.Token, nil)
			if again.Status != 200 || string(again.Raw) != string(r.Raw) {
				t.Errorf("%d again: %d %s", i, again.Status, again.Raw)
			}
		}
		if got := shown(t, h, anon.Token, "goldsworthy-12"); len(got) != 0 {
			t.Fatalf("after removal E46 shows %q", got)
		}
		if tbl := tablesHolding(t, h, "My words"); len(tbl) != 0 {
			t.Fatalf("the text is still in %v", tbl)
		}
		if n := h.SQLInt("SELECT count(*) FROM comments WHERE state = 'removed' AND body = '' AND hidden = 0"); n != 3 {
			t.Fatalf("removed rows: %d", n)
		}
		if l := myComments(t, h, d.Token); len(l) != 3 {
			t.Fatalf("E47 lists %d removed", len(l))
		}
		for _, id := range []string{commentID(9), "not-an-id"} {
			if r := h.Do("DELETE", "/v1/comments/"+id, d.Token, nil); r.Status != 404 {
				t.Errorf("%s: %d", id, r.Status)
			}
		}
		h.Clock.Advance(29 * 24 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if n := h.SQLInt("SELECT count(*) FROM comments"); n != 3 {
			t.Fatalf("29 days on: %d rows", n)
		}
		h.Clock.Advance(2 * 24 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if n := h.SQLInt("SELECT count(*) FROM comments"); n != 0 {
			t.Fatalf("31 days on: %d rows", n)
		}
		if r := h.Do("DELETE", "/v1/comments/"+commentID(1), d.Token, nil); r.Status != 404 {
			t.Fatalf("after the prune: %d", r.Status)
		}
	})
}

func flagComment(h *testutil.Harness, d testutil.Device, key string, body any) *testutil.Response {
	h.T.Helper()
	return h.Do("POST", "/v1/comments/"+key+"/flags", d.Token, body)
}

func TestComments_Flags(t *testing.T) {
	t.Run("SV-COMMENT-07 E49: one report per device and comment; devices of three accounts hide it; 200 for any accepted comment, hidden or not; 404 for anything else; the body's rules [REQ-22]", func(t *testing.T) {
		h := commentsOn(t, testutil.Unlimited())
		d := rkAccount(h, alice)
		for i := 1; i <= 2; i++ {
			if r := postComment(h, d.Token, commentRec(t, i, "text", fmt.Sprintf("Comment %d", i))); r.Status != 201 {
				t.Fatalf("%d %s", r.Status, r.Raw)
			}
		}
		h.MustExec("UPDATE comments SET state = 'accepted' WHERE id = ?", commentID(1))
		var key, pending string
		h.DB.R.QueryRow("SELECT key FROM comments WHERE id = ?", commentID(1)).Scan(&key)
		h.DB.R.QueryRow("SELECT key FROM comments WHERE id = ?", commentID(2)).Scan(&pending)
		devs := []testutil.Device{rkAccount(h, "r1@example.org"), rkAccount(h, "r2@example.org"), d} // three accounts (package hiding)
		r := flagComment(h, devs[0], key, map[string]any{"reason": "spam", "note": "  Selling   \n"})
		if r.Status != 200 || string(r.Raw) != `{"ok":true}`+"\n" && string(r.Raw) != `{"ok":true}` {
			t.Fatalf("report %d %s", r.Status, r.Raw)
		}
		if r := flagComment(h, devs[0], key, map[string]any{"reason": "offensive"}); r.Status != 200 {
			t.Fatalf("repeat %d %s", r.Status, r.Raw)
		}
		if n := h.SQLInt("SELECT count(*) FROM comment_flags WHERE reason = 'spam' AND note = 'Selling' AND state = 'open'"); n != 1 || h.SQLInt("SELECT count(*) FROM comment_flags") != 1 {
			t.Fatal("a repeat changed the report, or the first was not stored as sent")
		}
		flagComment(h, devs[1], key, map[string]any{"reason": "private"})
		if n := h.SQLInt("SELECT hidden FROM comments WHERE key = ?", key); n != 0 {
			t.Fatal("hidden after two")
		}
		if got := shown(t, h, devs[0].Token, "goldsworthy-12"); len(got) != 1 {
			t.Fatalf("two reports: %q", got)
		}
		if r := flagComment(h, devs[2], key, map[string]any{"reason": "other"}); r.Status != 200 {
			t.Fatalf("third %d %s", r.Status, r.Raw)
		}
		if n := h.SQLInt("SELECT hidden FROM comments WHERE key = ?", key); n != 1 {
			t.Fatal("not hidden after three")
		}
		if got := shown(t, h, devs[0].Token, "goldsworthy-12"); len(got) != 0 {
			t.Fatalf("three reports: E46 still shows %q", got)
		}
		if r := flagComment(h, h.NewDevice(), key, map[string]any{"reason": "unlawful"}); r.Status != 200 {
			t.Fatalf("a hidden accepted comment: %d %s", r.Status, r.Raw)
		}
		nf := flagComment(h, devs[0], pending, map[string]any{"reason": "spam"})
		for _, k := range []string{"AAAAAAAAAAAAAAAAAAAAAA", "short", pending} {
			for _, b := range []map[string]any{{"reason": "spam"}, {"reason": "other", "note": "Words"}} {
				r := flagComment(h, devs[0], k, b)
				if r.Status != 404 || string(r.Raw) != string(nf.Raw) {
					t.Errorf("key %s body %v: %d %s", k, b, r.Status, r.Raw)
				}
			}
		}
		h.MustExec("UPDATE comments SET state = 'removed' WHERE key = ?", key)
		if r := flagComment(h, devs[0], key, map[string]any{"reason": "spam"}); r.Status != 404 {
			t.Errorf("a removed comment: %d", r.Status)
		}
		h.MustExec("UPDATE comments SET state = 'accepted' WHERE key = ?", key)
		x := h.NewDevice()
		for _, c := range []struct {
			body   map[string]any
			status int
			field  string
			reason string
		}{
			{map[string]any{}, 400, "reason", ""},
			{map[string]any{"reason": "person"}, 422, "reason", "bad_value"},
			{map[string]any{"reason": "spam", "note": strings.Repeat("a", 301)}, 422, "note", "bad_length"},
			{map[string]any{"reason": "spam", "note": string([]rune{'a', 0x202e, 'b'})}, 422, "note", "control_char"},
		} {
			r := flagComment(h, x, key, c.body)
			if r.Status != c.status || r.Str("field") != c.field || (c.reason != "" && r.Str("reason") != c.reason) {
				t.Errorf("%v: %d %s", c.body, r.Status, r.Raw)
			}
		}
		if r := flagComment(h, testutil.Device{}, key, map[string]any{"reason": "spam"}); r.Status != 401 {
			t.Errorf("no bearer: %d", r.Status)
		}
		if r := flagComment(h, x, key, map[string]any{"reason": "spam", "note": strings.Repeat("é", 300)}); r.Status != 200 {
			t.Errorf("a note of 300: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-COMMENT-07 flag_device counts reports of photos and of comments together: 10 an hour per device [REQ-22]", func(t *testing.T) {
		h := commentsOn(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1"}))
		d := rkAccount(h, alice)
		uid := h.SQLInt("SELECT id FROM users WHERE email = ?", alice)
		var ckeys, pkeys []string
		for i := 0; i < 6; i++ {
			ck := fmt.Sprintf("commentkey%012d", i)
			pk := fmt.Sprintf("photokey00%012d", i)
			ckeys, pkeys = append(ckeys, ck), append(pkeys, pk)
			h.MustExec(`INSERT INTO comments(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, day, body, credit, licence,
				agreement, agreed_at, body_hash, state, created_at) VALUES (?, ?, ?, 'goldsworthy-12', 'goldsworthy', 'P', 1, 1, '2026-12-01',
				'Words', 'Jo', 'CC-BY-SA-4.0', 1, 100, x'00', 'accepted', 1)`, fmt.Sprint("c", i), uid, ck)
			h.MustExec(`INSERT INTO photos(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, taken_day, source, credit, licence,
				agreement, agreed_at, sha256, width, height, disk_bytes, state, created_at) VALUES (?, ?, ?, 'goldsworthy-12', 'goldsworthy', 'P',
				1, 1, '2026-12-01', 'camera', 'Jo', 'CC-BY-SA-4.0', 1, 100, x'00', 10, 10, 0, 'accepted', 1)`, fmt.Sprint("p", i), uid, pk)
		}
		x := h.NewDevice()
		for i := 0; i < 5; i++ {
			if r := flagComment(h, x, ckeys[i], map[string]any{"reason": "spam"}); r.Status != 200 {
				t.Fatalf("comment %d: %d %s", i, r.Status, r.Raw)
			}
			if r := h.Do("POST", "/v1/photos/"+pkeys[i]+"/flags", x.Token, map[string]any{"reason": "other"}); r.Status != 200 {
				t.Fatalf("photo %d: %d %s", i, r.Status, r.Raw)
			}
		}
		if r := flagComment(h, x, ckeys[5], map[string]any{"reason": "spam"}); r.Status != 429 {
			t.Fatalf("the 11th report: %d %s", r.Status, r.Raw)
		}
		if r := h.Do("POST", "/v1/photos/"+pkeys[5]+"/flags", x.Token, map[string]any{"reason": "other"}); r.Status != 429 {
			t.Fatalf("the 11th report, a photo: %d %s", r.Status, r.Raw)
		}
		if r := flagComment(h, d, ckeys[5], map[string]any{"reason": "spam"}); r.Status != 200 {
			t.Fatalf("another device: %d %s", r.Status, r.Raw)
		}
	})
}
