package store

import (
	"path/filepath"
	"testing"
	"testing/fstest"
)

func TestOpenSetsPragmasAndMigrates(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "rocks.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	var mode string
	if err := db.QueryRow("PRAGMA journal_mode").Scan(&mode); err != nil || mode != "wal" {
		t.Fatalf("journal_mode %q err %v", mode, err)
	}
	var fk, busy, ver int
	db.QueryRow("PRAGMA foreign_keys").Scan(&fk)
	db.QueryRow("PRAGMA busy_timeout").Scan(&busy)
	db.QueryRow("PRAGMA user_version").Scan(&ver)
	if fk != 1 || busy != 5000 || ver != 1 {
		t.Fatalf("foreign_keys=%d busy_timeout=%d user_version=%d", fk, busy, ver)
	}
}

func TestMigrateIsIdempotentAndReopenKeepsData(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rocks.db")
	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := Migrate(db); err != nil {
		t.Fatalf("second run: %v", err)
	}
	db.Close()
	db, err = Open(path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer db.Close()
	var ver int
	db.QueryRow("PRAGMA user_version").Scan(&ver)
	if ver != 1 {
		t.Fatalf("user_version %d", ver)
	}
}

func TestMigrationsApplyInOrderOnce(t *testing.T) {
	fsys := fstest.MapFS{
		"m/0001_a.sql": {Data: []byte("CREATE TABLE a (id INTEGER);")},
		"m/0002_b.sql": {Data: []byte("CREATE TABLE b (id INTEGER); INSERT INTO a VALUES (1);")},
	}
	ms, err := loadMigrations(fsys, "m")
	if err != nil || len(ms) != 2 {
		t.Fatalf("load: %v %d", err, len(ms))
	}
	db, err := Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// The real database is at version 1 already; use a fresh one for the fake set.
	db2, _ := Open(filepath.Join(t.TempDir(), "y.db"))
	defer db2.Close()
	if _, err := db2.Exec("PRAGMA user_version = 0"); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := migrate(db2, ms); err != nil {
			t.Fatalf("run %d: %v", i, err)
		}
	}
	var n int
	db2.QueryRow("SELECT count(*) FROM a").Scan(&n)
	if n != 1 {
		t.Fatalf("migration 2 ran %d times", n)
	}
}

func TestGapsAreRejected(t *testing.T) {
	fsys := fstest.MapFS{"m/0002_b.sql": {Data: []byte("SELECT 1;")}}
	if _, err := loadMigrations(fsys, "m"); err == nil {
		t.Fatal("expected an error for a gap")
	}
}

func TestNewerDatabaseIsRefused(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "z.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.Exec("PRAGMA user_version = 99")
	if err := Migrate(db); err == nil {
		t.Fatal("expected an error")
	}
}
