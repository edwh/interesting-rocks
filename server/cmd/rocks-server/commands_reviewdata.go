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
	"strings"

	"interestingrocks/internal/clock"
	"interestingrocks/internal/config"
	"interestingrocks/internal/datareview"
	"interestingrocks/internal/review"
	"interestingrocks/internal/store"
)

// rocks-server review-link <address> [--to /review/data]
//
// Prints, on stdout and nothing else, a review link for a reviewer: it signs a browser in and opens the reviews (or the
// page --to names, one of review.Landings) for 7 days, and works again until then (decisions I-73, I-93). It sends no
// mail. An address that is not on REVIEWER_EMAILS is refused (exit 1). Run on the host as the service user.
//
// rocks-server review-data put        reads the whole list as JSON on stdin and replaces what was there
// rocks-server review-data answers    prints the latest answer for each key as JSON, and changes nothing
//
// The data changes the weekly source check kept back for the owner, and his answers on /review/data (decision I-93;
// package datareview). put checks everything first: a bad list or a bad item changes nothing, exits 1 and says which
// item and why. Run over ssh by the check, on the host as the service user, beside a serving process.
func init() {
	commands["review-link"] = reviewLinkCommand
	commands["review-data"] = reviewDataCommand
}

// stdin is where review-data put reads; tests replace it.
var stdin io.Reader = os.Stdin

const (
	reviewLinkUsage = "usage: rocks-server review-link <address> [--to /review/data]"
	reviewDataUsage = `usage: rocks-server review-data put < list.json
       rocks-server review-data answers`
)

// openDB opens the server's database for a command, refusing a missing one or one without the review data tables.
func openDB(cfg *config.Config) (*store.DB, func(), error) {
	if _, err := os.Stat(cfg.DBPath); errors.Is(err, fs.ErrNotExist) {
		return nil, nil, fmt.Errorf("no database at %s", cfg.DBPath)
	} else if err != nil {
		return nil, nil, err
	}
	w, err := store.OpenWriter(cfg.DBPath)
	if err != nil {
		return nil, nil, err
	}
	var n int
	if err := w.QueryRow(`SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'data_held'`).Scan(&n); err != nil || n != 1 {
		w.Close()
		if err == nil {
			err = errors.New("the database has no review data tables yet: run rocks-server migrate")
		}
		return nil, nil, err
	}
	return &store.DB{W: w, R: w, Path: cfg.DBPath}, func() { w.Close() }, nil
}

func commandClock(cfg *config.Config) clock.Clock {
	var clk clock.Clock = clock.Real{}
	if cfg.TestClockFile != "" && cfg.Test() {
		clk = clock.NewFileClock(cfg.TestClockFile, clk)
	}
	return clk
}

func reviewLinkCommand(ctx context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	to := ""
	switch {
	case len(args) == 1:
	case len(args) == 3 && args[1] == "--to":
		to = args[2]
		if review.Landing(to) != to {
			fmt.Fprintf(stderr, "review-link: --to must be one of %s\n", strings.Join(review.Landings, ", "))
			return 2
		}
	default:
		fmt.Fprintln(stderr, reviewLinkUsage)
		return 2
	}
	email := strings.ToLower(strings.TrimSpace(args[0]))
	if !cfg.IsReviewer(email) {
		fmt.Fprintln(stderr, "review-link: that address is not on REVIEWER_EMAILS")
		return 1
	}
	db, done, err := openDB(cfg)
	if err != nil {
		fmt.Fprintln(stderr, "review-link:", err)
		return 1
	}
	defer done()
	var link string
	if err := db.Tx(ctx, func(tx *sql.Tx) error {
		var e error
		link, e = review.IssueLinkTx(ctx, tx, commandClock(cfg).Now(), email, review.MailLinkTTL)
		return e
	}); err != nil {
		fmt.Fprintln(stderr, "review-link:", err)
		return 1
	}
	out := cfg.PublicURL + "/review/session?t=" + link
	if to != "" {
		out += "&to=" + to
	}
	fmt.Fprintln(stdout, out)
	return 0
}

func reviewDataCommand(ctx context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	if len(args) != 1 || args[0] != "put" && args[0] != "answers" {
		fmt.Fprintln(stderr, reviewDataUsage)
		return 2
	}
	fail := func(err error) int { fmt.Fprintln(stderr, "review-data:", err); return 1 }
	var list datareview.List
	if args[0] == "put" {
		var err error
		if list, err = datareview.Parse(stdin); err != nil {
			return fail(err) // nothing changed; the message names the item and never a Milestone Society id
		}
	}
	db, done, err := openDB(cfg)
	if err != nil {
		return fail(err)
	}
	defer done()
	if args[0] == "put" {
		if err := datareview.Put(ctx, db, list); err != nil {
			return fail(err)
		}
		fmt.Fprintf(stdout, "%d items\n", len(list.Items))
		return 0
	}
	rows, err := datareview.Answers(ctx, db.R)
	if err != nil {
		return fail(err)
	}
	b, err := json.Marshal(rows)
	if err != nil {
		return fail(err)
	}
	fmt.Fprintln(stdout, string(b))
	return 0
}
