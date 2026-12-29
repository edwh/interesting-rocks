package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"

	"interestingrocks/internal/config"
	"interestingrocks/internal/places"
	"interestingrocks/internal/store"
)

// The places people add are published by the weekly run, never by export-corrections (new-places.md 5.1, decision
// I-92).
//
//	rocks-server places-current
//	rocks-server places-published [--none] < ids.json
//
// places-current prints every app-added place that should be on the map now, published before or not, as
// {"places":[{"id","layer","name","ll":[lat,lon],"about"?,"added"}]}, and changes nothing: the caller replaces its whole
// list with it. places-published reads {"ids":[...]}, the app-added places in the data that has just gone live (once it
// has been read back), and records them in one transaction; an empty list while places are published is refused unless
// --none. Exit 0 when done, 1 when refused or failed (nothing changed), 2 for a wrong use. No account detail is printed.
// Run on the host as the service user, beside a serving process.
func init() {
	commands["places-current"] = placesCurrentCommand
	commands["places-published"] = placesPublishedCommand
}

const (
	placesCurrentUsage   = "usage: rocks-server places-current"
	placesPublishedUsage = `usage: rocks-server places-published [--none] < {"ids":["ir-..."]}`
	// publishedBodyMax bounds what places-published reads: PublishedMax ids of 39 characters with their quotes.
	publishedBodyMax = places.PublishedMax*48 + 1024
)

// stdin is where places-published reads; tests replace it.
var stdin io.Reader = os.Stdin

// openDB opens the server's database for a command run beside the server.
func openDB(cfg *config.Config) (*store.DB, func(), error) {
	if _, err := os.Stat(cfg.DBPath); err != nil {
		return nil, nil, fmt.Errorf("no database at %s", cfg.DBPath)
	}
	w, err := store.OpenWriter(cfg.DBPath)
	if err != nil {
		return nil, nil, err
	}
	return &store.DB{W: w, R: w, Path: cfg.DBPath}, func() { w.Close() }, nil
}

func placesCurrentCommand(ctx context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	if len(args) != 0 {
		fmt.Fprintln(stderr, placesCurrentUsage)
		return 2
	}
	db, done, err := openDB(cfg)
	if err != nil {
		fmt.Fprintln(stderr, "places-current:", err)
		return 1
	}
	defer done()
	list, err := places.Current(ctx, db.R)
	if err != nil {
		fmt.Fprintln(stderr, "places-current:", err)
		return 1
	}
	b, _ := json.Marshal(map[string]any{"places": list})
	fmt.Fprintf(stdout, "%s\n", b)
	return 0
}

func placesPublishedCommand(ctx context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	none := false
	switch {
	case len(args) == 0:
	case len(args) == 1 && args[0] == "--none":
		none = true
	default:
		fmt.Fprintln(stderr, placesPublishedUsage)
		return 2
	}
	fail := func(err error) int { fmt.Fprintln(stderr, "places-published:", err); return 1 }
	in := stdin
	if in == nil {
		in = os.Stdin
	}
	raw, err := io.ReadAll(io.LimitReader(in, publishedBodyMax+1))
	if err != nil {
		return fail(err)
	}
	if len(raw) > publishedBodyMax {
		return fail(fmt.Errorf("the input is longer than %d bytes", publishedBodyMax))
	}
	var body struct {
		IDs *[]string `json:"ids"`
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil || body.IDs == nil {
		return fail(errors.New(`the input must be {"ids":[...]}, the ids of the places added through the app in the data now live`))
	}
	db, done, err := openDB(cfg)
	if err != nil {
		return fail(err)
	}
	defer done()
	res, err := places.Published(ctx, db, commandClock(cfg).Now(), *body.IDs, none)
	if err != nil {
		return fail(err)
	}
	fmt.Fprintf(stdout, "published %d, removed %d, back %d\n", res.Published, res.Removed, res.Back)
	return 0
}
