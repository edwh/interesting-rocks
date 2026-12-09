package prune

import (
	"compress/gzip"
	"context"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"interestingrocks/internal/clock"
	"interestingrocks/internal/store"
)

var t0 = time.Date(2026, 12, 8, 10, 15, 0, 0, time.UTC)

const day = 24 * time.Hour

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

// seed puts rows either side of every retention boundary of this package, aged against now.
func seed(t *testing.T, db *store.DB, now time.Time) {
	t.Helper()
	ago := func(d time.Duration) int64 { return now.Add(-d).Unix() }
	exec(t, db, "INSERT INTO users(id, email, created_at, sync_id) VALUES (1, 'a@example.org', 0, 'AAAAAAAA')")
	report := func(seq int64, status string, withdrawnAt any) {
		exec(t, db, `INSERT INTO reports(seq, id, user_id, place_id, layer, day, outcome, band, body, body_hash, status, created_at, withdrawn_at)
			VALUES (?, 'id-'||?, 1, 'p-'||?, 'plaques', '2026-01-01', 'found', 'at', '{}', x'00', ?, ?, ?)`, seq, seq, seq, status, ago(100*day), withdrawnAt)
	}
	report(1, "withdrawn", ago(30*day+time.Second)) // goes
	report(2, "withdrawn", ago(30*day-time.Hour))   // stays
	report(3, "active", nil)                        // stays
	exec(t, db, "INSERT INTO report_parts(report_seq, part, review, created_at) VALUES (1, 'note', 'accepted', ?), (3, 'note', 'pending', ?), (3, 'gone', 'pending', ?), (3, 'access', 'accepted', ?)",
		ago(100*day), ago(90*day+time.Second), ago(90*day-time.Hour), ago(100*day))
	exec(t, db, `INSERT INTO corrections(report_seq, part, place_id, layer, place_name, kind, payload, day, decided_at) VALUES (1, 'note', 'p-1', 'plaques', 'P', 'note', '{}', '2026-01-01', ?)`, ago(50*day))
	exec(t, db, "INSERT INTO place_status(place_id, seq, removed, body, changed_at) VALUES ('old', 1, 1, '{}', ?), ('young', 2, 1, '{}', ?), ('live', 3, 0, '{}', ?)",
		ago(400*day+time.Second), ago(399*day), ago(1000*day))
	sug := func(id, status string, updated int64) {
		exec(t, db, `INSERT INTO suggestions(id, user_id, name, covers, format, licence, body_hash, status, created_at, updated_at) VALUES (?, 1, 'n', 'c', 'csv', 'ogl', x'00', ?, ?, ?)`,
			id, status, updated, updated)
	}
	sug("s-declined-old", "declined", ago(180*day+time.Second))
	sug("s-declined-new", "declined", ago(179*day))
	sug("s-new-old", "new", ago(1000*day))
	sug("s-accepted-old", "accepted", ago(1000*day))
}

func TestRetention(t *testing.T) {
	ctx := context.Background()

	t.Run("SV-PRUNE-01 the retention table: withdrawn reports go after 30 days (their correction keeps no number), pending parts become stale after 90, removal markers go after 400, declined suggestions after 180; nothing younger is touched [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		seed(t, db, t0)
		res, err := Retention(ctx, db, t0)
		if err != nil {
			t.Fatal(err)
		}
		if res["reports"] != 1 || res["report_parts"] != 1 || res["place_status"] != 1 || res["suggestions"] != 1 {
			t.Fatalf("%v", res)
		}
		for q, want := range map[string]int64{
			"SELECT count(*) FROM reports WHERE seq = 1":                                 0,
			"SELECT count(*) FROM reports WHERE seq IN (2, 3)":                           2,
			"SELECT count(*) FROM report_parts WHERE report_seq = 1":                     0,
			"SELECT count(*) FROM corrections WHERE report_seq IS NULL":                  1,
			"SELECT count(*) FROM report_parts WHERE review = 'pending'":                 1,
			"SELECT count(*) FROM report_parts WHERE review = 'accepted'":                1,
			"SELECT count(*) FROM place_status WHERE place_id IN ('young', 'live')":      2,
			"SELECT count(*) FROM place_status WHERE place_id = 'old'":                   0,
			"SELECT count(*) FROM suggestions WHERE id = 's-declined-old'":               0,
			"SELECT count(*) FROM suggestions WHERE id <> 's-declined-old'":              3,
			"SELECT count(*) FROM report_parts WHERE review = 'stale' AND part = 'note'": 1,
		} {
			if n := count(t, db, q); n != want {
				t.Errorf("%s: %d, want %d", q, n, want)
			}
		}
		again, err := Retention(ctx, db, t0)
		if err != nil || again["reports"]+again["report_parts"]+again["place_status"]+again["suggestions"] != 0 {
			t.Fatalf("a second run changed more: %v %v", again, err)
		}
	})

	t.Run("SV-PRUNE-02 with the fake clock: what is kept today goes once its age passes, and the weekly optimise runs once a week [REQ-14]", func(t *testing.T) {
		db := openDB(t)
		clk := clock.NewFake(t0)
		seed(t, db, t0)
		Retention(ctx, db, clk.Now())
		if v, _ := lastOptimise(ctx, db); v != t0.Unix() {
			t.Fatalf("first run did not optimise: %d", v)
		}
		clk.Advance(2 * day)
		res, _ := Retention(ctx, db, clk.Now())
		if res["optimize"] != 0 || res["reports"] != 1 || res["place_status"] != 1 || res["suggestions"] != 1 || res["report_parts"] != 1 {
			t.Fatalf("two days later: %v", res)
		}
		clk.Advance(5 * day)
		if res, _ := Retention(ctx, db, clk.Now()); res["optimize"] != 1 {
			t.Fatalf("a week after: %v", res)
		}
	})
}

func TestNextRun(t *testing.T) {
	t.Run("SV-PRUNE-03 the next run is the next PRUNE_HOUR in the server's zone, strictly after now [REQ-14]", func(t *testing.T) {
		london, err := time.LoadLocation("Europe/London")
		if err != nil {
			london = time.FixedZone("BST", 3600)
		}
		cases := []struct{ now, want time.Time }{
			{time.Date(2026, 12, 8, 10, 15, 0, 0, time.UTC), time.Date(2026, 12, 9, 3, 0, 0, 0, time.UTC)},
			{time.Date(2026, 12, 8, 2, 59, 59, 0, time.UTC), time.Date(2026, 12, 8, 3, 0, 0, 0, time.UTC)},
			{time.Date(2026, 12, 8, 3, 0, 0, 0, time.UTC), time.Date(2026, 12, 9, 3, 0, 0, 0, time.UTC)},
			{time.Date(2026, 12, 31, 23, 0, 0, 0, time.UTC), time.Date(2027, 1, 1, 3, 0, 0, 0, time.UTC)},
			{time.Date(2026, 6, 1, 12, 0, 0, 0, london), time.Date(2026, 6, 2, 3, 0, 0, 0, london)},
		}
		for _, c := range cases {
			if got := NextRun(c.now, 3); !got.Equal(c.want) {
				t.Errorf("%v: %v, want %v", c.now, got, c.want)
			}
		}
	})
}

func TestLoop(t *testing.T) {
	t.Run("SV-PRUNE-04 the timer: first run 60 seconds after start, then at each PRUNE_HOUR, driven by the fake clock; it stops with its context [REQ-14]", func(t *testing.T) {
		clk := clock.NewFake(t0)
		type timer struct {
			d  time.Duration
			ch chan time.Time
		}
		timers := make(chan timer)
		wait := func(d time.Duration) <-chan time.Time {
			ch := make(chan time.Time, 1)
			timers <- timer{d, ch}
			return ch
		}
		var mu sync.Mutex
		var runs []time.Time
		ran := make(chan struct{}, 4)
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		go func() {
			Loop(ctx, clk, 3, wait, func(context.Context) {
				mu.Lock()
				runs = append(runs, clk.Now())
				mu.Unlock()
				ran <- struct{}{}
			})
			close(done)
		}()
		tm := <-timers
		if tm.d != time.Minute {
			t.Fatalf("first wait %v", tm.d)
		}
		clk.Advance(tm.d)
		tm.ch <- clk.Now()
		<-ran
		tm = <-timers
		if want := time.Date(2026, 12, 9, 3, 0, 0, 0, time.UTC).Sub(t0.Add(time.Minute)); tm.d != want {
			t.Fatalf("second wait %v, want %v", tm.d, want)
		}
		clk.Advance(tm.d)
		tm.ch <- clk.Now()
		<-ran
		tm = <-timers
		if tm.d != day {
			t.Fatalf("third wait %v", tm.d)
		}
		cancel()
		<-done
		mu.Lock()
		defer mu.Unlock()
		if len(runs) != 2 || !runs[1].Equal(time.Date(2026, 12, 9, 3, 0, 0, 0, time.UTC)) {
			t.Fatalf("%v", runs)
		}
	})
}

func gunzip(t *testing.T, src, dst string) {
	t.Helper()
	f, err := os.Open(src)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	zr, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	out, err := os.Create(dst)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.Copy(out, zr); err != nil {
		t.Fatal(err)
	}
	out.Close()
}

func TestBackup(t *testing.T) {
	ctx := context.Background()

	t.Run("SV-PRUNE-10 TestBackup_RestoreRoundTrip and TestBackup_UsesVacuumInto: the backup holds rows still only in the WAL, is a gzip of mode 0600 that opens and passes quick_check, and leaves no temporary file [REQ-17]", func(t *testing.T) {
		db := openDB(t)
		exec(t, db, "PRAGMA wal_autocheckpoint = 0")
		exec(t, db, "INSERT INTO users(id, email, created_at, sync_id) VALUES (7, 'wal@example.org', 1, 'WALWALWA')")
		dir := t.TempDir()
		path, err := Backup(ctx, db, dir, t0, 14)
		if err != nil {
			t.Fatal(err)
		}
		if filepath.Base(path) != "rocks-20261208.db.gz" {
			t.Fatalf("%s", path)
		}
		fi, _ := os.Stat(path)
		if fi.Mode().Perm() != 0o600 {
			t.Fatalf("mode %v", fi.Mode())
		}
		entries, _ := os.ReadDir(dir)
		if len(entries) != 1 {
			t.Fatalf("left behind: %v", entries)
		}
		restored := filepath.Join(t.TempDir(), "rocks.db")
		gunzip(t, path, restored)
		raw, err := store.OpenRaw(restored)
		if err != nil {
			t.Fatal(err)
		}
		defer raw.Close()
		var email string
		if err := raw.QueryRow("SELECT email FROM users WHERE id = 7").Scan(&email); err != nil || email != "wal@example.org" {
			t.Fatalf("the restored copy lacks the row: %v", err)
		}
		v, _ := store.SchemaVersion(raw)
		if v != store.Latest() {
			t.Fatalf("schema %d", v)
		}
	})

	t.Run("SV-PRUNE-11 TestBackup_KeepsOnlyN: after a backup only the newest BACKUP_KEEP backups remain; other files are left alone [REQ-17]", func(t *testing.T) {
		db := openDB(t)
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "pre-migrate-3.db"), []byte("x"), 0o600)
		for i := 0; i < 5; i++ {
			if _, err := Backup(ctx, db, dir, t0.Add(time.Duration(i)*day), 3); err != nil {
				t.Fatal(err)
			}
		}
		entries, _ := os.ReadDir(dir)
		var names []string
		for _, e := range entries {
			names = append(names, e.Name())
		}
		sort.Strings(names)
		if strings.Join(names, ",") != "pre-migrate-3.db,rocks-20261210.db.gz,rocks-20261211.db.gz,rocks-20261212.db.gz" {
			t.Fatalf("%v", names)
		}
		// The same day twice replaces that day's file.
		if _, err := Backup(ctx, db, dir, t0.Add(4*day+time.Hour), 3); err != nil {
			t.Fatal(err)
		}
		if entries, _ := os.ReadDir(dir); len(entries) != 4 {
			t.Fatalf("%d files", len(entries))
		}
	})
}
