package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"sort"

	"interestingrocks/internal/clock"
	"interestingrocks/internal/config"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/status"
	"interestingrocks/internal/store"
)

// rocks-server move-places <file> [--dry]
//
// When the place data gives a place another id (a listed milestone that is now the Milestone Society's record), the
// phones move the person's marks by the data's aliases (docs/app/design/data.md, reconcile). This does the same for what
// the server holds about the place: visit reports, photos, comments, corrections and shared visits go to the new id and both places'
// public status is worked out again. The file is the data build's alias file: a JSON object of old id to new id. Marks
// (sync_items) are left alone: each phone moves its own and sends the change. A shared visit whose author has already taken
// the place off their visited list under the old id is ended rather than moved (decision I-79).
//
// Changes the database directly, beside a serving process, in one transaction. A second run finds nothing to move.
// With --dry it only says what would move. Run it on the host as the service user, after a backup.
func init() {
	commands["move-places"] = movePlacesCommand
}

const movePlacesUsage = "usage: rocks-server move-places <file of {\"old-id\": \"new-id\"}> [--dry]"

// placeTables hold a place's id in the column place_id.
var placeTables = []string{"reports", "photos", "comments", "corrections", "visit_shares"}

func movePlacesCommand(ctx context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	dry := len(args) == 2 && args[1] == "--dry"
	if len(args) != 1 && !dry {
		fmt.Fprintln(stderr, movePlacesUsage)
		return 2
	}
	fail := func(err error) int { fmt.Fprintln(stderr, "move-places:", err); return 1 }
	raw, err := os.ReadFile(args[0])
	if err != nil {
		return fail(err)
	}
	var moves map[string]string
	if err := json.Unmarshal(raw, &moves); err != nil {
		return fail(fmt.Errorf("%s is not an object of old id to new id: %w", args[0], err))
	}
	for old, now := range moves {
		if !reports.PlaceIDRE.MatchString(old) || !reports.PlaceIDRE.MatchString(now) {
			return fail(fmt.Errorf("%q to %q: not two place ids", old, now))
		}
		if _, chain := moves[now]; chain {
			return fail(fmt.Errorf("%q to %q: the new id is itself an old id", old, now))
		}
	}
	if _, err := os.Stat(cfg.DBPath); errors.Is(err, fs.ErrNotExist) {
		return fail(fmt.Errorf("no database at %s", cfg.DBPath))
	} else if err != nil {
		return fail(err)
	}
	var clk clock.Clock = clock.Real{}
	if cfg.TestClockFile != "" {
		clk = clock.NewFileClock(cfg.TestClockFile, clk)
	}
	w, err := store.OpenWriter(cfg.DBPath)
	if err != nil {
		return fail(err)
	}
	defer w.Close()
	db := &store.DB{W: w, R: w, Path: cfg.DBPath}

	var lines []string
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		var touched []string
		// A shared visit whose author has taken the place off their list under the old id, and has it on the list under
		// neither id, is ended here: once moved, its page would look only at the new id, where no removal is (decision I-79).
		for old, now := range moves {
			res, err := tx.ExecContext(ctx, `DELETE FROM visit_shares WHERE place_id = ?1
				AND EXISTS (SELECT 1 FROM sync_items s WHERE s.user_id = visit_shares.user_id AND s.kind = 'visited' AND s.place_id = ?1 AND s.present = 0)
				AND NOT EXISTS (SELECT 1 FROM sync_items s WHERE s.user_id = visit_shares.user_id AND s.kind = 'visited' AND s.place_id IN (?1, ?2) AND s.present = 1)`, old, now)
			if err != nil {
				return fmt.Errorf("visit_shares: %w", err)
			}
			if n, _ := res.RowsAffected(); n > 0 {
				lines = append(lines, fmt.Sprintf("%s: %d shared visits ended, taken off the visited list", old, n))
			}
		}
		for _, table := range placeTables {
			ids, err := placeIDs(ctx, tx, table)
			if err != nil {
				return err
			}
			for _, old := range ids {
				now, ok := moves[old]
				if !ok {
					continue
				}
				res, err := tx.ExecContext(ctx, `UPDATE `+table+` SET place_id = ? WHERE place_id = ?`, now, old)
				if err != nil {
					return fmt.Errorf("%s: %w", table, err)
				}
				n, _ := res.RowsAffected()
				lines = append(lines, fmt.Sprintf("%s to %s: %d in %s", old, now, n, table))
				touched = append(touched, old, now)
			}
		}
		if err := status.RecomputeTx(ctx, tx, clk.Now(), touched...); err != nil {
			return err
		}
		if dry {
			return errDry
		}
		return nil
	})
	if err != nil && !errors.Is(err, errDry) {
		return fail(err)
	}
	sort.Strings(lines)
	for _, l := range lines {
		fmt.Fprintln(stdout, l)
	}
	switch {
	case len(lines) == 0:
		fmt.Fprintf(stdout, "nothing to move (%d ids in the file)\n", len(moves))
	case dry:
		fmt.Fprintln(stdout, "dry run: nothing was changed")
	}
	return 0
}

// errDry rolls the transaction of a dry run back.
var errDry = errors.New("dry run")

func placeIDs(ctx context.Context, tx *sql.Tx, table string) ([]string, error) {
	rows, err := tx.QueryContext(ctx, `SELECT DISTINCT place_id FROM `+table+` ORDER BY place_id`)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", table, err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}
