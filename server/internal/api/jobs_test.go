package api_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/prune"
	"interestingrocks/internal/status"
	"interestingrocks/internal/testutil"
)

// timer is one wait the server asked for; the test fires it.
type timer struct {
	d  time.Duration
	ch chan time.Time
}

// fakeWait records every wait on a channel and returns a channel the test fires.
func fakeWait() (func(time.Duration) <-chan time.Time, chan timer) {
	timers := make(chan timer)
	return func(d time.Duration) <-chan time.Time {
		ch := make(chan time.Time, 1)
		timers <- timer{d, ch}
		return ch
	}, timers
}

func nextTimer(t *testing.T, timers chan timer) timer {
	t.Helper()
	select {
	case tm := <-timers:
		return tm
	case <-time.After(10 * time.Second):
		t.Fatal("the job never asked to wait")
		return timer{}
	}
}

func TestJobs(t *testing.T) {
	t.Run("SV-JOBS-01 the running server's daily prune follows the injected clock through prune.Loop: first run a minute after start, the next at PRUNE_HOUR of the fake clock [REQ-14]", func(t *testing.T) {
		wait, timers := fakeWait()
		h := testutil.New(t, testutil.WithWait(wait), testutil.WithEnv(map[string]string{"PRUNE_HOUR": "3"}))
		// A sign-in link that expired more than a day ago (by the fake clock) is what the first run removes.
		d := h.NewDevice()
		h.StartSignIn(d, "alice@example.org")
		h.Clock.Advance(26 * time.Hour)
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		go func() { h.Server.RunPrune(ctx); close(done) }()

		tm := nextTimer(t, timers)
		if tm.d != prune.FirstRunAfter {
			t.Fatalf("first wait %v, want %v", tm.d, prune.FirstRunAfter)
		}
		h.Clock.Advance(tm.d)
		tm.ch <- h.Clock.Now()
		tm = nextTimer(t, timers)
		now := h.Clock.Now()
		if want := prune.NextRun(now, 3).Sub(now); tm.d != want {
			t.Fatalf("second wait %v, want %v (from the fake clock %v)", tm.d, want, now)
		}
		if n := h.SQLInt(`SELECT count(*) FROM logins`); n != 0 {
			t.Fatalf("the first run did not prune: %d logins left", n)
		}
		if !strings.Contains(h.Logs.String(), `"step":"signin"`) {
			t.Fatalf("no prune line in the log: %s", h.Logs.String())
		}
		cancel()
		select {
		case tm.ch <- now:
		default:
		}
		<-done
	})

	t.Run("SV-JOBS-02 the maturity sweep runs every hour on the hour of the injected clock, so a new account's report counts within an hour of its minimum age [REQ-08]", func(t *testing.T) {
		restore := status.SetMinAccountAgeForTest(48 * time.Hour)
		defer restore()
		wait, timers := fakeWait()
		h := testutil.New(t, testutil.WithWait(wait))
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, rkRep("plaques-1201", "plaques"), 201)
		if rkStatus(t, h, a, "plaques-1201") != nil {
			t.Fatal("a young account counted")
		}
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		go func() { h.Server.RunHourly(ctx); close(done) }()

		// fire checks the wait the job asked for, moves the fake clock by it and lets the job run; the job's next
		// wait request (returned) shows the sweep has finished.
		fire := func(tm timer) timer {
			now := h.Clock.Now()
			next := now.Truncate(time.Hour).Add(time.Hour)
			if want := next.Sub(now); tm.d != want {
				t.Fatalf("wait %v at %v, want %v (to the next hour of the fake clock)", tm.d, now, want)
			}
			h.Clock.Advance(tm.d)
			tm.ch <- h.Clock.Now()
			return nextTimer(t, timers)
		}
		// The account was made at 10:15; the sweeps run at 11:00, 12:00, ... The 48th is at 47 h 45 min: still young.
		tm := nextTimer(t, timers)
		for i := 0; i < 48; i++ {
			tm = fire(tm)
		}
		if rkStatus(t, h, a, "plaques-1201") != nil {
			t.Fatal("counted before 48 hours")
		}
		// The 49th, at 48 h 45 min, finds the account old enough and its report counts.
		tm = fire(tm)
		st := rkStatus(t, h, a, "plaques-1201")
		if st == nil || rkJSON(st["found"]) != `{"last":"2026-12-08","n":1}` {
			t.Fatalf("after the hourly sweeps past 48 hours: %s", rkJSON(st))
		}
		if !strings.Contains(h.Logs.String(), `"job":"maturity"`) {
			t.Fatalf("no hourly line in the log: %s", h.Logs.String())
		}
		cancel()
		select {
		case tm.ch <- h.Clock.Now():
		default:
		}
		<-done
	})
}
