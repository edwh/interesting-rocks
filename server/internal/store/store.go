// Package store opens the SQLite database and owns its schema: the pragmas, the two connection pools,
// the numbered forward-only migrations and the one transaction helper every feature uses.
//
// Design (server.md D-SRV-02, D-SRV-08): all writes go through DB.W, a pool limited to one connection, so
// "database is locked" never reaches a person; reads use DB.R, up to four connections, opened query-only.
// Every state-changing operation is one DB.Tx.
package store

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite" // pure Go driver, registers "sqlite"
)

// Options tune Open.
type Options struct {
	// Now gives the time recorded in schema_migrations. Default: the system clock.
	Now func() time.Time
	// BackupDir, when set, receives a VACUUM INTO copy named pre-migrate-<version>.db before any pending
	// migration runs on an existing (non-empty) database.
	BackupDir string
}

// DB is the pair of pools.
type DB struct {
	W    *sql.DB // one connection: every write
	R    *sql.DB // up to four connections, query_only
	Path string
}

func dsn(path string, readOnly bool) string {
	q := url.Values{}
	// Order matters little, but journal_mode first so later pragmas see WAL. secure_delete overwrites deleted
	// content with zeros, so a deleted account's address and text do not stay readable in the file (SD-5); the
	// daily prune then truncates the WAL, which held the older page images (api.Server.Prune).
	pragmas := []string{
		"journal_mode(WAL)", "synchronous(NORMAL)", "foreign_keys(ON)", "busy_timeout(5000)",
		"cache_size(-8000)", "temp_store(FILE)", "mmap_size(0)", "journal_size_limit(33554432)", "wal_autocheckpoint(1000)",
		"secure_delete(ON)",
	}
	if readOnly {
		pragmas = append(pragmas, "query_only(ON)")
	}
	for _, p := range pragmas {
		q.Add("_pragma", p)
	}
	return "file:" + path + "?" + q.Encode()
}

// Open opens (creating if needed) the database at path and applies any pending migrations.
func Open(path string, opts Options) (*DB, error) {
	if opts.Now == nil {
		opts.Now = time.Now
	}
	w, err := sql.Open("sqlite", dsn(path, false))
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	w.SetMaxOpenConns(1)
	if err := w.Ping(); err != nil {
		w.Close()
		return nil, fmt.Errorf("open database: %w", err)
	}
	if err := backupIfPending(w, opts); err != nil {
		w.Close()
		return nil, err
	}
	if err := Migrate(w, opts.Now()); err != nil {
		w.Close()
		return nil, err
	}
	r, err := sql.Open("sqlite", dsn(path, true))
	if err != nil {
		w.Close()
		return nil, fmt.Errorf("open database: %w", err)
	}
	r.SetMaxOpenConns(4)
	if err := r.Ping(); err != nil {
		w.Close()
		r.Close()
		return nil, fmt.Errorf("open database: %w", err)
	}
	return &DB{W: w, R: r, Path: path}, nil
}

// OpenWriter opens the database for writing with the same settings as Open but applies no migration, for the
// migrate command and its dry run.
func OpenWriter(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", dsn(path, false))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	return db, db.Ping()
}

// OpenRaw opens a database read-only with no migration, for looking at a backup.
func OpenRaw(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", dsn(path, true))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	return db, db.Ping()
}

// Close closes both pools.
func (d *DB) Close() error {
	e1 := d.R.Close()
	e2 := d.W.Close()
	if e1 != nil {
		return e1
	}
	return e2
}

func backupIfPending(w *sql.DB, opts Options) error {
	if opts.BackupDir == "" {
		return nil
	}
	cur, err := SchemaVersion(w)
	if err != nil {
		return err
	}
	if cur == 0 || cur >= Latest() {
		return nil
	}
	if err := os.MkdirAll(opts.BackupDir, 0o700); err != nil {
		return fmt.Errorf("make backup folder: %w", err)
	}
	dst := filepath.Join(opts.BackupDir, fmt.Sprintf("pre-migrate-%d.db", cur))
	_ = os.Remove(dst)
	// VACUUM INTO takes a literal; the path is ours (STATE_DIR), and single quotes are doubled anyway.
	if _, err := w.Exec("VACUUM INTO '" + strings.ReplaceAll(dst, "'", "''") + "'"); err != nil {
		return fmt.Errorf("copy the database before migrating: %w", err)
	}
	return nil
}

// Tx runs fn in one write transaction. It commits if fn returns nil and rolls back on an error or a panic
// (re-panicking). Inside fn use only tx: a call on DB.W from inside fn waits for fn to finish, which never
// happens (the writer pool has one connection).
func (d *DB) Tx(ctx context.Context, fn func(tx *sql.Tx) error) (err error) {
	tx, err := d.W.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		if p := recover(); p != nil {
			tx.Rollback()
			panic(p)
		}
	}()
	if err := fn(tx); err != nil {
		tx.Rollback()
		return err
	}
	return tx.Commit()
}

// Queries is the registry of read queries every package registers, so a migration test can prepare all of them
// against the new schema (S-40).
var queries = map[string]string{}

// RegisterQuery records a read query under a unique name. Call it from init().
func RegisterQuery(name, query string) {
	if _, dup := queries[name]; dup {
		panic("store: query registered twice: " + name)
	}
	queries[name] = query
}

// RegisteredQueries returns a copy of the registry.
func RegisteredQueries() map[string]string {
	out := make(map[string]string, len(queries))
	for k, v := range queries {
		out[k] = v
	}
	return out
}

// CheckQueries prepares each query against db and returns one error per query that does not.
func CheckQueries(db *sql.DB, qs map[string]string) []error {
	var errs []error
	for name, q := range qs {
		st, err := db.Prepare(q)
		if err != nil {
			errs = append(errs, fmt.Errorf("query %q: %w", name, err))
			continue
		}
		st.Close()
	}
	return errs
}
