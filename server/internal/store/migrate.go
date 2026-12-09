package store

import (
	"database/sql"
	"embed"
	"fmt"
	"io/fs"
	"sort"
	"strconv"
	"strings"
	"time"
)

//go:embed migrations/*.sql
var migrationFiles embed.FS

type migration struct {
	version int
	name    string
	sql     string
}

// loadMigrations reads migrations/NNNN_name.sql, numbered from 1 with no gaps.
func loadMigrations(fsys fs.FS, dir string) ([]migration, error) {
	entries, err := fs.ReadDir(fsys, dir)
	if err != nil {
		return nil, err
	}
	var ms []migration
	for _, e := range entries {
		name := e.Name()
		if !strings.HasSuffix(name, ".sql") {
			continue
		}
		num, _, ok := strings.Cut(name, "_")
		n, err := strconv.Atoi(num)
		if !ok || err != nil || n < 1 {
			return nil, fmt.Errorf("migration %q: name must be NNNN_name.sql", name)
		}
		b, err := fs.ReadFile(fsys, dir+"/"+name)
		if err != nil {
			return nil, err
		}
		ms = append(ms, migration{version: n, name: name, sql: string(b)})
	}
	sort.Slice(ms, func(i, j int) bool { return ms[i].version < ms[j].version })
	for i, m := range ms {
		if m.version != i+1 {
			return nil, fmt.Errorf("migration numbers must run 1,2,3 with no gaps: found %s at position %d", m.name, i+1)
		}
	}
	return ms, nil
}

func embedded() []migration {
	ms, err := loadMigrations(migrationFiles, "migrations")
	if err != nil {
		panic("store: embedded migrations are malformed: " + err.Error())
	}
	return ms
}

// Latest is the newest schema version this binary knows.
func Latest() int { return len(embedded()) }

// SchemaVersion is the database's PRAGMA user_version.
func SchemaVersion(db *sql.DB) (int, error) {
	var v int
	if err := db.QueryRow("PRAGMA user_version").Scan(&v); err != nil {
		return 0, fmt.Errorf("read schema version: %w", err)
	}
	return v, nil
}

// Pending lists the names of the migrations that Migrate would apply, and changes nothing.
func Pending(db *sql.DB) ([]string, error) {
	cur, err := SchemaVersion(db)
	if err != nil {
		return nil, err
	}
	ms := embedded()
	if cur > len(ms) {
		return nil, newerErr(cur, len(ms))
	}
	var out []string
	for _, m := range ms[cur:] {
		out = append(out, m.name)
	}
	return out, nil
}

func newerErr(have, know int) error {
	return fmt.Errorf("this database (schema version %d) is newer than the server (which knows %d)", have, know)
}

// Migrate applies, in order and each in its own transaction, every embedded migration newer than the database's
// PRAGMA user_version. It is forward-only and safe to run again. A database newer than this binary is an error.
func Migrate(db *sql.DB, now time.Time) error {
	ms := embedded()
	return migrateWith(db, ms, len(ms), now)
}

// MigrateUpTo applies the embedded migrations up to and including version n (for tests that need an older schema).
func MigrateUpTo(db *sql.DB, n int, now time.Time) error {
	return migrateWith(db, embedded(), n, now)
}

func migrateWith(db *sql.DB, ms []migration, upTo int, now time.Time) error {
	cur, err := SchemaVersion(db)
	if err != nil {
		return err
	}
	if cur > len(ms) {
		return newerErr(cur, len(ms))
	}
	if upTo > len(ms) {
		upTo = len(ms)
	}
	for _, m := range ms[min(cur, upTo):upTo] {
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		if _, err := tx.Exec(m.sql); err != nil {
			tx.Rollback()
			return fmt.Errorf("migration %s: %w", m.name, err)
		}
		if _, err := tx.Exec("INSERT INTO schema_migrations(version, name, applied_at) VALUES (?, ?, ?)", m.version, m.name, now.Unix()); err != nil {
			tx.Rollback()
			return fmt.Errorf("migration %s: record: %w", m.name, err)
		}
		// PRAGMA does not take bound parameters; m.version is an int parsed from the file name.
		if _, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d", m.version)); err != nil {
			tx.Rollback()
			return fmt.Errorf("migration %s: set version: %w", m.name, err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("migration %s: %w", m.name, err)
		}
	}
	return nil
}
