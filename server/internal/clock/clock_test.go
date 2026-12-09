package clock

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func fakeStartsWhereToldAndMovesOnlyWhenAsked(t *testing.T) {
	start := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	f := NewFake(start)
	if !f.Now().Equal(start) {
		t.Fatalf("Now = %v", f.Now())
	}
	f.Advance(15*time.Minute + time.Second)
	if want := start.Add(15*time.Minute + time.Second); !f.Now().Equal(want) {
		t.Fatalf("after Advance Now = %v, want %v", f.Now(), want)
	}
	f.Set(start)
	if !f.Now().Equal(start) {
		t.Fatalf("after Set Now = %v", f.Now())
	}
}

func realIsNearTheSystemClock(t *testing.T) {
	d := time.Since(Real{}.Now())
	if d < -time.Second || d > time.Second {
		t.Fatalf("Real clock is %v away from the system clock", d)
	}
}

func fileClockReadsUnixSecondsAndRFC3339FromTheFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "clock")
	c := NewFileClock(path, NewFake(time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)))

	// No file yet: the fallback answers.
	if got := c.Now().Year(); got != 2030 {
		t.Fatalf("fallback year = %d", got)
	}
	if err := os.WriteFile(path, []byte("1765190400\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := c.Now().UTC(); !got.Equal(time.Unix(1765190400, 0)) {
		t.Fatalf("unix seconds: %v", got)
	}
	if err := os.WriteFile(path, []byte("2026-12-09T10:00:00Z"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := c.Now().UTC(); !got.Equal(time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)) {
		t.Fatalf("rfc3339: %v", got)
	}
	// Garbage falls back rather than breaking time.
	if err := os.WriteFile(path, []byte("not a time"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := c.Now().Year(); got != 2030 {
		t.Fatalf("garbage should fall back, got year %d", got)
	}
}
