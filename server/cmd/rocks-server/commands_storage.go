package main

import (
	"context"
	"flag"
	"fmt"
	"io"

	"interestingrocks/internal/api"
	"interestingrocks/internal/config"
)

// rocks-server storage [--test-email]
//
// Prints how full everything is that can fill up. With --test-email it also sends one email, marked as a test, to whoever the
// storage alerts go to, which proves that they arrive (decision I-82).
func init() { commands["storage"] = storageCommand }

func storageCommand(ctx context.Context, cfg *config.Config, args []string, _ func(string) string, stdout, stderr io.Writer) int {
	fl := flag.NewFlagSet("storage", flag.ContinueOnError)
	fl.SetOutput(stderr)
	test := fl.Bool("test-email", false, "send a test email to the addresses that are told")
	if err := fl.Parse(args); err != nil {
		return 2
	}
	secret, err := cfg.Prepare()
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	srv, err := build(cfg, secret, api.NewLogger(stderr, level(cfg)), stderr)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	defer srv.DB.Close()
	lines, err := srv.StorageLines(ctx)
	for _, l := range lines {
		fmt.Fprintln(stdout, l)
	}
	if err != nil {
		fmt.Fprintln(stderr, "storage:", err)
		return 1
	}
	if *test {
		if err := srv.StorageTest(ctx); err != nil {
			fmt.Fprintln(stderr, "storage: the test email was not sent:", err)
			return 1
		}
		fmt.Fprintln(stdout, "test email sent")
	}
	return 0
}
