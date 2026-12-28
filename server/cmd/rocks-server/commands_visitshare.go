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
	"strconv"

	"interestingrocks/internal/clock"
	"interestingrocks/internal/config"
	"interestingrocks/internal/placepages"
	"interestingrocks/internal/store"
	"interestingrocks/internal/visits"
)

// rocks-server visit-share make <report number>
// rocks-server visit-share remove <key>
//
// make shares a visit for the person whose it is, when they ask for it: its page shows the newest photo they sent with the
// visit, the name on that photo, and the note they wrote. It prints the page's address, the same one when run again. remove
// takes a shared visit down, for its author or because of what is on it. Both change the server's database directly, beside
// a serving process. Run on the host as the service user.
func init() {
	commands["visit-share"] = visitShareCommand
}

const visitShareUsage = `usage: rocks-server visit-share make <report number>
       rocks-server visit-share remove <key>`

func visitShareCommand(ctx context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	if len(args) != 2 || args[0] != "make" && args[0] != "remove" {
		fmt.Fprintln(stderr, visitShareUsage)
		return 2
	}
	fail := func(err error) int { fmt.Fprintln(stderr, "visit-share:", err); return 1 }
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
	if args[0] == "remove" {
		if err := visits.Remove(ctx, db, args[1]); err != nil {
			return fail(err)
		}
		fmt.Fprintln(stdout, "removed")
		return 0
	}

	seq, err := strconv.ParseInt(args[1], 10, 64)
	if err != nil || cfg.PlacePagesDB == "" {
		fmt.Fprintln(stderr, visitShareUsage+"\nPLACE_PAGES_DB must be set: the page is made from it")
		return 2
	}
	var s visits.Share
	var body string
	err = w.QueryRowContext(ctx, `SELECT user_id, place_id, day, id, body FROM reports WHERE seq = ? AND status = 'active' AND outcome = 'found'`, seq).
		Scan(&s.UserID, &s.PlaceID, &s.Day, &s.Report, &body)
	if errors.Is(err, sql.ErrNoRows) {
		return fail(fmt.Errorf("report %d is not a visit that found its place", seq))
	} else if err != nil {
		return fail(err)
	}
	var said struct{ Note string }
	if err := json.Unmarshal([]byte(body), &said); err != nil {
		return fail(err)
	}
	s.Words = said.Note
	err = w.QueryRowContext(ctx, `SELECT id, credit FROM photos WHERE user_id = ? AND report_id = ? AND state IN ('pending','accepted') ORDER BY seq DESC LIMIT 1`, s.UserID, s.Report).
		Scan(&s.PhotoID, &s.Credit)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fail(err)
	}
	pages := placepages.New(placepages.Options{DB: cfg.PlacePagesDB, PublicURL: cfg.PublicURL, AppID: cfg.AppID, Now: clk.Now})
	defer pages.Close()
	pl, err := pages.Find(ctx, s.PlaceID)
	var moved *placepages.Moved
	if errors.As(err, &moved) {
		pl, err = pages.Find(ctx, moved.To)
	}
	if err != nil {
		return fail(fmt.Errorf("the visit's place: %w", err))
	}
	s.PlaceID = pl.ID
	key, err := visits.Make(ctx, db, clk.Now(), s)
	if err != nil {
		return fail(err)
	}
	fmt.Fprintln(stdout, cfg.PublicURL+placepages.VisitPath(key))
	return 0
}
