package api_test

import (
	"database/sql"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/store"
	"interestingrocks/internal/testutil"
)

// Every package that reads the database registers its read queries with store.RegisterQuery from an init function.
// This package imports them all (through api), so the registry here is the whole server's.
func TestMigrations_EveryReadQueryRunsOnTheNewSchema(t *testing.T) {
	t.Run("SV-STORE-14 S-40 after the migrations run on a database built step by step, every read query of every package prepares against it [REQ-14]", func(t *testing.T) {
		qs := store.RegisteredQueries()
		if len(qs) < 8 {
			t.Fatalf("only %d queries are registered: a package forgot to register its reads", len(qs))
		}
		raw, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "m.db"))
		if err != nil {
			t.Fatal(err)
		}
		defer raw.Close()
		raw.SetMaxOpenConns(1)
		now := time.Unix(1, 0)
		for n := 1; n <= store.Latest(); n++ {
			if err := store.MigrateUpTo(raw, n, now); err != nil {
				t.Fatalf("step %d: %v", n, err)
			}
		}
		if errs := store.CheckQueries(raw, qs); len(errs) > 0 {
			names := []string{}
			for _, e := range errs {
				names = append(names, e.Error())
			}
			sort.Strings(names)
			t.Fatalf("queries that do not run on the new schema:\n%s", strings.Join(names, "\n"))
		}
	})

	t.Run("SV-STORE-15 S-40 a read that fails is an error to the caller, never an empty list [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, alice)
		// Break the table a read depends on, as a migration that forgot a column would.
		h.MustExec("ALTER TABLE devices RENAME COLUMN label TO label_gone")
		r := h.Do("GET", "/v1/me/devices", d.Token, nil)
		if r.Status == 200 {
			t.Fatalf("a failed query came back as a list: %s", r.Raw)
		}
		if r.Status != 500 && r.Status != 401 {
			t.Fatalf("status %d %s", r.Status, r.Raw)
		}
	})
}
