package privacy

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"interestingrocks/internal/store"
	"interestingrocks/internal/tokens"
)

var (
	t0     = time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	secret = bytes.Repeat([]byte{7}, 32)
)

const (
	aliceEmail = "alice@example.org"
	bobEmail   = "bob@example.org"
)

func openDB(t *testing.T) *store.DB {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "rocks.db"), store.Options{Now: func() time.Time { return t0 }})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func exec(t *testing.T, db *store.DB, q string, args ...any) {
	t.Helper()
	if _, err := db.W.Exec(q, args...); err != nil {
		t.Fatalf("%s: %v", q, err)
	}
}

func count(t *testing.T, db *store.DB, q string, args ...any) int64 {
	t.Helper()
	var n int64
	if err := db.R.QueryRow(q, args...).Scan(&n); err != nil {
		t.Fatalf("%s: %v", q, err)
	}
	return n
}

// world puts a row for alice (user 1) into every table that can hold one, and rows for bob (user 2) beside them.
// Alice also reviewed one of bob's report parts, and one of her parts became a correction.
func world(t *testing.T, db *store.DB, muted bool) {
	t.Helper()
	var mutedAt any
	if muted {
		mutedAt = t0.Unix()
	}
	exec(t, db, "INSERT INTO users(id, email, created_at, sync_id, muted_at) VALUES (1, ?, ?, 'SYNCalic', ?), (2, ?, ?, 'SYNCbob0', NULL)",
		aliceEmail, t0.Add(-48*time.Hour).Unix(), mutedAt, bobEmail, t0.Unix())
	for _, d := range []struct {
		id   string
		user int64
	}{{"devAlice1aaaaaaa", 1}, {"devAlice2aaaaaaa", 1}, {"devBob1bbbbbbbbb", 2}} {
		exec(t, db, "INSERT INTO devices(id, token_hash, user_id, platform, label, app_version, created_at, last_seen_day, signed_in_at) VALUES (?, ?, ?, 'android', 'Pixel of '||?, '1.2.3', ?, 20430, ?)",
			d.id, tokens.Hash(tokens.New(32), 32), d.user, d.id, t0.Unix(), t0.Unix())
	}
	exec(t, db, "INSERT INTO logins(request, link_hash, kind, device_id, email, created_at, expires_at, user_id) VALUES ('reqA1', x'01', 'app', 'devAlice1aaaaaaa', ?, ?, ?, 1)", aliceEmail, t0.Unix(), t0.Unix()+900)
	exec(t, db, "INSERT INTO logins(request, link_hash, kind, device_id, email, created_at, expires_at) VALUES ('reqA2', x'02', 'web', NULL, ?, ?, ?)", aliceEmail, t0.Unix(), t0.Unix()+900)
	exec(t, db, "INSERT INTO logins(request, link_hash, kind, device_id, email, created_at, expires_at, user_id) VALUES ('reqB1', x'03', 'app', 'devBob1bbbbbbbbb', ?, ?, ?, 2)", bobEmail, t0.Unix(), t0.Unix()+900)
	exec(t, db, "INSERT INTO deletions(id, user_id, link_hash, code_hash, created_at, expires_at) VALUES ('delA', 1, x'11', x'12', ?, ?), ('delB', 2, x'13', x'14', ?, ?)", t0.Unix(), t0.Unix()+1800, t0.Unix(), t0.Unix()+1800)
	exec(t, db, "INSERT INTO web_sessions(id_hash, user_id, created_at, expires_at, last_seen_at) VALUES (x'21', 1, ?, ?, ?), (x'22', 2, ?, ?, ?)", t0.Unix(), t0.Unix()+3600, t0.Unix(), t0.Unix(), t0.Unix()+3600, t0.Unix())
	exec(t, db, "INSERT INTO mail_log(at, kind) VALUES (?, 'deletion')", t0.Unix())
	for _, s := range []struct {
		user  int64
		kind  string
		place string
		pres  int
	}{{1, "visited", "plaques-1201", 1}, {1, "wishlist", "artwork-77", 1}, {1, "visited", "wells-9", 0}, {2, "visited", "plaques-1201", 1}} {
		exec(t, db, "INSERT INTO sync_items(user_id, kind, place_id, present, day, at_ms, device_id, name, layer, lat5, lon5, seq) VALUES (?, ?, ?, ?, '2026-12-01', ?, 'devAlice1aaaaaaa', 'Name of '||?, 'plaques', 5150730, -12760, 1)",
			s.user, s.kind, s.place, s.pres, t0.UnixMilli(), s.place)
	}
	report := func(seq, user int64, id, place, status string) {
		exec(t, db, `INSERT INTO reports(seq, id, user_id, place_id, layer, day, outcome, band, body, body_hash, status, created_at)
			VALUES (?, ?, ?, ?, 'plaques', '2026-12-07', 'found', 'at', ?, x'aa', ?, ?)`,
			seq, id, user, place, `{"id":"`+id+`","note":"Moss on the lower half, seen by `+fmt.Sprint(user)+`"}`, status, t0.Unix())
	}
	report(1, 1, "0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e01", "plaques-1201", "active")
	report(2, 1, "0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e02", "artwork-77", "withdrawn")
	report(3, 2, "0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e03", "plaques-1201", "active")
	exec(t, db, "INSERT INTO report_parts(report_seq, part, review, created_at) VALUES (1, 'note', 'pending', ?), (1, 'position', 'accepted', ?), (2, 'gone', 'pending', ?)", t0.Unix(), t0.Unix(), t0.Unix())
	exec(t, db, "INSERT INTO report_parts(report_seq, part, review, created_at, decided_at, decided_by) VALUES (3, 'note', 'accepted', ?, ?, 1)", t0.Unix(), t0.Unix())
	exec(t, db, `INSERT INTO corrections(report_seq, part, place_id, layer, place_name, kind, payload, day, decided_at)
		VALUES (1, 'position', 'plaques-1201', 'plaques', 'Blue plaque', 'move', '{"to":[51.5,-0.12]}', '2026-12-07', ?),
		       (3, 'note', 'plaques-1201', 'plaques', 'Blue plaque', 'note', '{"text":"Moss"}', '2026-12-07', ?)`, t0.Unix(), t0.Unix())
	exec(t, db, "INSERT INTO place_status(place_id, seq, body, changed_at) VALUES ('plaques-1201', 1, '{}', ?)", t0.Unix())
	for i, st := range []string{"new", "seen", "accepted", "declined", "done"} {
		exec(t, db, `INSERT INTO suggestions(id, user_id, name, url, covers, layer, size, format, licence, why, i_run_it, contact_ok, body_hash, status, created_at, updated_at)
			VALUES (?, 1, ?, 'https://example.org/'||?, 'Covers '||?, 'new', 'about 300', 'csv', 'ogl', 'Why '||?, 1, 1, x'bb', ?, ?, ?)`,
			fmt.Sprintf("0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4f%02d", i), "Source "+st, st, st, st, st, t0.Unix(), t0.Unix())
	}
	exec(t, db, `INSERT INTO suggestions(id, user_id, name, covers, format, licence, body_hash, status, created_at, updated_at)
		VALUES ('0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4fff', 2, 'Bob source', 'Bob covers', 'csv', 'ogl', x'cc', 'accepted', ?, ?)`, t0.Unix(), t0.Unix())
}

// userColumns lists every (table, column) whose foreign key points at users(id), read from the schema.
func userColumns(t *testing.T, db *store.DB) [][2]string {
	t.Helper()
	var out [][2]string
	for _, tbl := range tables(t, db) {
		rows, err := db.R.Query("SELECT \"from\", \"table\" FROM pragma_foreign_key_list(?)", tbl)
		if err != nil {
			t.Fatal(err)
		}
		for rows.Next() {
			var from, to string
			rows.Scan(&from, &to)
			if to == "users" {
				out = append(out, [2]string{tbl, from})
			}
		}
		rows.Close()
	}
	return out
}

func tables(t *testing.T, db *store.DB) []string {
	t.Helper()
	rows, err := db.R.Query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var n string
		rows.Scan(&n)
		out = append(out, n)
	}
	return out
}

// mentions lists every table.column whose text or blob holds needle, anywhere in the database.
func mentions(t *testing.T, db *store.DB, needle string) []string {
	t.Helper()
	var out []string
	for _, tbl := range tables(t, db) {
		cols, err := db.R.Query("SELECT name FROM pragma_table_info(?)", tbl)
		if err != nil {
			t.Fatal(err)
		}
		var names []string
		for cols.Next() {
			var n string
			cols.Scan(&n)
			names = append(names, n)
		}
		cols.Close()
		for _, c := range names {
			// Column names come from the schema itself, never from input.
			n := count(t, db, `SELECT count(*) FROM "`+tbl+`" WHERE instr(CAST("`+c+`" AS TEXT), ?) > 0`, needle)
			if n > 0 {
				out = append(out, tbl+"."+c)
			}
		}
	}
	return out
}

func TestDeleteAccount(t *testing.T) {
	ctx := context.Background()

	t.Run("SV-PRIV-01 TestDelete_RemovesEveryTableRow: after deletion no row in any table refers to the account by foreign key, and the address is nowhere in the database [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, false)
		ucols := userColumns(t, db)
		if len(ucols) < 8 {
			t.Fatalf("only %d foreign keys to users found: %v", len(ucols), ucols)
		}
		res, err := DeleteAccount(ctx, db, secret, 1, t0)
		if err != nil {
			t.Fatal(err)
		}
		if res.Removed != (Removed{Reports: 2, SyncRows: 3, Devices: 2, Suggestions: 3}) {
			t.Fatalf("removed %+v", res.Removed)
		}
		for _, uc := range ucols {
			if n := count(t, db, `SELECT count(*) FROM "`+uc[0]+`" WHERE "`+uc[1]+`" = 1`); n != 0 {
				t.Errorf("%s.%s still holds %d rows of the account", uc[0], uc[1], n)
			}
		}
		if m := mentions(t, db, aliceEmail); len(m) != 0 {
			t.Errorf("the address is still in %v", m)
		}
		for _, id := range []string{"devAlice1aaaaaaa", "devAlice2aaaaaaa"} {
			if n := count(t, db, "SELECT count(*) FROM devices WHERE id = ?", id); n != 0 {
				t.Errorf("device %s kept", id)
			}
		}
		if n := count(t, db, "SELECT count(*) FROM sync_items WHERE device_id = 'devAlice1aaaaaaa' AND user_id = 1"); n != 0 {
			t.Error("sync rows kept")
		}
		if n := count(t, db, "SELECT count(*) FROM report_parts WHERE report_seq IN (1, 2)"); n != 0 {
			t.Error("report parts kept")
		}
		// Bob is untouched.
		for q, want := range map[string]int64{
			"SELECT count(*) FROM users WHERE id = 2":              1,
			"SELECT count(*) FROM devices WHERE user_id = 2":       1,
			"SELECT count(*) FROM logins WHERE user_id = 2":        1,
			"SELECT count(*) FROM deletions WHERE user_id = 2":     1,
			"SELECT count(*) FROM web_sessions WHERE user_id = 2":  1,
			"SELECT count(*) FROM sync_items WHERE user_id = 2":    1,
			"SELECT count(*) FROM reports WHERE user_id = 2":       1,
			"SELECT count(*) FROM report_parts WHERE report_seq=3": 1,
			"SELECT count(*) FROM suggestions WHERE user_id = 2":   1,
			"SELECT count(*) FROM mail_log":                        1,
		} {
			if n := count(t, db, q); n != want {
				t.Errorf("%s: %d, want %d", q, n, want)
			}
		}
	})

	t.Run("SV-PRIV-02 TestDelete_CorrectionsSurviveWithoutLink: accepted corrections stay with no report number; a part the person decided as reviewer keeps its decision without them [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, false)
		if _, err := DeleteAccount(ctx, db, secret, 1, t0); err != nil {
			t.Fatal(err)
		}
		if n := count(t, db, "SELECT count(*) FROM corrections"); n != 2 {
			t.Fatalf("%d corrections", n)
		}
		if n := count(t, db, "SELECT count(*) FROM corrections WHERE place_id = 'plaques-1201' AND part = 'position' AND report_seq IS NULL"); n != 1 {
			t.Fatal("the correction from the deleted report still links to it")
		}
		if n := count(t, db, "SELECT count(*) FROM corrections WHERE report_seq = 3"); n != 1 {
			t.Fatal("bob's correction lost its link")
		}
		if n := count(t, db, "SELECT count(*) FROM report_parts WHERE report_seq = 3 AND review = 'accepted' AND decided_by IS NULL"); n != 1 {
			t.Fatal("the decision alice made as reviewer is gone or still names her")
		}
	})

	t.Run("SV-PRIV-03 TestDelete_SuggestionAnonymisedWhenAccepted: accepted and done suggestions stay with no account and no contact permission; the rest go [REQ-14][REQ-11]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, false)
		DeleteAccount(ctx, db, secret, 1, t0)
		rows, _ := db.R.Query("SELECT status, user_id IS NULL, contact_ok FROM suggestions WHERE name LIKE 'Source %' ORDER BY status")
		var got []string
		for rows.Next() {
			var st string
			var anon bool
			var contact int
			rows.Scan(&st, &anon, &contact)
			got = append(got, fmt.Sprintf("%s:%v:%d", st, anon, contact))
		}
		rows.Close()
		if strings.Join(got, ",") != "accepted:true:0,done:true:0" {
			t.Fatalf("%v", got)
		}
	})

	t.Run("SV-PRIV-04 TestDelete_MutedAddressBlocked: deleting a muted account leaves an HMAC of the address in blocked_emails and the address itself nowhere [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, true)
		if _, err := DeleteAccount(ctx, db, secret, 1, t0); err != nil {
			t.Fatal(err)
		}
		if n := count(t, db, "SELECT count(*) FROM blocked_emails WHERE email_hmac = ?", tokens.MAC(secret, "blocked", aliceEmail)); n != 1 {
			t.Fatal("not blocked")
		}
		if m := mentions(t, db, aliceEmail); len(m) != 0 {
			t.Fatalf("address in %v", m)
		}
		db2 := openDB(t)
		world(t, db2, false)
		DeleteAccount(ctx, db2, secret, 1, t0)
		if n := count(t, db2, "SELECT count(*) FROM blocked_emails"); n != 0 {
			t.Fatal("an account that was not muted was blocked")
		}
	})

	t.Run("SV-PRIV-05 TestDelete_RecomputesStatus: after the commit the places of the person's reports are handed to every recompute hook [REQ-14][REQ-08]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, false)
		var mu sync.Mutex
		var got []string
		restore := setHooks(nil)
		defer setHooks(restore)
		OnPlacesChanged("test", func(ctx context.Context, d *store.DB, now time.Time, ids []string) error {
			mu.Lock()
			defer mu.Unlock()
			// Called after the commit: the reports are already gone.
			var n int
			d.R.QueryRow("SELECT count(*) FROM reports WHERE user_id = 1").Scan(&n)
			if n != 0 {
				return errors.New("called before the commit")
			}
			got = append(got, ids...)
			return nil
		})
		res, err := DeleteAccount(ctx, db, secret, 1, t0)
		if err != nil {
			t.Fatal(err)
		}
		sort.Strings(got)
		if strings.Join(got, ",") != "artwork-77,plaques-1201" || len(res.RecomputeErrors) != 0 {
			t.Fatalf("%v %v", got, res.RecomputeErrors)
		}
	})

	t.Run("SV-PRIV-06 deleting an account that does not exist changes nothing and says so [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, false)
		if _, err := DeleteAccount(ctx, db, secret, 99, t0); !errors.Is(err, ErrNoAccount) {
			t.Fatalf("%v", err)
		}
		if n := count(t, db, "SELECT count(*) FROM users"); n != 2 {
			t.Fatal("rows changed")
		}
	})
}

func TestDeletionRequests(t *testing.T) {
	ctx := context.Background()

	newRequest := func(t *testing.T, db *store.DB, user int64, now time.Time) Request {
		t.Helper()
		var req Request
		err := db.Tx(ctx, func(tx *sql.Tx) error {
			var err error
			req, err = NewRequestTx(ctx, tx, secret, user, now)
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
		return req
	}

	t.Run("SV-PRIV-10 a request has a 43-character link, a 6-digit code and 30 minutes; only hashes are stored [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, false)
		req := newRequest(t, db, 2, t0)
		if len(req.Link) != 43 || len(req.Code) != 6 || strings.Trim(req.Code, "0123456789") != "" || !req.ExpiresAt.Equal(t0.Add(30*time.Minute)) {
			t.Fatalf("%+v", req)
		}
		if m := mentions(t, db, req.Link); len(m) != 0 {
			t.Fatalf("link stored in %v", m)
		}
		var code []byte
		db.R.QueryRow("SELECT code_hash FROM deletions WHERE id = ?", req.ID).Scan(&code)
		if !bytes.Equal(code, tokens.MAC(secret, "deletion", req.ID, req.Code)) {
			t.Fatal("the code is not stored as HMAC(secret, id, code)")
		}
	})

	t.Run("SV-PRIV-11 TestDelete_InAppWithCode: the right code deletes the account and is used once [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, false)
		req := newRequest(t, db, 1, t0)
		res, err := ConfirmCode(ctx, db, secret, 1, req.Code, t0.Add(29*time.Minute))
		if err != nil || res.Removed.Devices != 2 {
			t.Fatalf("%+v %v", res, err)
		}
		if n := count(t, db, "SELECT count(*) FROM users WHERE id = 1"); n != 0 {
			t.Fatal("not deleted")
		}
	})

	t.Run("SV-PRIV-12 TestDelete_WrongCodeFiveTimes: five wrong codes kill the request, even for the right code afterwards [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, false)
		req := newRequest(t, db, 1, t0)
		wrong := "000000"
		if wrong == req.Code {
			wrong = "111111"
		}
		for i := 0; i < 5; i++ {
			if _, err := ConfirmCode(ctx, db, secret, 1, wrong, t0); !errors.Is(err, ErrCodeInvalid) {
				t.Fatalf("try %d: %v", i, err)
			}
		}
		if _, err := ConfirmCode(ctx, db, secret, 1, req.Code, t0); !errors.Is(err, ErrCodeInvalid) {
			t.Fatalf("the right code after five wrong ones: %v", err)
		}
		if n := count(t, db, "SELECT count(*) FROM users WHERE id = 1"); n != 1 {
			t.Fatal("deleted")
		}
		// Four wrong then right still works.
		req = newRequest(t, db, 1, t0)
		for i := 0; i < 4; i++ {
			ConfirmCode(ctx, db, secret, 1, "abc", t0)
		}
		if _, err := ConfirmCode(ctx, db, secret, 1, req.Code, t0); err != nil {
			t.Fatalf("after four wrong: %v", err)
		}
	})

	t.Run("SV-PRIV-13 TestDelete_CodeExpires: a code is refused at 30 minutes [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, false)
		req := newRequest(t, db, 1, t0)
		if _, err := ConfirmCode(ctx, db, secret, 1, req.Code, t0.Add(30*time.Minute)); !errors.Is(err, ErrCodeInvalid) {
			t.Fatalf("%v", err)
		}
	})

	t.Run("SV-PRIV-14 TestDelete_AnotherRequestCancelsNone: a stranger who types the address in the public form does not cancel the link or the code the owner has; three requests are open at most, and wrong codes count against all of them (I-81) [REQ-14]", func(t *testing.T) {
		for _, by := range []string{"link", "code"} {
			db := openDB(t)
			world(t, db, false)
			first := newRequest(t, db, 1, t0)
			second := newRequest(t, db, 1, t0.Add(time.Minute))
			newRequest(t, db, 1, t0.Add(2*time.Minute))
			newRequest(t, db, 1, t0.Add(3*time.Minute))
			if _, err := ConfirmLink(ctx, db, secret, first.Link, t0.Add(4*time.Minute)); !errors.Is(err, ErrLinkInvalid) {
				t.Fatalf("the oldest of four: %v", err)
			}
			var err error
			if by == "link" {
				_, err = ConfirmLink(ctx, db, secret, second.Link, t0.Add(4*time.Minute))
			} else {
				_, err = ConfirmCode(ctx, db, secret, 1, second.Code, t0.Add(4*time.Minute))
			}
			if err != nil {
				t.Fatalf("the owner's %s after two more requests: %v", by, err)
			}
		}
		db := openDB(t)
		world(t, db, false)
		newRequest(t, db, 1, t0)
		req := newRequest(t, db, 1, t0)
		for range 5 {
			ConfirmCode(ctx, db, secret, 1, "abc", t0)
		}
		if _, err := ConfirmLink(ctx, db, secret, req.Link, t0); !errors.Is(err, ErrLinkInvalid) {
			t.Fatalf("after five wrong codes: %v", err)
		}
	})

	t.Run("SV-PRIV-15 TestDelete_WebLinkOnce: a link deletes once; again, malformed, unknown or expired it is link_invalid [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, false)
		req := newRequest(t, db, 1, t0)
		exp := newRequest(t, db, 2, t0)
		if _, err := ConfirmLink(ctx, db, secret, req.Link, t0); err != nil {
			t.Fatal(err)
		}
		for _, l := range []string{req.Link, "short", tokens.New(32)} {
			if _, err := ConfirmLink(ctx, db, secret, l, t0); !errors.Is(err, ErrLinkInvalid) {
				t.Fatalf("%q: %v", l, err)
			}
		}
		if _, err := ConfirmLink(ctx, db, secret, exp.Link, t0.Add(31*time.Minute)); !errors.Is(err, ErrLinkInvalid) {
			t.Fatalf("expired: %v", err)
		}
	})
}

// exportOf decodes an export.
func exportOf(t *testing.T, db *store.DB, user int64) (map[string]any, string) {
	t.Helper()
	var buf bytes.Buffer
	if err := WriteExport(context.Background(), db.R, user, t0, ExportOptions{}, &buf); err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(buf.Bytes(), &m); err != nil {
		t.Fatalf("not JSON: %v\n%s", err, buf.String())
	}
	return m, buf.String()
}

func TestExport(t *testing.T) {
	t.Run("SV-PRIV-20 TestExport_ContainsEverythingStored: every value held about the person is in the export, and every table holding a person's rows is exported or listed with the reason it is not [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, false)
		m, raw := exportOf(t, db, 1)
		if m["format"] != "interesting-rocks-export-1" || m["exportedDay"] != "2026-12-08" {
			t.Fatalf("%v %v", m["format"], m["exportedDay"])
		}
		acc := m["account"].(map[string]any)
		if acc["email"] != aliceEmail || acc["createdDay"] != "2026-12-06" {
			t.Fatalf("%v", acc)
		}
		for key, n := range map[string]int{"devices": 2, "visited": 2, "wishlist": 1, "reports": 2, "suggestions": 5} {
			if l, _ := m[key].([]any); len(l) != n {
				t.Errorf("%s: %d entries, want %d", key, len(l), n)
			}
		}
		for _, want := range []string{
			"devAlice1aaaaaaa", "Pixel of devAlice2aaaaaaa", `"platform":"android"`, `"appVersion":"1.2.3"`, `"lastSeenDay":"2025-12-08"`,
			`"placeId":"wells-9","present":false`, `"pos":[51.5073,-0.1276]`, `"name":"Name of artwork-77"`, `"day":"2026-12-01"`,
			"0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e01", "Moss on the lower half, seen by 1", `"status":"withdrawn"`,
			`{"part":"note","review":"pending"}`, `{"part":"position","review":"accepted"}`,
			"Source declined", "https://example.org/accepted", "Covers seen", "Why done", `"iRunIt":true`, `"contactOk":true`, `"licence":"ogl"`,
		} {
			if !strings.Contains(raw, want) {
				t.Errorf("export lacks %s", want)
			}
		}
		if m["sharedVisits"] != nil {
			t.Errorf("no visit is shared, and the export says %v", m["sharedVisits"])
		}
		if _, err := db.W.Exec(`INSERT INTO visit_shares(key, user_id, place_id, day, report_id, photo_id, comment_id, credit, words, created_at) VALUES ('KEYofAliceSharedVisit1', 1, 'artwork-77', '2026-12-01', 'report-id-1', 'photo-id-1', 'comment-id-1', 'Alice A.', 'Worth the climb.', 1796688000),
			('KEYofSomeoneElsesVisit', 2, 'artwork-77', '2026-12-02', NULL, NULL, NULL, '', '', 1796688000)`); err != nil {
			t.Fatal(err)
		}
		m, raw = exportOf(t, db, 1)
		if got := fmt.Sprint(m["sharedVisits"]); !strings.HasPrefix(got, "[map[") || strings.Count(got, "map[") != 1 || !strings.Contains(raw, `/visit/KEYofAliceSharedVisit1","placeId":"artwork-77","day":"2026-12-01","report":"report-id-1","photo":"photo-id-1","comment":"comment-id-1","credit":"Alice A.","words":"Worth the climb.","createdDay":"2026-12-08"}`) {
			t.Errorf("shared visits: %s", got)
		}
		// Every table with a link to a person: exported, or not, with the reason.
		exported := map[string]string{
			"users": "account", "devices": "devices", "sync_items": "visited and wishlist", "reports": "reports",
			"report_parts": "reports[].parts", "suggestions": "suggestions", "photos": "photos", "proposals": "places",
			"comments": "comments", "visit_shares": "sharedVisits",
		}
		notExported := map[string]string{
			"logins":       "a sign-in in progress: a hash and the address already in account, gone 24 hours after expiry",
			"deletions":    "a deletion in progress: hashes only, gone within a day",
			"web_sessions": "a reviewer's browser session: a hash only, 12 hours",
		}
		for _, uc := range userColumns(t, db) {
			if _, ok := exported[uc[0]]; ok {
				continue
			}
			if _, ok := notExported[uc[0]]; ok {
				continue
			}
			t.Errorf("table %s holds rows of a person (%s) and is neither exported nor listed with a reason", uc[0], uc[1])
		}
	})

	t.Run("SV-PRIV-21 TestExport_OnlyOwnData: nothing of another account is in the export [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		world(t, db, false)
		_, raw := exportOf(t, db, 1)
		for _, other := range []string{bobEmail, "devBob1bbbbbbbbb", "Bob source", "seen by 2", "5c2c3d4e03"} {
			if strings.Contains(raw, other) {
				t.Errorf("export holds %s", other)
			}
		}
		_, raw = exportOf(t, db, 2)
		if strings.Contains(raw, aliceEmail) || !strings.Contains(raw, bobEmail) {
			t.Fatal("bob's export is wrong")
		}
	})

	t.Run("SV-PRIV-22 an export of an account that does not exist is an error before anything is written [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		var buf bytes.Buffer
		if err := WriteExport(context.Background(), db.R, 5, t0, ExportOptions{Photos: true}, &buf); !errors.Is(err, ErrNoAccount) || buf.Len() != 0 {
			t.Fatalf("%v %q", err, buf.String())
		}
	})
}
