// Package clock is the one source of time. Code takes a Clock and never calls time.Now itself, so tests
// move time with a Fake (design D-SRV-03).
package clock

import (
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Clock tells the time.
type Clock interface {
	Now() time.Time
}

// Real is the system clock.
type Real struct{}

// Now returns the system time.
func (Real) Now() time.Time { return time.Now() }

// Fake is a clock that moves only when a test says so. It is safe for concurrent use.
type Fake struct {
	mu sync.Mutex
	t  time.Time
}

// NewFake returns a Fake standing at t.
func NewFake(t time.Time) *Fake { return &Fake{t: t} }

// Now returns the fake time.
func (f *Fake) Now() time.Time {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.t
}

// Advance moves the fake time forward (or back, with a negative d).
func (f *Fake) Advance(d time.Duration) {
	f.mu.Lock()
	f.t = f.t.Add(d)
	f.mu.Unlock()
}

// Set puts the fake time at t.
func (f *Fake) Set(t time.Time) {
	f.mu.Lock()
	f.t = t
	f.mu.Unlock()
}

// FileClock reads the time from a file on every call, so a browser test can move time by writing the file.
// The file holds Unix seconds or an RFC 3339 instant. It is only built when ROCKS_ENV=test (see config).
// A missing or unreadable file, or unparsable content, falls back to Fallback.
type FileClock struct {
	path     string
	fallback Clock
}

// NewFileClock returns a FileClock reading path.
func NewFileClock(path string, fallback Clock) *FileClock {
	return &FileClock{path: path, fallback: fallback}
}

// Now returns the time in the file, or the fallback's time.
func (c *FileClock) Now() time.Time {
	b, err := os.ReadFile(c.path)
	if err != nil {
		return c.fallback.Now()
	}
	s := strings.TrimSpace(string(b))
	if secs, err := strconv.ParseInt(s, 10, 64); err == nil {
		return time.Unix(secs, 0).UTC()
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.UTC()
	}
	return c.fallback.Now()
}
