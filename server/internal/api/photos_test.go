package api_test

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"interestingrocks/internal/api"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/review"
	"interestingrocks/internal/store"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

// Photos, build step 2 of docs/app/design/photos.md: upload (E29), own photos (E30 to E32), a place's photos (E33),
// the public files (E35), the feature flag of E03, the limits and the disk budget.

func photosOn(t *testing.T, env ...map[string]string) *testutil.Harness {
	t.Helper()
	kv := map[string]string{"PHOTOS_ENABLED": "1"}
	for _, e := range env {
		for k, v := range e {
			kv[k] = v
		}
	}
	return testutil.New(t, testutil.WithEnv(kv))
}

// photoID is the n-th UUIDv7 made at the harness's start time.
func photoID(n int) string {
	ms := fmt.Sprintf("%012x", testutil.StartTime.UnixMilli())
	return fmt.Sprintf("%s-%s-7000-8000-%012x", ms[:8], ms[8:12], n)
}

func sum256(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

// photoRec is a valid record for the file, for place plaques-1201.
func photoRec(n int, file []byte) map[string]any {
	return map[string]any{
		"v": 1, "id": photoID(n),
		"place":    map[string]any{"id": "plaques-1201", "layer": "plaques", "name": "Blue plaque, Ada Lovelace", "pos": []float64{51.5073, -0.1276}},
		"takenDay": "2026-12-08", "source": "camera",
		"pos":    map[string]any{"lat": 51.50744, "lon": -0.12772, "accuracyM": 8, "from": "phone"},
		"credit": "Ada L.", "licence": "CC-BY-SA-4.0",
		"agreement": map[string]any{"version": 1, "atMs": testutil.StartTime.UnixMilli() - 60000},
		"sha256":    sum256(file), "bytes": len(file),
	}
}

type mpart struct {
	name, filename string
	data           []byte
}

func multipartOf(t *testing.T, parts ...mpart) (string, []byte) {
	t.Helper()
	var b bytes.Buffer
	w := multipart.NewWriter(&b)
	for _, p := range parts {
		hdr := textproto.MIMEHeader{}
		if p.filename != "" {
			hdr.Set("Content-Disposition", fmt.Sprintf(`form-data; name="%s"; filename="%s"`, p.name, p.filename))
			hdr.Set("Content-Type", "image/jpeg")
		} else {
			hdr.Set("Content-Disposition", fmt.Sprintf(`form-data; name="%s"`, p.name))
		}
		pw, err := w.CreatePart(hdr)
		if err != nil {
			t.Fatal(err)
		}
		pw.Write(p.data)
	}
	w.Close()
	return w.FormDataContentType(), b.Bytes()
}

func uploadParts(h *testutil.Harness, token string, parts ...mpart) *testutil.Response {
	h.T.Helper()
	ct, body := multipartOf(h.T, parts...)
	return h.Do("POST", "/v1/photos", token, nil, testutil.RawBody(ct, string(body)))
}

func upload(h *testutil.Harness, token string, rec map[string]any, file []byte, mods ...testutil.Mod) *testutil.Response {
	h.T.Helper()
	rj, _ := json.Marshal(rec)
	ct, body := multipartOf(h.T, mpart{"record", "", rj}, mpart{"file", "photo.jpg", file})
	return h.Do("POST", "/v1/photos", token, nil, append(mods, testutil.RawBody(ct, string(body)))...)
}

// fromHouse is a client address of its own for each n.
func fromHouse(n int) testutil.Mod { return testutil.Remote(fmt.Sprintf("198.51.100.%d:4000", 10+n)) }

func plainJPEG(t *testing.T) []byte { return fixtures.Read(t, "photos/images/plain.jpg") }

func dirFiles(t *testing.T, dir string) []string {
	t.Helper()
	ents, err := os.ReadDir(dir)
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	var out []string
	for _, e := range ents {
		out = append(out, e.Name())
	}
	return out
}

func photoDir(h *testutil.Harness) string { return h.Cfg.PhotoDir }

func photoOf(t *testing.T, r *testutil.Response) map[string]any {
	t.Helper()
	p, ok := r.JSON()["photo"].(map[string]any)
	if !ok {
		t.Fatalf("no photo in %d %s", r.Status, r.Raw)
	}
	return p
}

func TestPhotos_Migration(t *testing.T) {
	t.Run("SV-PHOTO-01 migration 0005 on a database holding rows of every earlier table keeps them, and every read of the photo package runs [REQ-22]", func(t *testing.T) {
		raw, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "m.db")+"?_pragma=foreign_keys(1)")
		if err != nil {
			t.Fatal(err)
		}
		defer raw.Close()
		raw.SetMaxOpenConns(1)
		now := time.Unix(1796724900, 0)
		if err := store.MigrateUpTo(raw, 4, now); err != nil {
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
		if err := store.MigrateUpTo(raw, 5, now); err != nil {
			t.Fatalf("0005: %v", err)
		}
		after := count()
		for tbl, n := range before {
			if want := n + map[bool]int{true: 1}[tbl == "schema_migrations"]; after[tbl] != want {
				t.Errorf("%s: %d rows after 0005, %d before", tbl, after[tbl], n)
			}
		}
		if _, ok := after["photos"]; !ok {
			t.Fatal("no photos table")
		}
		if _, ok := after["photo_flags"]; !ok {
			t.Fatal("no photo_flags table")
		}
		// A row in every photo state and a flag, then every registered read of the photo package.
		for i, st := range []string{"pending", "accepted", "rejected", "removed", "taken_down", "expired"} {
			if _, err := raw.Exec(`INSERT INTO photos(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, taken_day, source,
				credit, licence, agreement, agreed_at, sha256, width, height, disk_bytes, state, created_at)
				VALUES (?, 1, ?, 'p1', 'plaques', 'P', 5150730, -12760, '2026-12-01', 'camera', 'Ada', 'CC-BY-SA-4.0', 1, 100, x'00', 10, 10, 0, ?, 100)`,
				fmt.Sprint("id", i), fmt.Sprint("key", i), st); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := raw.Exec(`INSERT INTO photo_flags(photo_seq, device_id, reason, created_at) VALUES (2, 'dev1', 'other', 100)`); err != nil {
			t.Fatal(err)
		}
		if _, err := raw.Exec(`DELETE FROM users WHERE id = 1`); err != nil {
			t.Fatal(err)
		}
		if n := 0; raw.QueryRow("SELECT count(*) FROM photos").Scan(&n) == nil && n != 0 {
			t.Errorf("deleting the account left %d photo rows", n)
		}
		qs := map[string]string{}
		for name, q := range store.RegisteredQueries() {
			if strings.HasPrefix(name, "photo.") {
				qs[name] = q
			}
		}
		if len(qs) < 5 {
			t.Fatalf("only %d photo queries registered", len(qs))
		}
		if errs := store.CheckQueries(raw, qs); len(errs) > 0 {
			t.Fatalf("photo queries that do not run: %v", errs)
		}
	})
}

func TestPhotos_Upload(t *testing.T) {
	t.Run("SV-PHOTO-02 upload is 201; a repeat is 200 without its file part being read; the same id with another SHA-256 is 409 [REQ-22]", func(t *testing.T) {
		h := photosOn(t)
		d := rkAccount(h, alice)
		file := plainJPEG(t)
		r := upload(h, d.Token, photoRec(1, file), file)
		if r.Status != 201 {
			t.Fatalf("upload %d %s", r.Status, r.Raw)
		}
		p := photoOf(t, r)
		key, _ := p["key"].(string)
		if p["id"] != photoID(1) || p["state"] != "pending" || len(key) != 22 || p["placeId"] != "plaques-1201" || p["w"] != 96.0 || p["h"] != 64.0 ||
			p["credit"] != "Ada L." || p["takenDay"] != "2026-12-08" || p["createdDay"] != "2026-12-08" || p["url"] != nil {
			t.Fatalf("item %s", r.Raw)
		}
		if pos, _ := p["pos"].(map[string]any); pos["lat"] != 51.50744 || pos["accuracyM"] != 8.0 || pos["from"] != "phone" {
			t.Fatalf("own pos %v", p["pos"])
		}
		files := dirFiles(t, filepath.Join(photoDir(h), "files"))
		if strings.Join(files, ",") != key+"-d.jpg,"+key+"-t.jpg" {
			t.Fatalf("files %v", files)
		}
		if left := dirFiles(t, filepath.Join(photoDir(h), "tmp")); len(left) != 0 {
			t.Fatalf("temporary files left: %v", left)
		}
		if n := h.SQLInt("SELECT disk_bytes FROM photos"); n < 100 {
			t.Fatalf("disk_bytes %d", n)
		}

		// The repeat carries a file part a decoder would refuse: it is answered from the row before the file is read.
		rj, _ := json.Marshal(photoRec(1, file))
		again := uploadParts(h, d.Token, mpart{"record", "", rj}, mpart{"file", "photo.jpg", []byte("never read")})
		if again.Status != 200 || string(again.Raw) != string(r.Raw) {
			t.Fatalf("repeat %d %s", again.Status, again.Raw)
		}
		other := append([]byte{}, file...)
		other = append(other, 0)
		c := upload(h, d.Token, photoRec(1, other), other)
		if c.Status != 409 || c.Str("error") != "id_conflict" {
			t.Fatalf("other content %d %s", c.Status, c.Raw)
		}
		if n := h.SQLInt("SELECT count(*) FROM photos"); n != 1 {
			t.Fatalf("%d rows", n)
		}
		// Another account may use the same id: ids are unique per account.
		e := rkAccount(h, bob)
		if r := upload(h, e.Token, photoRec(1, file), file); r.Status != 201 {
			t.Fatalf("same id, other account: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-PHOTO-03 signed out 401 or 403; with PHOTOS_ENABLED empty every photo route is 404 and E03 has no features; a muted author is answered the same [REQ-22]", func(t *testing.T) {
		h := photosOn(t)
		file := plainJPEG(t)
		anon := h.NewDevice()
		if r := upload(h, anon.Token, photoRec(1, file), file); r.Status != 403 || r.Str("error") != "not_signed_in" {
			t.Fatalf("anonymous device %d %s", r.Status, r.Raw)
		}
		if r := upload(h, "", photoRec(1, file), file); r.Status != 401 {
			t.Fatalf("no bearer %d", r.Status)
		}
		for _, p := range []string{"/v1/me/photos", "/v1/me/photos/" + photoID(1) + "/image?size=t"} {
			if r := h.Do("GET", p, anon.Token, nil); r.Status != 403 {
				t.Fatalf("%s anonymous %d", p, r.Status)
			}
		}
		if r := h.Do("GET", "/v1/me", anon.Token, nil); fmt.Sprint(r.JSON()["features"]) != "map[photos:true]" {
			t.Fatalf("E03 with photos on: %s", r.Raw)
		}

		// A muted author's upload is answered exactly as anyone's.
		m := rkAccount(h, "mallory@example.org")
		h.MustExec("UPDATE users SET muted_at = 1 WHERE email = 'mallory@example.org'")
		if r := upload(h, m.Token, photoRec(2, file), file); r.Status != 201 || photoOf(t, r)["state"] != "pending" {
			t.Fatalf("muted author %d %s", r.Status, r.Raw)
		}

		off := testutil.New(t)
		d := rkAccount(off, alice)
		if r := upload(off, d.Token, photoRec(1, file), file); r.Status != 404 || r.Str("error") != "not_found" {
			t.Fatalf("off: upload %d %s", r.Status, r.Raw)
		}
		for _, c := range [][2]string{
			{"GET", "/v1/me/photos"}, {"GET", "/v1/me/photos/" + photoID(1) + "/image?size=d"}, {"DELETE", "/v1/photos/" + photoID(1)},
			{"GET", "/v1/places/plaques-1201/photos"}, {"GET", "/photos/AAAAAAAAAAAAAAAAAAAAAA-d.jpg"}, {"HEAD", "/photos/AAAAAAAAAAAAAAAAAAAAAA-t.jpg"},
		} {
			if r := off.Do(c[0], c[1], d.Token, nil); r.Status != 404 {
				t.Errorf("off: %s %s %d %s", c[0], c[1], r.Status, r.Raw)
			}
		}
		if r := off.Do("GET", "/v1/me", d.Token, nil); r.JSON()["features"] != nil || strings.Contains(string(r.Raw), "photos") {
			t.Fatalf("off: E03 %s", r.Raw)
		}
		pre := off.Do("OPTIONS", "/v1/photos", "", nil, testutil.Header("Origin", "https://localhost"), testutil.Header("Access-Control-Request-Method", "POST"))
		if pre.Header.Get("Access-Control-Allow-Origin") != "" {
			t.Fatalf("off: the preflight was answered")
		}
		if _, err := os.Stat(off.Cfg.PhotoDir); !os.IsNotExist(err) {
			t.Fatalf("off: the photo folder was made (%v)", err)
		}
		for _, rt := range off.Server.Routes() {
			if strings.Contains(rt.Pattern, "photo") {
				t.Errorf("off: route %s", rt.Pattern)
			}
		}
	})

	t.Run("SV-PHOTO-04 by HTTP: a PNG, a renamed text file and a broken JPEG are 422 bad_image; record after file is 400; not multipart is 415 [REQ-22]", func(t *testing.T) {
		h := photosOn(t)
		d := rkAccount(h, alice)
		for i, name := range []string{"not-a-jpeg.png", "text-named.jpg", "broken.jpg", "not-a-jpeg.heic"} {
			f := fixtures.Read(t, "photos/images/"+name)
			r := upload(h, d.Token, photoRec(10+i, f), f)
			if r.Status != 422 || r.Str("error") != "bad_image" {
				t.Errorf("%s: %d %s", name, r.Status, r.Raw)
			}
		}
		file := plainJPEG(t)
		rj, _ := json.Marshal(photoRec(1, file))
		r := uploadParts(h, d.Token, mpart{"file", "photo.jpg", file}, mpart{"record", "", rj})
		if r.Status != 400 || r.Str("error") != "bad_request" || r.Str("field") != "record" {
			t.Fatalf("file first: %d %s", r.Status, r.Raw)
		}
		if r := uploadParts(h, d.Token, mpart{"record", "", rj}); r.Status != 400 || r.Str("field") != "file" {
			t.Fatalf("no file: %d %s", r.Status, r.Raw)
		}
		if r := uploadParts(h, d.Token, mpart{"record", "", []byte("{not json")}, mpart{"file", "p.jpg", file}); r.Status != 400 {
			t.Fatalf("bad record: %d %s", r.Status, r.Raw)
		}
		if r := h.Do("POST", "/v1/photos", d.Token, photoRec(1, file)); r.Status != 415 || r.Str("error") != "bad_content_type" {
			t.Fatalf("JSON body: %d %s", r.Status, r.Raw)
		}
		bad := photoRec(1, file)
		bad["credit"] = "ada@example.org"
		if r := upload(h, d.Token, bad, file); r.Status != 422 || r.Str("field") != "credit" || r.Str("reason") != "bad_format" {
			t.Fatalf("bad credit: %d %s", r.Status, r.Raw)
		}
		old := photoRec(1, file)
		old["agreement"] = map[string]any{"version": 0, "atMs": testutil.StartTime.UnixMilli()}
		if r := upload(h, d.Token, old, file); r.Status != 422 || r.Str("error") != "agreement_outdated" {
			t.Fatalf("old agreement: %d %s", r.Status, r.Raw)
		}
		if n := h.SQLInt("SELECT count(*) FROM photos"); n != 0 {
			t.Fatalf("%d rows", n)
		}
		if left := dirFiles(t, filepath.Join(photoDir(h), "tmp")); len(left) != 0 {
			t.Fatalf("temporary files left: %v", left)
		}
	})

	t.Run("SV-PHOTO-05 by HTTP: a record declaring over 8 MB is 422 out_of_range, a file that is over 8 MB is 413; over the pixel limit 422; a SHA-256 mismatch 422; nothing is left behind [REQ-22]", func(t *testing.T) {
		h := photosOn(t)
		d := rkAccount(h, alice)
		file := plainJPEG(t)
		rec := photoRec(1, file)
		rec["bytes"] = 8<<20 + 1
		if r := upload(h, d.Token, rec, file); r.Status != 422 || r.Str("error") != "invalid" || r.Str("field") != "bytes" || r.Str("reason") != "out_of_range" {
			t.Fatalf("declared 8 MB + 1: %d %s", r.Status, r.Raw)
		}
		big := append(append([]byte{}, file...), bytes.Repeat([]byte{0}, 8<<20+1-len(file))...)
		rec = photoRec(2, big)
		rec["bytes"] = 8 << 20
		if r := upload(h, d.Token, rec, big); r.Status != 413 || r.Str("error") != "too_large" {
			t.Fatalf("a file of 8 MB + 1: %d %s", r.Status, r.Raw)
		}
		hdr := fixtures.Read(t, "photos/images/header-25-mp.jpg")
		if r := upload(h, d.Token, photoRec(3, hdr), hdr); r.Status != 422 || r.Str("error") != "bad_image" {
			t.Fatalf("25 MP: %d %s", r.Status, r.Raw)
		}
		rec = photoRec(4, file)
		rec["sha256"] = sum256([]byte("another file"))
		if r := upload(h, d.Token, rec, file); r.Status != 422 || r.Str("error") != "invalid" || r.Str("field") != "sha256" || r.Str("reason") != "mismatch" {
			t.Fatalf("sha256 mismatch: %d %s", r.Status, r.Raw)
		}
		if n := h.SQLInt("SELECT count(*) FROM photos"); n != 0 {
			t.Fatalf("%d rows", n)
		}
		for _, sub := range []string{"tmp", "files"} {
			if left := dirFiles(t, filepath.Join(photoDir(h), sub)); len(left) != 0 {
				t.Fatalf("%s holds %v", sub, left)
			}
		}
		if r := upload(h, d.Token, photoRec(5, file), file); r.Status != 201 {
			t.Fatalf("a good upload after them: %d %s", r.Status, r.Raw)
		}
	})
}

// seedPhotos adds n rows for the account of email in a state, made at the given time, with no files.
func seedPhotos(h *testutil.Harness, email, state string, n int, report string, at time.Time) {
	h.T.Helper()
	uid := h.SQLInt("SELECT id FROM users WHERE email = ?", email)
	var rep any
	if report != "" {
		rep = report
	}
	for i := 0; i < n; i++ {
		k := fmt.Sprintf("seed%s%d_%d", state, at.Unix(), i)
		h.MustExec(`INSERT INTO photos(id, user_id, key, place_id, layer, place_name, place_lat5, place_lon5, report_id, taken_day, source,
			credit, licence, agreement, agreed_at, sha256, width, height, disk_bytes, state, created_at)
			VALUES (?, ?, ?, 'p1', 'plaques', 'P', 5150730, -12760, ?, '2026-12-01', 'camera', 'Ada', 'CC-BY-SA-4.0', 1, 100, x'00', 10, 10, 0, ?, ?)`,
			"seed-"+k, uid, k, rep, state, at.Unix())
	}
}

func TestPhotos_Limits(t *testing.T) {
	t.Run("SV-PHOTO-07 limits: four per visit log, 20 a day, 200 in all, 30 pending, sixteen uploads received at once, three from one address and one per account [REQ-22]", func(t *testing.T) {
		h := photosOn(t, map[string]string{"MAX_INFLIGHT": "64"}) // seventeen requests at once
		d := rkAccount(h, alice)
		file := plainJPEG(t)
		visit := photoID(900)
		for i := 1; i <= 5; i++ {
			rec := photoRec(i, file)
			rec["report"] = visit
			r := upload(h, d.Token, rec, file)
			if i <= 4 && r.Status != 201 {
				t.Fatalf("photo %d of the visit: %d %s", i, r.Status, r.Raw)
			}
			if i == 5 && (r.Status != 409 || r.Str("error") != "photo_limit" || r.Str("reason") != "per_visit") {
				t.Fatalf("fifth of the visit: %d %s", r.Status, r.Raw)
			}
		}
		// A removed photo of the visit makes room again.
		if r := h.Do("DELETE", "/v1/photos/"+photoID(1), d.Token, nil); r.Status != 200 {
			t.Fatalf("remove %d %s", r.Status, r.Raw)
		}
		rec := photoRec(5, file)
		rec["report"] = visit
		if r := upload(h, d.Token, rec, file); r.Status != 201 {
			t.Fatalf("after a removal: %d %s", r.Status, r.Raw)
		}

		// 20 a day, removed ones included: the 21st is 429 until the oldest is a day old.
		e := rkAccount(h, bob)
		seedPhotos(h, bob, "removed", 19, "", h.Clock.Now().Add(-2*time.Hour))
		if r := upload(h, e.Token, photoRec(30, file), file); r.Status != 201 {
			t.Fatalf("20th today: %d %s", r.Status, r.Raw)
		}
		r := upload(h, e.Token, photoRec(31, file), file)
		if r.Status != 429 || r.Str("error") != "rate_limited" || r.Header.Get("Retry-After") != fmt.Sprint(22*3600) {
			t.Fatalf("21st today: %d %s %s", r.Status, r.Raw, r.Header.Get("Retry-After"))
		}
		h.Clock.Advance(22*time.Hour + time.Second)
		if r := upload(h, e.Token, photoRec(31, file), file); r.Status != 201 {
			t.Fatalf("after the oldest left the day: %d %s", r.Status, r.Raw)
		}

		// 200 pending or accepted in all; 30 pending.
		c := rkAccount(h, "carol@example.org")
		seedPhotos(h, "carol@example.org", "accepted", 200, "", h.Clock.Now().Add(-48*time.Hour))
		if r := upload(h, c.Token, photoRec(40, file), file); r.Status != 409 || r.Str("reason") != "total" {
			t.Fatalf("201st: %d %s", r.Status, r.Raw)
		}
		h.MustExec("UPDATE photos SET state = 'rejected' WHERE key LIKE 'seedaccepted%' AND rowid IN (SELECT rowid FROM photos WHERE key LIKE 'seedaccepted%' LIMIT 1)")
		if r := upload(h, c.Token, photoRec(40, file), file); r.Status != 201 {
			t.Fatalf("after one was rejected: %d %s", r.Status, r.Raw)
		}
		p := rkAccount(h, "pat@example.org")
		seedPhotos(h, "pat@example.org", "pending", 30, "", h.Clock.Now().Add(-48*time.Hour))
		if r := upload(h, p.Token, photoRec(50, file), file); r.Status != 409 || r.Str("error") != "photo_limit" || r.Str("reason") != "pending" {
			t.Fatalf("31st pending: %d %s", r.Status, r.Raw)
		}

		// Uploads received at once: sixteen in the server (photo.MaxReceiving), three of them from one address (I-81),
		// one per account; the next is 503 busy with Retry-After 30.
		var accounts []testutil.Device
		for i := 1; i <= photo.MaxReceiving+1; i++ {
			h.Clock.Advance(3 * time.Minute) // the limits on registering devices and signing in, from the harness's one address
			accounts = append(accounts, rkAccount(h, fmt.Sprintf("u%d@example.org", i)))
		}
		held := photo.MaxReceiving
		entered := make(chan struct{}, held+2)
		release := make(chan struct{})
		restore := api.SetPhotoUploadHook(func() {
			entered <- struct{}{}
			<-release
		})
		defer restore()
		var wg sync.WaitGroup
		results := make([]*testutil.Response, held)
		for i := range held {
			wg.Add(1)
			go func() {
				defer wg.Done()
				results[i] = upload(h, accounts[i].Token, photoRec(60+i, file), file, fromHouse(i/3))
			}()
		}
		for range held {
			<-entered
		}
		for _, c := range []struct {
			who string
			tok string
		}{{"one more account", accounts[held].Token}, {"the first account again", accounts[0].Token}} {
			r := upload(h, c.tok, photoRec(99, file), file, fromHouse(50))
			if r.Status != 503 || r.Str("error") != "busy" || r.Header.Get("Retry-After") != "30" {
				t.Errorf("%s while sixteen upload: %d %s", c.who, r.Status, r.Raw)
			}
		}
		close(release)
		wg.Wait()
		for i, r := range results {
			if r.Status != 201 {
				t.Errorf("held upload %d: %d %s", i, r.Status, r.Raw)
			}
		}
		restore()
		if r := upload(h, accounts[held].Token, photoRec(99, file), file); r.Status != 201 {
			t.Fatalf("after them: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-PHOTO-07 the photo_user limiter: ten uploads at once, then one a minute [REQ-22]", func(t *testing.T) {
		h := photosOn(t)
		d := rkAccount(h, alice)
		file := plainJPEG(t)
		for i := 1; i <= 10; i++ {
			if r := upload(h, d.Token, photoRec(i, file), file); r.Status != 201 {
				t.Fatalf("upload %d: %d %s", i, r.Status, r.Raw)
			}
		}
		if r := upload(h, d.Token, photoRec(11, file), file); r.Status != 429 {
			t.Fatalf("11th at once: %d %s", r.Status, r.Raw)
		}
		h.Clock.Advance(61 * time.Second)
		if r := upload(h, d.Token, photoRec(11, file), file); r.Status != 201 {
			t.Fatalf("a minute later: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-PHOTO-08 the disk budget and the free-space floor: 503 photos_full with Retry-After 21600, nothing written, the temporary file gone, one log line a day [REQ-22]", func(t *testing.T) {
		file := plainJPEG(t)
		room := photo.BudgetRoomMB // 88 MB since review 4 (S5): eight files being received and their copies; it was 3
		for _, env := range []map[string]string{{"PHOTO_BUDGET_MB": fmt.Sprint(room)}, {"PHOTO_MIN_FREE_MB": "999999999"}} {
			h := photosOn(t, env)
			d := rkAccount(h, alice)
			for i := 1; i <= 2; i++ {
				r := upload(h, d.Token, photoRec(i, file), file)
				if r.Status != 503 || r.Str("error") != "photos_full" || r.Header.Get("Retry-After") != "21600" {
					t.Fatalf("%v: %d %s", env, r.Status, r.Raw)
				}
			}
			if n := h.SQLInt("SELECT count(*) FROM photos"); n != 0 {
				t.Fatalf("%v: %d rows", env, n)
			}
			for _, sub := range []string{"tmp", "files"} {
				if left := dirFiles(t, filepath.Join(photoDir(h), sub)); len(left) != 0 {
					t.Fatalf("%v: %s holds %v", env, sub, left)
				}
			}
			if n := strings.Count(h.Logs.String(), `"msg":"photos full"`); n != 1 {
				t.Fatalf("%v: %d log lines, want one", env, n)
			}
			h.Clock.Advance(25 * time.Hour)
			upload(h, d.Token, photoRec(3, file), file)
			if n := strings.Count(h.Logs.String(), `"msg":"photos full"`); n != 2 {
				t.Fatalf("%v: %d log lines on the next day, want two", env, n)
			}
		}
		// Under the budget by the room of the uploads in progress: accepted.
		h := photosOn(t, map[string]string{"PHOTO_BUDGET_MB": fmt.Sprint(room + 1)})
		d := rkAccount(h, alice)
		if r := upload(h, d.Token, photoRec(1, file), file); r.Status != 201 {
			t.Fatalf("%d MB budget, empty: %d %s", room+1, r.Status, r.Raw)
		}
		h.MustExec("UPDATE photos SET disk_bytes = ?", 1<<20)
		if r := upload(h, d.Token, photoRec(2, file), file); r.Status != 503 {
			t.Fatalf("1 MB used of %d: %d %s", room+1, r.Status, r.Raw)
		}
	})
}

// setState puts a photo in a state as the review step would (that step is not built yet).
func setState(h *testutil.Harness, key, state string, decidedAt time.Time) {
	h.T.Helper()
	h.MustExec("UPDATE photos SET state = ?, decided_at = ? WHERE key = ?", state, decidedAt.Unix(), key)
}

func TestPhotos_Public(t *testing.T) {
	t.Run("SV-PHOTO-09 E35 serves accepted photos only: pending, rejected, removed, hidden and a muted author's give the same 404 [REQ-22]", func(t *testing.T) {
		h := photosOn(t)
		d := rkAccount(h, alice)
		file := plainJPEG(t)
		keys := []string{}
		for i := 1; i <= 6; i++ {
			keys = append(keys, photoOf(t, upload(h, d.Token, photoRec(i, file), file))["key"].(string))
		}
		now := h.Clock.Now()
		setState(h, keys[0], "accepted", now)
		r := h.Do("GET", "/photos/"+keys[0]+"-d.jpg", "", nil)
		if r.Status != 200 || r.Header.Get("Content-Type") != "image/jpeg" || r.Header.Get("Cache-Control") != "public, max-age=3600" ||
			r.Header.Get("Cross-Origin-Resource-Policy") != "cross-origin" || r.Header.Get("X-Content-Type-Options") != "nosniff" ||
			!strings.HasPrefix(r.Header.Get("ETag"), `"`) || !bytes.HasPrefix(r.Raw, []byte{0xff, 0xd8, 0xff}) {
			t.Fatalf("accepted: %d %v", r.Status, r.Header)
		}
		disk, _ := os.ReadFile(filepath.Join(photoDir(h), "files", keys[0]+"-d.jpg"))
		if !bytes.Equal(disk, r.Raw) {
			t.Fatal("served bytes differ from the display copy")
		}
		if r := h.Do("GET", "/photos/"+keys[0]+"-t.jpg", "", nil); r.Status != 200 || len(r.Raw) == 0 {
			t.Fatalf("thumb %d", r.Status)
		}
		if r2 := h.Do("HEAD", "/photos/"+keys[0]+"-d.jpg", "", nil); r2.Status != 200 || len(r2.Raw) != 0 {
			t.Fatalf("HEAD %d %d", r2.Status, len(r2.Raw))
		}
		if r2 := h.Do("GET", "/photos/"+keys[0]+"-d.jpg", "", nil, testutil.Header("If-None-Match", r.Header.Get("ETag"))); r2.Status != 304 {
			t.Fatalf("If-None-Match %d", r2.Status)
		}

		setState(h, keys[1], "rejected", now)
		setState(h, keys[2], "accepted", now)
		h.MustExec("UPDATE photos SET hidden = 1 WHERE key = ?", keys[2])
		if r := h.Do("DELETE", "/v1/photos/"+photoID(4), d.Token, nil); r.Status != 200 {
			t.Fatalf("remove %d", r.Status)
		}
		m := rkAccount(h, "mallory@example.org")
		mk := photoOf(t, upload(h, m.Token, photoRec(9, file), file))["key"].(string)
		setState(h, mk, "accepted", now)
		h.MustExec("UPDATE users SET muted_at = 1 WHERE email = 'mallory@example.org'")
		s := rkAccount(h, "sandy@example.org")
		sk := photoOf(t, upload(h, s.Token, photoRec(10, file), file))["key"].(string)
		setState(h, sk, "accepted", now)
		h.MustExec("UPDATE users SET sandbox = 1 WHERE email = 'sandy@example.org'")

		h.Clock.Advance(time.Minute) // the data_ip limiter (20, then 20 a minute) refills
		var first string
		for name, k := range map[string]string{"pending": keys[4], "rejected": keys[1], "hidden": keys[2], "removed": keys[3], "muted": mk, "sandbox": sk,
			"unknown": "AAAAAAAAAAAAAAAAAAAAAA", "malformed": "x"} {
			for _, suffix := range []string{"-d.jpg", "-t.jpg"} {
				r := h.Do("GET", "/photos/"+k+suffix, d.Token, nil)
				if r.Status != 404 {
					t.Errorf("%s: %d", name, r.Status)
				}
				body := string(r.Raw)
				if first == "" {
					first = body
				} else if body != first {
					t.Errorf("%s: a different 404 body %s", name, body)
				}
			}
		}
		if r := h.Do("GET", "/photos/"+keys[0]+"-x.jpg", "", nil); r.Status != 404 {
			t.Errorf("another size: %d", r.Status)
		}
		// Unmuting brings the photo back at once (everything is read on each request).
		h.Clock.Advance(time.Minute)
		h.MustExec("UPDATE users SET muted_at = NULL WHERE email = 'mallory@example.org'")
		if r := h.Do("GET", "/photos/"+mk+"-d.jpg", "", nil); r.Status != 200 {
			t.Fatalf("unmuted: %d", r.Status)
		}
	})

	t.Run("SV-PHOTO-10 E33: accepted only, the most recently taken first whenever each was checked, at most 8, no position, id or email; author is not the review handle [REQ-22, REQ-14]", func(t *testing.T) {
		h := photosOn(t)
		d := rkAccount(h, alice)
		e := rkAccount(h, bob)
		file := plainJPEG(t)
		var keys []string
		for i := 1; i <= 10; i++ {
			rec := photoRec(i, file)
			if i == 9 {
				rec["takenDay"] = "2026-12-07" // the day before the others, and checked last of all
			}
			keys = append(keys, photoOf(t, upload(h, d.Token, rec, file))["key"].(string))
		}
		bk := photoOf(t, upload(h, e.Token, photoRec(1, file), file))["key"].(string)
		base := h.Clock.Now()
		for i, k := range keys[:9] {
			setState(h, k, "accepted", base.Add(time.Duration(i)*time.Minute))
		}
		setState(h, bk, "accepted", base.Add(-time.Hour)) // checked before all of them
		r := h.Do("GET", "/v1/places/plaques-1201/photos", d.Token, nil)
		if r.Status != 200 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		var body struct {
			Photos []map[string]any `json:"photos"`
			Day    string           `json:"day"`
		}
		json.Unmarshal(r.Raw, &body)
		if len(body.Photos) != 8 || body.Day != "2026-12-08" {
			t.Fatalf("%d photos, day %q", len(body.Photos), body.Day)
		}
		want := []string{bk, keys[7], keys[6], keys[5], keys[4], keys[3], keys[2], keys[1]}
		for i, p := range body.Photos {
			if p["key"] != want[i] {
				t.Errorf("place %d is %v, want %s", i, p["key"], want[i])
			}
			if p["url"] != testutil.PublicURL+"/photos/"+want[i]+"-d.jpg" || p["thumbUrl"] != testutil.PublicURL+"/photos/"+want[i]+"-t.jpg" ||
				p["credit"] != "Ada L." || p["licence"] != "CC-BY-SA-4.0" || p["w"] != 96.0 || p["h"] != 64.0 {
				t.Errorf("item %v", p)
			}
			for k := range p {
				switch k {
				case "key", "url", "thumbUrl", "w", "h", "credit", "licence", "author": // takenDay went on 11 December 2026 (finding P3)
				default:
					t.Errorf("E33 item carries %q", k)
				}
			}
		}
		for _, s := range []string{"51.507", "-0.127", "accuracy", alice, bob, photoID(1), "pos", "email"} {
			if strings.Contains(string(r.Raw), s) {
				t.Errorf("E33 holds %q", s)
			}
		}
		aAlice, aBob := body.Photos[1]["author"].(string), body.Photos[0]["author"].(string)
		if len(aAlice) != 12 || aAlice == aBob || body.Photos[2]["author"] != aAlice {
			t.Errorf("authors %q %q", aAlice, aBob)
		}
		aliceID := h.SQLInt("SELECT id FROM users WHERE email = ?", alice)
		if hd := review.Handle(h.Secret, aliceID); strings.Contains(aAlice, hd) || strings.Contains(hd, aAlice) {
			t.Errorf("author %q and review handle %q are linked", aAlice, hd)
		}
		// Hidden, and a muted author's, are left out at once; another place has none.
		h.MustExec("UPDATE photos SET hidden = 1 WHERE key = ?", keys[8])
		h.MustExec("UPDATE users SET muted_at = 1 WHERE email = ?", bob)
		r = h.Do("GET", "/v1/places/plaques-1201/photos", "", nil)
		if r.Status != 401 {
			t.Fatalf("no device: %d", r.Status)
		}
		r = h.Do("GET", "/v1/places/plaques-1201/photos", d.Token, nil)
		json.Unmarshal(r.Raw, &body)
		if len(body.Photos) != 8 || body.Photos[0]["key"] != keys[7] || body.Photos[7]["key"] != keys[0] {
			t.Fatalf("after hiding and muting: %s", r.Raw)
		}
		if r := h.Do("GET", "/v1/places/plaques-9/photos", d.Token, nil); r.Status != 200 || string(r.Raw) != "{\"day\":\"2026-12-08\",\"photos\":[]}\n" {
			t.Fatalf("empty place: %d %s", r.Status, r.Raw)
		}
		if r := h.Do("GET", "/v1/places/Not%20an%20id/photos", d.Token, nil); r.Status != 400 {
			t.Fatalf("bad place id: %d", r.Status)
		}
	})
}

func TestPhotos_Own(t *testing.T) {
	t.Run("SV-PHOTO-11 E30 and E31: the author sees every state and reason, newest first, page by page; another account gets 404 [REQ-22]", func(t *testing.T) {
		h := photosOn(t)
		d := rkAccount(h, alice)
		file := plainJPEG(t)
		states := []string{"pending", "accepted", "rejected", "removed", "taken_down", "expired"}
		keys := map[string]string{}
		for i, st := range states {
			rec := photoRec(i+1, file)
			if i%2 == 1 {
				rec["place"] = map[string]any{"id": "stones-7", "layer": "stones", "name": "Stone", "pos": []float64{54.1, -3.2}}
			}
			keys[st] = photoOf(t, upload(h, d.Token, rec, file))["key"].(string)
		}
		now := h.Clock.Now()
		setState(h, keys["accepted"], "accepted", now)
		setState(h, keys["rejected"], "rejected", now)
		h.MustExec("UPDATE photos SET reason = 'blurry', pos_lat5 = NULL, pos_lon5 = NULL, pos_acc_m = NULL, pos_from = NULL, disk_bytes = 0 WHERE key = ?", keys["rejected"])
		if r := h.Do("DELETE", "/v1/photos/"+photoID(4), d.Token, nil); r.Status != 200 {
			t.Fatal(r.Status)
		}
		setState(h, keys["taken_down"], "taken_down", now)
		setState(h, keys["expired"], "expired", now)

		r := h.Do("GET", "/v1/me/photos?limit=4", d.Token, nil)
		var page struct {
			Photos []map[string]any `json:"photos"`
			Next   *string          `json:"next"`
		}
		json.Unmarshal(r.Raw, &page)
		if r.Status != 200 || len(page.Photos) != 4 || page.Next == nil || page.Photos[0]["state"] != "expired" || page.Photos[3]["state"] != "rejected" {
			t.Fatalf("first page %d %s", r.Status, r.Raw)
		}
		if page.Photos[3]["reason"] != "blurry" || page.Photos[3]["pos"] != nil || page.Photos[2]["url"] != nil {
			t.Fatalf("rejected item %v", page.Photos[3])
		}
		r = h.Do("GET", "/v1/me/photos?limit=4&cursor="+*page.Next, d.Token, nil)
		json.Unmarshal(r.Raw, &page)
		if len(page.Photos) != 2 || page.Next != nil || page.Photos[0]["state"] != "accepted" || page.Photos[1]["state"] != "pending" {
			t.Fatalf("second page %s", r.Raw)
		}
		if page.Photos[0]["url"] != testutil.PublicURL+"/photos/"+keys["accepted"]+"-d.jpg" || page.Photos[0]["decidedDay"] != "2026-12-08" {
			t.Fatalf("accepted item %v", page.Photos[0])
		}
		r = h.Do("GET", "/v1/me/photos?place=stones-7", d.Token, nil)
		json.Unmarshal(r.Raw, &page)
		if len(page.Photos) != 3 {
			t.Fatalf("one place: %s", r.Raw)
		}
		for _, q := range []string{"?limit=0", "?limit=101", "?cursor=x", "?place=Bad%20Id"} {
			if r := h.Do("GET", "/v1/me/photos"+q, d.Token, nil); r.Status != 400 {
				t.Errorf("%s: %d", q, r.Status)
			}
		}

		// E31: the author's own copies of a pending or accepted photo, never stored by a cache.
		for _, st := range []string{"pending", "accepted"} {
			id := photoID(map[string]int{"pending": 1, "accepted": 2}[st])
			for _, size := range []string{"t", "d"} {
				r := h.Do("GET", "/v1/me/photos/"+id+"/image?size="+size, d.Token, nil)
				if r.Status != 200 || r.Header.Get("Content-Type") != "image/jpeg" || r.Header.Get("Cache-Control") != "private, no-store" ||
					!bytes.HasPrefix(r.Raw, []byte{0xff, 0xd8}) {
					t.Errorf("%s %s: %d %v", st, size, r.Status, r.Header)
				}
			}
		}
		for _, n := range []int{3, 4, 5, 6} {
			if r := h.Do("GET", "/v1/me/photos/"+photoID(n)+"/image?size=d", d.Token, nil); r.Status != 404 {
				t.Errorf("state of photo %d: %d", n, r.Status)
			}
		}
		if r := h.Do("GET", "/v1/me/photos/"+photoID(1)+"/image?size=x", d.Token, nil); r.Status != 400 {
			t.Errorf("size x: %d", r.Status)
		}
		e := rkAccount(h, bob)
		if r := h.Do("GET", "/v1/me/photos/"+photoID(1)+"/image?size=d", e.Token, nil); r.Status != 404 {
			t.Errorf("another account's photo: %d", r.Status)
		}
		r = h.Do("GET", "/v1/me/photos", e.Token, nil)
		if r.Status != 200 || string(r.Raw) != "{\"next\":null,\"photos\":[]}\n" {
			t.Errorf("another account's list: %s", r.Raw)
		}
	})

	t.Run("SV-PHOTO-12 E32 removes files and position at once; a repeat is 200; unknown is 404; the row goes 30 days later [REQ-22, REQ-14]", func(t *testing.T) {
		h := photosOn(t)
		d := rkAccount(h, alice)
		file := plainJPEG(t)
		p := photoOf(t, upload(h, d.Token, photoRec(1, file), file))
		key := p["key"].(string)
		setState(h, key, "accepted", h.Clock.Now())
		r := h.Do("DELETE", "/v1/photos/"+photoID(1), d.Token, nil)
		if r.Status != 200 || photoOf(t, r)["state"] != "removed" || photoOf(t, r)["pos"] != nil {
			t.Fatalf("remove %d %s", r.Status, r.Raw)
		}
		if f := dirFiles(t, filepath.Join(photoDir(h), "files")); len(f) != 0 {
			t.Fatalf("files left %v", f)
		}
		if n := h.SQLInt("SELECT count(*) FROM photos WHERE pos_lat5 IS NULL AND pos_lon5 IS NULL AND pos_acc_m IS NULL AND pos_from IS NULL AND disk_bytes = 0 AND state = 'removed'"); n != 1 {
			t.Fatal("position or bytes kept")
		}
		if r := h.Do("GET", "/photos/"+key+"-d.jpg", "", nil); r.Status != 404 {
			t.Fatalf("public file after removal %d", r.Status)
		}
		if r := h.Do("DELETE", "/v1/photos/"+photoID(1), d.Token, nil); r.Status != 200 || photoOf(t, r)["state"] != "removed" {
			t.Fatalf("repeat %d %s", r.Status, r.Raw)
		}
		if r := h.Do("DELETE", "/v1/photos/"+photoID(2), d.Token, nil); r.Status != 404 {
			t.Fatalf("unknown %d", r.Status)
		}
		e := rkAccount(h, bob)
		upload(h, e.Token, photoRec(5, file), file)
		if r := h.Do("DELETE", "/v1/photos/"+photoID(5), d.Token, nil); r.Status != 404 {
			t.Fatalf("another account's %d", r.Status)
		}
		h.Clock.Advance(29 * 24 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if n := h.SQLInt("SELECT count(*) FROM photos WHERE state = 'removed'"); n != 1 {
			t.Fatalf("29 days: %d removed rows", n)
		}
		h.Clock.Advance(2 * 24 * time.Hour)
		if err := h.Server.Prune(t.Context()); err != nil {
			t.Fatal(err)
		}
		if n := h.SQLInt("SELECT count(*) FROM photos WHERE state = 'removed'"); n != 0 {
			t.Fatalf("31 days: %d removed rows", n)
		}
		if n := h.SQLInt("SELECT count(*) FROM photos"); n != 1 {
			t.Fatalf("the other account's photo went too: %d", n)
		}
	})
}

func TestPhotos_Privacy(t *testing.T) {
	t.Run("SV-PHOTO-19 a position is never in E33, a public file or a log line [REQ-22, REQ-14]", func(t *testing.T) {
		h := photosOn(t)
		d := rkAccount(h, alice)
		file := fixtures.Read(t, "photos/images/gps.jpg")
		rec := photoRec(1, file)
		rec["pos"] = map[string]any{"lat": 51.43217, "lon": -2.61237, "accuracyM": 13, "from": "phone"}
		p := photoOf(t, upload(h, d.Token, rec, file))
		key := p["key"].(string)
		setState(h, key, "accepted", h.Clock.Now())
		pub := h.Do("GET", "/v1/places/plaques-1201/photos", d.Token, nil)
		var bodies [][]byte
		bodies = append(bodies, pub.Raw)
		for _, s := range []string{"-d.jpg", "-t.jpg"} {
			bodies = append(bodies, h.Do("GET", "/photos/"+key+s, "", nil).Raw)
		}
		bodies = append(bodies, []byte(h.Logs.String()))
		for i, b := range bodies {
			for _, s := range []string{"51.43", "5143217", "2.612", "261237", "Exif", "GPS", "51,30", "fixture"} {
				if bytes.Contains(b, []byte(s)) {
					t.Errorf("body %d holds %q", i, s)
				}
			}
		}
		// The author still sees it.
		if r := h.Do("GET", "/v1/me/photos", d.Token, nil); !strings.Contains(string(r.Raw), "51.43217") {
			t.Fatalf("own list without the position: %s", r.Raw)
		}
	})

	t.Run("SV-PHOTO-19 the GET routes of photos change nothing in the database (S-37) [REQ-22]", func(t *testing.T) {
		h := photosOn(t)
		d := rkAccount(h, alice)
		file := plainJPEG(t)
		key := photoOf(t, upload(h, d.Token, photoRec(1, file), file))["key"].(string)
		setState(h, key, "accepted", h.Clock.Now())
		h.Clock.Advance(48 * time.Hour)
		h.Do("GET", "/v1/me", d.Token, nil) // the one write a GET may make: last_seen_day
		before := h.Checksum(map[string][]string{"devices": {"last_seen_day"}})
		for _, p := range []string{"/v1/me/photos", "/v1/me/photos/" + photoID(1) + "/image?size=d", "/v1/places/plaques-1201/photos", "/photos/" + key + "-d.jpg"} {
			for _, m := range []string{"GET", "HEAD"} {
				h.Do(m, p, d.Token, nil)
			}
		}
		if after := h.Checksum(map[string][]string{"devices": {"last_seen_day"}}); after != before {
			t.Fatal("a GET changed the database")
		}
	})

	t.Run("SV-PHOTO-20 CORS: the preflight of E29 from both app origins allows POST with Authorization; the upload's answer names the origin; pages keep default-src 'none' [REQ-22]", func(t *testing.T) {
		h := photosOn(t)
		d := rkAccount(h, alice)
		file := plainJPEG(t)
		for i, origin := range []string{"https://localhost", "capacitor://localhost"} {
			pre := h.Do("OPTIONS", "/v1/photos", "", nil, testutil.Header("Origin", origin), testutil.Header("Access-Control-Request-Method", "POST"),
				testutil.Header("Access-Control-Request-Headers", "authorization"))
			if pre.Status != 204 || pre.Header.Get("Access-Control-Allow-Origin") != origin ||
				!strings.Contains(pre.Header.Get("Access-Control-Allow-Methods"), "POST") ||
				!strings.Contains(strings.ToLower(pre.Header.Get("Access-Control-Allow-Headers")), "authorization") {
				t.Fatalf("%s: %d %v", origin, pre.Status, pre.Header)
			}
			pre = h.Do("OPTIONS", "/v1/photos/"+photoID(1), "", nil, testutil.Header("Origin", origin), testutil.Header("Access-Control-Request-Method", "DELETE"))
			if pre.Status != 204 || pre.Header.Get("Access-Control-Allow-Origin") != origin {
				t.Fatalf("%s DELETE: %d", origin, pre.Status)
			}
			rj, _ := json.Marshal(photoRec(i+1, file))
			ct, body := multipartOf(t, mpart{"record", "", rj}, mpart{"file", "p.jpg", file})
			r := h.Do("POST", "/v1/photos", d.Token, nil, testutil.RawBody(ct, string(body)), testutil.Header("Origin", origin))
			if r.Status != 201 || r.Header.Get("Access-Control-Allow-Origin") != origin {
				t.Fatalf("%s upload: %d %v", origin, r.Status, r.Header)
			}
		}
		pre := h.Do("OPTIONS", "/v1/photos", "", nil, testutil.Header("Origin", "https://evil.example"), testutil.Header("Access-Control-Request-Method", "POST"))
		if pre.Header.Get("Access-Control-Allow-Origin") != "" {
			t.Fatal("another origin was allowed")
		}
		for _, p := range []string{"/privacy", "/account/delete"} {
			if r := h.Do("GET", p, "", nil); !strings.HasPrefix(r.Header.Get("Content-Security-Policy"), "default-src 'none'") {
				t.Errorf("%s: CSP %q", p, r.Header.Get("Content-Security-Policy"))
			}
		}
	})
}

func init() {
	deadlineLeft := func(w http.ResponseWriter, r *http.Request) {
		d, _ := r.Context().Deadline()
		api.WriteJSON(w, 200, map[string]float64{"left": time.Until(d).Seconds()})
	}
	api.RegisterFeature("zz-test-photos", func(s *api.Server) []api.Route {
		return []api.Route{
			{Pattern: "POST /v1/test/long", Who: api.Anyone, ReadTime: api.UploadReadTime, Handler: deadlineLeft},
			{Pattern: "POST /v1/test/short", Who: api.Anyone, Handler: deadlineLeft},
		}
	})
}

func TestPhotos_ReadTime(t *testing.T) {
	t.Run("SV-PHOTO-02 a route's own ReadTime: the upload's handler deadline is 120 s more than the 20 s of every other route [REQ-22]", func(t *testing.T) {
		h := testutil.New(t)
		long := h.Do("POST", "/v1/test/long", "", nil).JSON()["left"].(float64)
		short := h.Do("POST", "/v1/test/short", "", nil).JSON()["left"].(float64)
		if long < 135 || long > 140 || short < 15 || short > 20 {
			t.Fatalf("deadlines %.1f s and %.1f s, want 140 and 20", long, short)
		}
	})

	t.Run("SV-PHOTO-02 over a real socket an upload whose file part starts 11 s after its record is still taken: its read deadline is 120 s, not the 10 s body rule [REQ-22]", func(t *testing.T) {
		h := photosOn(t)
		d := rkAccount(h, alice)
		file := plainJPEG(t)
		rj, _ := json.Marshal(photoRec(1, file))
		ct, body := multipartOf(t, mpart{"record", "", rj}, mpart{"file", "photo.jpg", file})
		cut := bytes.Index(body, []byte(`name="file"`))
		ts := httptest.NewUnstartedServer(h.Server.Handler())
		ts.Config = h.Server.HTTPServer()
		ts.Start()
		defer ts.Close()
		conn, err := net.Dial("tcp", strings.TrimPrefix(ts.URL, "http://"))
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		fmt.Fprintf(conn, "POST /v1/photos HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer %s\r\nContent-Type: %s\r\nContent-Length: %d\r\n\r\n", d.Token, ct, len(body))
		conn.Write(body[:cut])
		start := time.Now()
		<-time.After(api.BodyReadTime + time.Second) // a sender on a weak signal, slower than the body rule allows
		if _, err := conn.Write(body[cut:]); err != nil {
			t.Fatalf("the server closed the upload after %v: %v", time.Since(start), err)
		}
		_ = conn.SetReadDeadline(time.Now().Add(20 * time.Second))
		resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
		if err != nil {
			t.Fatalf("no answer: %v", err)
		}
		resp.Body.Close()
		if resp.StatusCode != 201 {
			t.Fatalf("status %d", resp.StatusCode)
		}
	})
}

func TestPhotos_AppVersion(t *testing.T) {
	t.Run("SV-PHOTO-23 D-API-07 the app's token is found anywhere in the agent: an old app's upload from its web view is 426, a new one is taken, a browser's agent without the token is allowed as before [REQ-22]", func(t *testing.T) {
		h := photosOn(t, map[string]string{"MIN_APP_VERSION": "0.4.0"})
		d := rkAccount(h, alice)
		file := plainJPEG(t)
		webView := func(v string) string {
			return "Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP4A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 " +
				"Chrome/131.0.0.0 Mobile Safari/537.36 InterestingRocks/" + v + " (+https://interesting-rocks.org)"
		}
		iPhone := "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 InterestingRocks/0.3.2 (+https://interesting-rocks.org)"
		post := func(n int, agent string) *testutil.Response {
			rj, _ := json.Marshal(photoRec(n, file))
			ct, body := multipartOf(t, mpart{"record", "", rj}, mpart{"file", "p.jpg", file})
			return h.Do("POST", "/v1/photos", d.Token, nil, testutil.RawBody(ct, string(body)), testutil.Header("User-Agent", agent))
		}
		for _, agent := range []string{webView("0.3.2"), iPhone, "InterestingRocks/0.3.9 (android)", webView("0.3.99-beta.1")} {
			if r := post(1, agent); r.Status != 426 || r.Str("error") != "upgrade_required" {
				t.Errorf("%q: %d %s", agent, r.Status, r.Raw)
			}
		}
		if r := post(2, webView("0.4.0")); r.Status != 201 {
			t.Fatalf("the minimum version: %d %s", r.Status, r.Raw)
		}
		for i, agent := range []string{
			"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", "",
			"Mozilla/5.0 NotInterestingRocks/0.1.0", "Mozilla/5.0 InterestingRocks/old",
		} {
			if r := post(3+i, agent); r.Status != 201 {
				t.Errorf("%q: %d %s", agent, r.Status, r.Raw)
			}
		}
		// The rule is the pipeline's, not the upload's: the same web-view agent is refused on any other /v1 route too.
		if r := h.Do("GET", "/v1/me/photos", d.Token, nil, testutil.Header("User-Agent", webView("0.3.2"))); r.Status != 426 {
			t.Errorf("another route: %d", r.Status)
		}
	})
}

func TestPhotos_Routes(t *testing.T) {
	t.Run("SV-PHOTO-03 with PHOTOS_ENABLED=1 the photo routes are E29 to E33, E35 to E38, each with who may call it (the review pages check their session themselves) [REQ-22]", func(t *testing.T) {
		h := photosOn(t)
		want := map[string]api.Who{
			"POST /v1/photos": api.Account, "GET /v1/me/photos": api.Account, "GET /v1/me/photos/{id}/image": api.Account,
			"DELETE /v1/photos/{id}": api.Account, "GET /v1/places/{placeId}/photos": api.Device, "GET /photos/{file}": api.Anyone,
			"GET /v1/review/photos": api.Reviewer, "POST /v1/review/photos/decisions": api.Reviewer,
			"GET /review/photos": api.Anyone, "POST /review/photos/decide": api.Anyone, "GET /review/photos/{key}/{size}": api.Anyone,
			"GET /v1/review/flags": api.Reviewer, "GET /review/flags": api.Anyone,
			"POST /v1/photos/{key}/flags": api.Device, "GET /rules": api.Anyone,
		}
		seen := 0
		for _, rt := range h.Server.Routes() {
			if !strings.Contains(rt.Pattern, "photos") && !strings.Contains(rt.Pattern, "flags") && !strings.Contains(rt.Pattern, "/rules") {
				continue
			}
			seen++
			if who, ok := want[rt.Pattern]; !ok || who != rt.Who {
				t.Errorf("route %s who %v", rt.Pattern, rt.Who)
			}
		}
		if seen != len(want) {
			t.Errorf("%d photo routes, want %d", seen, len(want))
		}
	})

	t.Run("SV-PHOTO-03 the start-up refuses an unwritable PHOTO_DIR when photos are on, and leaves temporary files under an hour old [REQ-22]", func(t *testing.T) {
		h := photosOn(t)
		tmp := filepath.Join(photoDir(h), "tmp")
		old, young := filepath.Join(tmp, "up-old"), filepath.Join(tmp, "up-young")
		os.WriteFile(old, []byte("x"), 0o600)
		os.WriteFile(young, []byte("x"), 0o600)
		past := time.Now().Add(-2 * time.Hour)
		os.Chtimes(old, past, past)
		if n := h.Server.SweepPhotoTemp(); n != 1 {
			t.Fatalf("swept %d", n)
		}
		if _, err := os.Stat(old); !os.IsNotExist(err) {
			t.Fatal("old temporary file kept")
		}
		if _, err := os.Stat(young); err != nil {
			t.Fatal("young temporary file removed")
		}
		file := filepath.Join(t.TempDir(), "a-file")
		os.WriteFile(file, nil, 0o600)
		cfg := *h.Cfg
		cfg.PhotoDir = filepath.Join(file, "photos")
		if _, err := cfg.Prepare(); err == nil || !strings.Contains(err.Error(), "PHOTO_DIR") {
			t.Fatalf("unwritable PHOTO_DIR: %v", err)
		}
		cfg.PhotosEnabled = false
		if _, err := cfg.Prepare(); err != nil {
			t.Fatalf("with photos off PHOTO_DIR is not looked at: %v", err)
		}
	})
}
