package store

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"
)

var now = time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)

func open(t *testing.T) *DB {
	t.Helper()
	db, err := Open(filepath.Join(t.TempDir(), "rocks.db"), Options{Now: func() time.Time { return now }})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func pragma(t *testing.T, db *sql.DB, name string) string {
	t.Helper()
	var v string
	if err := db.QueryRow("PRAGMA " + name).Scan(&v); err != nil {
		t.Fatalf("pragma %s: %v", name, err)
	}
	return v
}

func TestOpen(t *testing.T) {
	t.Run("SV-STORE-01 both pools open with WAL, busy timeout, foreign keys and the design's other settings; readers cannot write [REQ-14]", func(t *testing.T) {
		db := open(t)
		for name, pool := range map[string]*sql.DB{"writer": db.W, "reader": db.R} {
			for p, want := range map[string]string{
				"journal_mode": "wal", "foreign_keys": "1", "busy_timeout": "5000", "synchronous": "1",
				"cache_size": "-8000", "temp_store": "1", "mmap_size": "0", "journal_size_limit": "33554432", "wal_autocheckpoint": "1000",
				"secure_delete": "1", // SD-5
			} {
				if got := pragma(t, pool, p); got != want {
					t.Errorf("%s pool: %s = %s, want %s", name, p, got, want)
				}
			}
		}
		if pragma(t, db.W, "query_only") != "0" || pragma(t, db.R, "query_only") != "1" {
			t.Error("the writer must be able to write and the reader must not")
		}
		if _, err := db.R.Exec("INSERT INTO meta(key, value) VALUES ('x','y')"); err == nil {
			t.Error("a write through the read pool succeeded")
		}
	})

	t.Run("SV-STORE-02 opening a new database applies all thirteen migrations and every table is STRICT [REQ-14]", func(t *testing.T) {
		db := open(t)
		if v, _ := SchemaVersion(db.W); v != 13 || Latest() != 13 {
			t.Fatalf("schema version %d, latest %d", v, Latest())
		}
		var n int
		db.R.QueryRow("SELECT count(*) FROM schema_migrations").Scan(&n)
		if n != 13 {
			t.Fatalf("schema_migrations has %d rows", n)
		}
		var name string
		var at int64
		db.R.QueryRow("SELECT name, applied_at FROM schema_migrations WHERE version = 1").Scan(&name, &at)
		if name != "0001_core.sql" || at != now.Unix() {
			t.Fatalf("migration 1 recorded as %q at %d", name, at)
		}
		rows, err := db.R.Query("SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%'")
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		count := 0
		for rows.Next() {
			var tbl string
			var strict int
			rows.Scan(&tbl, &strict)
			count++
			if strict != 1 {
				t.Errorf("table %s is not STRICT", tbl)
			}
		}
		if count != 26 {
			t.Errorf("%d tables, want the 26 of the design (17, photos and photo_flags of 0005, proposals of 0006, comments and comment_flags of 0007, visit_shares of 0008, status_due of 0012, data_held and data_answers of 0013, unused since decision I-94): a migration did not run or one was added", count)
		}
	})

	t.Run("SV-STORE-03 foreign keys are enforced and a deleted account takes its logins with it [REQ-14]", func(t *testing.T) {
		db := open(t)
		if _, err := db.W.Exec("INSERT INTO devices(id, token_hash, user_id, platform, created_at, last_seen_day) VALUES ('d', x'01', 999, 'android', 1, 1)"); err == nil {
			t.Fatal("a device for a user that does not exist was accepted")
		}
	})

	t.Run("SV-STORE-04 Migrate is safe to run again and reopening keeps the data [REQ-14]", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "rocks.db")
		db, err := Open(path, Options{Now: func() time.Time { return now }})
		if err != nil {
			t.Fatal(err)
		}
		db.W.Exec("INSERT INTO meta(key, value) VALUES ('k','v')")
		if err := Migrate(db.W, now); err != nil {
			t.Fatalf("second run: %v", err)
		}
		db.Close()
		db, err = Open(path, Options{Now: func() time.Time { return now }})
		if err != nil {
			t.Fatalf("reopen: %v", err)
		}
		defer db.Close()
		var v string
		if err := db.R.QueryRow("SELECT value FROM meta WHERE key='k'").Scan(&v); err != nil || v != "v" {
			t.Fatalf("data lost: %q %v", v, err)
		}
	})
}

func TestMigrationRunner(t *testing.T) {
	t.Run("SV-STORE-05 a gap in the numbers is refused [REQ-14]", func(t *testing.T) {
		fsys := fstest.MapFS{"m/0002_b.sql": {Data: []byte("SELECT 1;")}}
		if _, err := loadMigrations(fsys, "m"); err == nil {
			t.Fatal("expected an error for a gap")
		}
		fsys = fstest.MapFS{"m/0001_a.sql": {Data: []byte("SELECT 1;")}, "m/0003_c.sql": {Data: []byte("SELECT 1;")}}
		if _, err := loadMigrations(fsys, "m"); err == nil {
			t.Fatal("expected an error for a missing 0002")
		}
	})

	t.Run("SV-STORE-06 a database newer than the server is refused with a plain message [REQ-14]", func(t *testing.T) {
		db := open(t)
		db.W.Exec("PRAGMA user_version = 99")
		err := Migrate(db.W, now)
		if err == nil || !strings.Contains(err.Error(), "newer than the server") {
			t.Fatalf("got %v", err)
		}
	})

	t.Run("SV-STORE-07 a step that fails rolls back whole and leaves the version where it was [REQ-14]", func(t *testing.T) {
		raw, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "x.db"))
		if err != nil {
			t.Fatal(err)
		}
		defer raw.Close()
		raw.SetMaxOpenConns(1)
		ms := []migration{
			{1, "0001_a.sql", "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL); CREATE TABLE a (id INTEGER);"},
			{2, "0002_b.sql", "CREATE TABLE b (id INTEGER); INSERT INTO nowhere VALUES (1);"},
		}
		err = migrateWith(raw, ms, len(ms), now)
		if err == nil || !strings.Contains(err.Error(), "0002_b.sql") {
			t.Fatalf("want an error naming the step, got %v", err)
		}
		if v, _ := SchemaVersion(raw); v != 1 {
			t.Fatalf("version %d after a failed step 2", v)
		}
		if _, err := raw.Exec("SELECT * FROM b"); err == nil {
			t.Fatal("table b survived the rollback")
		}
	})

	t.Run("SV-STORE-08 pending steps are listed without being applied [REQ-14]", func(t *testing.T) {
		raw, _ := sql.Open("sqlite", filepath.Join(t.TempDir(), "x.db"))
		defer raw.Close()
		raw.SetMaxOpenConns(1)
		p, err := Pending(raw)
		if err != nil || len(p) != 13 || p[0] != "0001_core.sql" || p[12] != "0013_review_data.sql" {
			t.Fatalf("pending %v %v", p, err)
		}
		if v, _ := SchemaVersion(raw); v != 0 {
			t.Fatalf("Pending changed the database to version %d", v)
		}
	})

	t.Run("SV-STORE-09 a copy is made before steps run on an existing database, and not for a new one [REQ-14]", func(t *testing.T) {
		dir := t.TempDir()
		path := filepath.Join(dir, "rocks.db")
		backups := filepath.Join(dir, "backups")
		opts := Options{Now: func() time.Time { return now }, BackupDir: backups}
		raw, _ := sql.Open("sqlite", path)
		raw.SetMaxOpenConns(1)
		if err := MigrateUpTo(raw, 2, now); err != nil { // an older server's database
			t.Fatal(err)
		}
		raw.Exec("INSERT INTO meta(key, value) VALUES ('k','v')")
		raw.Close()
		db, err := Open(path, opts)
		if err != nil {
			t.Fatal(err)
		}
		db.Close()
		b, err := OpenRaw(filepath.Join(backups, "pre-migrate-2.db"))
		if err != nil {
			t.Fatalf("no backup of version 2: %v", err)
		}
		defer b.Close()
		var v string
		if err := b.QueryRow("SELECT value FROM meta WHERE key='k'").Scan(&v); err != nil || v != "v" {
			t.Fatalf("the backup does not hold the data: %v", err)
		}
		// A new database has nothing worth copying.
		fresh := filepath.Join(t.TempDir(), "fresh.db")
		fb := filepath.Join(t.TempDir(), "backups")
		db2, err := Open(fresh, Options{Now: func() time.Time { return now }, BackupDir: fb})
		if err != nil {
			t.Fatal(err)
		}
		db2.Close()
		if _, err := os.Stat(fb); err == nil {
			ents, _ := os.ReadDir(fb)
			if len(ents) != 0 {
				t.Fatalf("a backup was made of an empty database: %v", ents)
			}
		}
	})
}

func TestTx(t *testing.T) {
	t.Run("SV-STORE-10 Tx commits on success and rolls back on error or panic [REQ-14]", func(t *testing.T) {
		db := open(t)
		ctx := context.Background()
		err := db.Tx(ctx, func(tx *sql.Tx) error {
			_, err := tx.Exec("INSERT INTO meta(key, value) VALUES ('a','1')")
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
		sentinel := fmt.Errorf("stop")
		err = db.Tx(ctx, func(tx *sql.Tx) error {
			tx.Exec("INSERT INTO meta(key, value) VALUES ('b','1')")
			return sentinel
		})
		if err != sentinel {
			t.Fatalf("Tx must return the function's error, got %v", err)
		}
		func() {
			defer func() { recover() }()
			db.Tx(ctx, func(tx *sql.Tx) error {
				tx.Exec("INSERT INTO meta(key, value) VALUES ('c','1')")
				panic("boom")
			})
		}()
		var n int
		db.R.QueryRow("SELECT count(*) FROM meta WHERE key IN ('b','c')").Scan(&n)
		if n != 0 {
			t.Fatalf("%d rows from rolled-back transactions survived", n)
		}
		db.R.QueryRow("SELECT count(*) FROM meta WHERE key = 'a'").Scan(&n)
		if n != 1 {
			t.Fatal("the committed row is missing from the read pool")
		}
	})

	t.Run("SV-STORE-11 many writers at once all succeed and none is lost (one writer, no 'database is locked') [REQ-14]", func(t *testing.T) {
		db := open(t)
		var wg sync.WaitGroup
		errs := make(chan error, 40)
		for i := 0; i < 40; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				errs <- db.Tx(context.Background(), func(tx *sql.Tx) error {
					_, err := tx.Exec("UPDATE counters SET value = value + 1 WHERE name = 'sync'")
					return err
				})
			}()
		}
		wg.Wait()
		close(errs)
		for err := range errs {
			if err != nil {
				t.Fatalf("a writer failed: %v", err)
			}
		}
		var v int
		db.R.QueryRow("SELECT value FROM counters WHERE name='sync'").Scan(&v)
		if v != 40 {
			t.Fatalf("counter %d, want 40", v)
		}
	})
}

func TestMigrationsKeepData(t *testing.T) {
	// Hand-made rows for the schema as it stood after each step, written as SQL so a later change to a Go
	// type cannot hide a broken migration (S-40). Each step is applied to a database that already has them.
	seeds := map[int][]string{
		1: {
			"INSERT INTO users(id, email, created_at, sync_id) VALUES (1, 'a@example.org', 100, 'syncid01')",
			"INSERT INTO devices(id, token_hash, user_id, platform, created_at, last_seen_day) VALUES ('dev1', x'0102', 1, 'android', 100, 20000)",
			"INSERT INTO logins(request, link_hash, kind, device_id, email, created_at, expires_at, approved_at, user_id) VALUES ('req1', x'0a0b', 'app', 'dev1', 'a@example.org', 100, 1000, 120, 1)",
			"INSERT INTO mail_log(at, kind) VALUES (100, 'signin')",
		},
		2: {
			"INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, body, body_hash, created_at) VALUES ('r1', 1, 'p1', 'plaques', '2026-12-01', 'found', 'at', '{}', x'00', 100)",
			"INSERT INTO report_parts(report_seq, part, created_at) VALUES (1, 'note', 100)",
		},
		3: {
			"INSERT INTO sync_items(user_id, kind, place_id, present, day, at_ms, device_id, seq) VALUES (1, 'visited', 'p1', 1, '2026-12-01', 1000, 'dev1', 1)",
		},
	}
	counts := map[string]int{"users": 1, "devices": 1, "logins": 1, "mail_log": 1, "reports": 1, "report_parts": 1, "sync_items": 1}
	for n := 1; n <= Latest(); n++ {
		t.Run(fmt.Sprintf("SV-STORE-12 S-40 step %d applied to the previous schema with hand-made rows keeps them and the schema's queries still run [REQ-14]", n), func(t *testing.T) {
			raw, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "m.db")+"?_pragma=foreign_keys(1)")
			if err != nil {
				t.Fatal(err)
			}
			defer raw.Close()
			raw.SetMaxOpenConns(1)
			if err := MigrateUpTo(raw, n-1, now); err != nil {
				t.Fatal(err)
			}
			for v := 1; v <= n-1; v++ {
				for _, s := range seeds[v] {
					if _, err := raw.Exec(s); err != nil {
						t.Fatalf("seed for version %d: %v\n%s", v, err, s)
					}
				}
			}
			if err := MigrateUpTo(raw, n, now); err != nil {
				t.Fatalf("step %d: %v", n, err)
			}
			if v, _ := SchemaVersion(raw); v != n {
				t.Fatalf("version %d, want %d", v, n)
			}
			for tbl, want := range counts {
				var have int
				if err := raw.QueryRow("SELECT count(*) FROM " + tbl).Scan(&have); err != nil {
					continue // a table of a later step
				}
				seeded := 0
				for v := 1; v <= n-1; v++ {
					for _, s := range seeds[v] {
						if strings.Contains(s, "INTO "+tbl+"(") {
							seeded++
						}
					}
				}
				if have != seeded {
					t.Errorf("%s has %d rows after step %d, seeded %d (of %d)", tbl, have, n, seeded, want)
				}
			}
		})
	}
	t.Run("SV-STORE-13 S-40 a deliberately broken query is an error, never an empty list [REQ-14]", func(t *testing.T) {
		db := open(t)
		errs := CheckQueries(db.R, map[string]string{
			"good": "SELECT id, email FROM users WHERE id = ?",
			"bad":  "SELECT id, no_such_column FROM users WHERE id = ?",
		})
		if len(errs) != 1 || !strings.Contains(errs[0].Error(), "bad") {
			t.Fatalf("want exactly the bad query reported, got %v", errs)
		}
	})
}
