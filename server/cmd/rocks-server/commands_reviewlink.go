package main

import (
	"context"
	"database/sql"
	"fmt"
	"io"
	"strings"

	"interestingrocks/internal/clock"
	"interestingrocks/internal/config"
	"interestingrocks/internal/review"
)

// rocks-server review-link <address> [--to /review/photos]
//
// Prints, on stdout and nothing else, a review link for a reviewer: it signs a browser in and opens the reviews (or the
// page --to names, one of review.Landings) for 7 days, and works again until then (decisions I-73, I-93). It sends no
// mail. An address that is not on REVIEWER_EMAILS is refused (exit 1). Run on the host as the service user.
func init() {
	commands["review-link"] = reviewLinkCommand
}

const reviewLinkUsage = "usage: rocks-server review-link <address> [--to /review/photos]"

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
