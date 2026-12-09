package ratelimit

import (
	"fmt"
	"runtime"
	"testing"
	"time"

	"interestingrocks/internal/clock"
)

var t0 = time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)

func newB(clk clock.Clock, capacity, refill float64, maxKeys int) *Buckets {
	return New(Config{Name: "t", Capacity: capacity, RefillPerSecond: refill, MaxKeys: maxKeys}, clk)
}

func isolatedPerKey(t *testing.T) {
	clk := clock.NewFake(t0)
	b := newB(clk, 2, 1.0/30, 100)
	for i := 0; i < 2; i++ {
		if ok, _ := b.Allow("a"); !ok {
			t.Fatalf("a refused at %d", i)
		}
	}
	if ok, _ := b.Allow("a"); ok {
		t.Fatal("third request for a should be refused")
	}
	if ok, _ := b.Allow("b"); !ok {
		t.Fatal("b must not share a's bucket")
	}
}

func refillsWithTheInjectedClock(t *testing.T) {
	clk := clock.NewFake(t0)
	b := newB(clk, 2, 1.0/30, 100)
	b.Allow("a")
	b.Allow("a")
	clk.Advance(29 * time.Second)
	if ok, _ := b.Allow("a"); ok {
		t.Fatal("29 s is not enough for one token at 1 per 30 s")
	}
	clk.Advance(2 * time.Second)
	if ok, _ := b.Allow("a"); !ok {
		t.Fatal("31 s should refill one token")
	}
	clk.Advance(time.Hour)
	for i := 0; i < 2; i++ {
		if ok, _ := b.Allow("a"); !ok {
			t.Fatal("the bucket never holds more than its capacity but holds that much")
		}
	}
	if ok, _ := b.Allow("a"); ok {
		t.Fatal("capacity is a ceiling")
	}
}

func retryAfterRoundsUp(t *testing.T) {
	clk := clock.NewFake(t0)
	b := newB(clk, 1, 1.0/30, 100)
	b.Allow("a")
	ok, wait := b.Allow("a")
	if ok || wait != 30 {
		t.Fatalf("ok=%v wait=%d, want refused and 30", ok, wait)
	}
	clk.Advance(10*time.Second + 500*time.Millisecond)
	if _, wait := b.Allow("a"); wait != 20 {
		t.Fatalf("19.5 s left must round up to 20, got %d", wait)
	}
}

func evictionIsLRU(t *testing.T) {
	clk := clock.NewFake(t0)
	b := newB(clk, 1, 0.001, 3)
	for _, k := range []string{"a", "b", "c"} {
		b.Allow(k)
	}
	b.Allow("a") // refused, but a is now the most recently used
	b.Allow("d") // evicts b, the least recently used
	if b.Len() != 3 {
		t.Fatalf("len %d, want 3", b.Len())
	}
	if !b.Has("a") || !b.Has("c") || !b.Has("d") || b.Has("b") {
		t.Fatalf("wrong survivors: a=%v b=%v c=%v d=%v", b.Has("a"), b.Has("b"), b.Has("c"), b.Has("d"))
	}
}

func sweeperRemovesIdle(t *testing.T) {
	clk := clock.NewFake(t0)
	b := newB(clk, 10, 1, 100) // a full refill takes 10 s
	for i := 0; i < 5; i++ {
		b.Allow(fmt.Sprint("k", i))
	}
	if n := b.Sweep(); n != 0 {
		t.Fatalf("nothing is idle yet, swept %d", n)
	}
	clk.Advance(5 * time.Second)
	b.Allow("k0") // k0 is touched again
	clk.Advance(8 * time.Second)
	// k1..k4 were last used 13 s ago (over the 10 s full refill); k0 8 s ago.
	if n := b.Sweep(); n != 4 {
		t.Fatalf("swept %d, want 4", n)
	}
	if b.Len() != 1 || !b.Has("k0") {
		t.Fatalf("len %d has k0 %v", b.Len(), b.Has("k0"))
	}
}

func boundedMemory(t *testing.T) {
	clk := clock.NewFake(t0)
	const max = 10000
	b := newB(clk, 5, 1, max)
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	for i := 0; i < 1_000_000; i++ {
		b.Allow(fmt.Sprintf("key-%d", i))
		if i%100000 == 0 && b.Len() > max {
			t.Fatalf("map grew to %d", b.Len())
		}
	}
	if b.Len() > max {
		t.Fatalf("map grew to %d, cap %d", b.Len(), max)
	}
	runtime.GC()
	runtime.ReadMemStats(&after)
	grown := int64(after.HeapAlloc) - int64(before.HeapAlloc)
	if grown > 5<<20 {
		t.Fatalf("heap grew by %d bytes, over 5 MB", grown)
	}
}

func nothingScansOnTheRequestPath(t *testing.T) {
	// Allocation per call must not depend on how many keys the limiter holds.
	clk := clock.NewFake(t0)
	small := newB(clk, 1e9, 1e9, 100000)
	big := newB(clk, 1e9, 1e9, 100000)
	for i := 0; i < 50000; i++ {
		big.Allow(fmt.Sprint("k", i))
	}
	small.Allow("hot")
	big.Allow("hot")
	a := testing.AllocsPerRun(200, func() { small.Allow("hot") })
	c := testing.AllocsPerRun(200, func() { big.Allow("hot") })
	if c > a+1 {
		t.Fatalf("allocations grew with the key count: %v with 1 key, %v with 50,000", a, c)
	}
	// And a hit on an existing key touches one entry: time for 10,000 hits is far below a full scan each.
	start := time.Now()
	for i := 0; i < 10000; i++ {
		big.Allow("hot")
	}
	if time.Since(start) > 500*time.Millisecond {
		t.Fatalf("10,000 calls took %v: something scans", time.Since(start))
	}
}
