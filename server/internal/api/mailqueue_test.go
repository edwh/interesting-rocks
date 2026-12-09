package api_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/testutil"
)

// Review round 2: what the web forms' mail queue must log (SA-06, SA-01b) and when the deletion form does its work
// (SD-9). The forms answer the same page whatever happens, so the log is the owner's only view of a failure.

func logLines(h *testutil.Harness, msg string) []string {
	var out []string
	for _, line := range strings.Split(h.Logs.String(), "\n") {
		if strings.Contains(line, `"msg":"`+msg+`"`) {
			out = append(out, line)
		}
	}
	return out
}

func TestMailQueue_FailureIsLoggedWithKindOnly(t *testing.T) {
	t.Run("SV-MAIL-30 SA-06 review and deletion-form mail that fails after the answer is logged by kind, with no address or link [REQ-10][REQ-14]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		d := h.NewDevice()
		h.SignIn(d, "alice@example.org")
		h.Mail.SetError(errors.New("dial tcp 127.0.0.1:7499: connect: connection refused"))
		for _, f := range []struct{ path, form string }{{"/review/signin", "email=owner%40example.org"}, {"/account/delete", "email=alice%40example.org"}} {
			if r := h.Do("POST", f.path, "", nil, testutil.Form(f.form)); r.Status != 200 {
				t.Fatalf("%s: %d", f.path, r.Status)
			}
		}
		h.Server.MailQueue().Close() // drain: every queued job and mail has run
		lines := logLines(h, "queued mail not sent")
		if len(lines) != 2 || !strings.Contains(lines[0]+lines[1], `"kind":"review"`) || !strings.Contains(lines[0]+lines[1], `"kind":"deletion"`) {
			t.Fatalf("want one line for each kind, got %q\nlog:\n%s", lines, h.Logs.String())
		}
		for _, secret := range []string{"owner@example.org", "alice@example.org", "example.org", "t=", "session?"} {
			if strings.Contains(h.Logs.String(), secret) {
				t.Fatalf("the log holds %q:\n%s", secret, h.Logs.String())
			}
		}
	})

	t.Run("SV-MAIL-31 SA-01b the review sign-in form logs one line when the mail ceiling holds its mail back [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t, testutil.WithEnv(map[string]string{"RATE_MAIL_PER_HOUR": "2"}))
		now := h.Clock.Now().Unix()
		h.MustExec("INSERT INTO mail_log(at, kind) VALUES (?, 'deletion'), (?, 'deletion')", now, now)
		if r := h.Do("POST", "/review/signin", "", nil, testutil.Form("email=owner%40example.org")); r.Status != 200 {
			t.Fatalf("%d", r.Status)
		}
		h.Server.MailQueue().Close()
		if n := h.Mail.Count(); n != 1 { // the owner's own sign-in in reviewHarness
			t.Fatalf("%d mails", n)
		}
		lines := logLines(h, "review sign-in mail held back by the mail ceiling")
		if len(lines) != 1 || strings.Contains(lines[0], "owner@") {
			t.Fatalf("lines %q\nlog:\n%s", lines, h.Logs.String())
		}
	})

	t.Run("SV-MAIL-32 SA-06 a full web-form queue logs the dropped message by kind [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t, testutil.Unlimited())
		gate := make(chan struct{})
		h.Mail.SetBlock(gate) // the worker holds the first message until the gate opens
		for i := 0; i < 70; i++ {
			h.Do("POST", "/review/signin", "", nil, testutil.Form("email=owner%40example.org"))
		}
		close(gate)
		h.Server.MailQueue().Close()
		if len(logLines(h, "mail queue full: message dropped")) == 0 {
			t.Fatalf("no line for the dropped messages:\n%s", h.Logs.String())
		}
	})
}

func TestDeleteForm_WorkRunsAfterTheAnswer(t *testing.T) {
	t.Run("SV-PAGE-54 SD-9 the deletion form answers before it looks the address up: the lookup and the write run in the queue's worker [REQ-14]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		d := h.NewDevice()
		h.SignIn(d, "alice@example.org")
		gate := make(chan struct{})
		h.Mail.SetBlock(gate)
		// The owner's review link is taken by the worker, which is then held in the send; the deletion form for a
		// known address must answer while the worker is still held, so the handler itself cannot have written
		// the deletion request (before the fix it did, between the flush and the end of the answer).
		h.Do("POST", "/review/signin", "", nil, testutil.Form("email=owner%40example.org"))
		r := h.Do("POST", "/account/delete", "", nil, testutil.Form("email=alice%40example.org"))
		if r.Status != 200 {
			t.Fatalf("%d", r.Status)
		}
		if n := h.SQLInt("SELECT count(*) FROM deletions"); n != 0 {
			t.Fatalf("the handler wrote %d deletion request(s) before it answered", n)
		}
		close(gate)
		deadline := time.Now().Add(5 * time.Second)
		for h.SQLInt("SELECT count(*) FROM deletions") != 1 {
			if time.Now().After(deadline) {
				t.Fatal("the queued job never wrote the deletion request")
			}
			time.Sleep(2 * time.Millisecond)
		}
		h.Server.MailQueue().Close()
		if h.Mail.Last().To != "alice@example.org" {
			t.Fatalf("mail to %q", h.Mail.Last().To)
		}
	})
}
