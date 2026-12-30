package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"

	"interestingrocks/internal/config"
	"interestingrocks/internal/export"
)

// The corrections the owner accepted go on the map with the daily update, as the places people add do (server.md 8.3,
// decision I-97). Until 30 December 2026 a command had to be run by hand to export them, and never was.
//
//	rocks-server corrections-current [--site URL]
//	rocks-server corrections-published < ids.json
//
// corrections-current prints every accepted correction that belongs on the map now, live already or not, as the file
// scripts/layers/apply-corrections.mjs reads, and changes nothing. corrections-published reads {"ids":[3,4]}, the numbers of
// the corrections in the data that has just gone live (each change's "rows"), and records them in one transaction; the app then
// thanks the people who sent them. Exit 0 when done, 1 when refused or failed (nothing changed), 2 for a wrong use. No account
// detail is printed. Run on the host as the service user, beside a serving process.
func init() {
	commands["corrections-current"] = correctionsCurrentCommand
	commands["corrections-published"] = correctionsPublishedCommand
}

const correctionsPublishedUsage = `usage: rocks-server corrections-published < {"ids":[1,2]}`

func correctionsCurrentCommand(ctx context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("corrections-current", flag.ContinueOnError)
	fs.SetOutput(stderr)
	site := fs.String("site", cfg.PublicURL, "site address written into the file")
	if err := fs.Parse(args); err != nil || fs.NArg() != 0 {
		return 2
	}
	db, done, err := openDB(cfg)
	if err != nil {
		fmt.Fprintln(stderr, "corrections-current:", err)
		return 1
	}
	defer done()
	f, sum, err := export.Current(ctx, db, commandClock(cfg).Now(), *site)
	if err != nil {
		fmt.Fprintln(stderr, "corrections-current:", err)
		return 1
	}
	stdout.Write(export.Encode(f))
	fmt.Fprintln(stderr, sum)
	return 0
}

func correctionsPublishedCommand(ctx context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	if len(args) != 0 {
		fmt.Fprintln(stderr, correctionsPublishedUsage)
		return 2
	}
	fail := func(err error) int { fmt.Fprintln(stderr, "corrections-published:", err); return 1 }
	in := stdin
	if in == nil {
		in = os.Stdin
	}
	const most = export.PublishedMax*21 + 1024
	raw, err := io.ReadAll(io.LimitReader(in, most+1))
	if err != nil {
		return fail(err)
	}
	if len(raw) > most {
		return fail(fmt.Errorf("the input is longer than %d bytes", most))
	}
	var body struct {
		IDs *[]int64 `json:"ids"`
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil || body.IDs == nil {
		return fail(errors.New(`the input must be {"ids":[...]}, the numbers of the corrections in the data now live`))
	}
	db, done, err := openDB(cfg)
	if err != nil {
		return fail(err)
	}
	defer done()
	n, err := export.Published(ctx, db, commandClock(cfg).Now(), *body.IDs)
	if err != nil {
		return fail(err)
	}
	fmt.Fprintf(stdout, "published %d\n", n)
	return 0
}
