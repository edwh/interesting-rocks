// Package ratelimit holds token-bucket limiters with bounded memory (design section 14, D-SRV-26).
//
// Keys are hashed to 16 bytes. Entries live on an LRU list capped at MaxKeys: a hit moves to the front, and
// adding a key to a full map evicts the least recently used one in constant time. A sweeper removes entries
// idle for longer than a full refill, outside the request path. Time comes from the injected clock.
//
// What must survive a restart or an eviction is counted in SQLite by its owner, not here.
package ratelimit

import (
	"container/list"
	"context"
	"crypto/sha256"
	"math"
	"net/netip"
	"strings"
	"sync"
	"time"

	"interestingrocks/internal/clock"
)

// Config describes one limiter.
type Config struct {
	Name            string
	Capacity        float64 // the burst size
	RefillPerSecond float64
	MaxKeys         int // default 10,000
}

type entry struct {
	key    [16]byte
	tokens float64
	last   time.Time
}

// Buckets is a set of token buckets, one per key.
type Buckets struct {
	cfg Config
	clk clock.Clock

	mu    sync.Mutex
	items map[[16]byte]*list.Element
	lru   *list.List // front = most recently used

	wider []*wide // for keys that are an IPv6 /64; nil on a limiter that is itself one of these
}

// wide counts whole IPv6 networks: one home or office line is usually given a /56 or a /48, that is 256 or 65,536
// different /64s, so a limit by /64 alone is no limit on one line (decision I-81).
type wide struct {
	bits int
	*Buckets
}

// widths are the networks counted besides the /64, and how many times one /64's allowance each has. Several, because a
// phone network hands its customers /64s side by side.
var widths = []struct {
	bits  int
	times float64
}{{56, 4}, {48, 8}}

// Networks lists the wider networks of a client address key that is an IPv6 /64 ("2001:db8:1:2::/64"), narrowest first;
// nil for any other key.
func Networks(key string) []string {
	if !strings.HasSuffix(key, "/64") {
		return nil
	}
	p, err := netip.ParsePrefix(key)
	if err != nil || !p.Addr().Is6() {
		return nil
	}
	out := make([]string, len(widths))
	for i, w := range widths {
		n, _ := p.Addr().Prefix(w.bits)
		out[i] = n.String()
	}
	return out
}

// New returns a limiter. A zero MaxKeys means 10,000.
func New(cfg Config, clk clock.Clock) *Buckets {
	if cfg.MaxKeys <= 0 {
		cfg.MaxKeys = 10000
	}
	b := newBuckets(cfg, clk)
	for _, w := range widths {
		c := cfg
		c.Capacity, c.RefillPerSecond = cfg.Capacity*w.times, cfg.RefillPerSecond*w.times
		b.wider = append(b.wider, &wide{w.bits, newBuckets(c, clk)})
	}
	return b
}

func newBuckets(cfg Config, clk clock.Clock) *Buckets {
	return &Buckets{cfg: cfg, clk: clk, items: make(map[[16]byte]*list.Element), lru: list.New()}
}

// Name is the limiter's name, for logs.
func (b *Buckets) Name() string { return b.cfg.Name }

func hashKey(key string) [16]byte {
	sum := sha256.Sum256([]byte(key))
	var k [16]byte
	copy(k[:], sum[:16])
	return k
}

// Allow takes one token for key. When there is none it returns false and the whole seconds (rounded up, at
// least 1) until one token is available, for Retry-After. A key that is an IPv6 /64 also counts against its /56 and /48.
func (b *Buckets) Allow(key string) (ok bool, retryAfterS int) {
	if ok, wait := b.take(key); !ok {
		return false, wait
	}
	for i, n := range Networks(key) {
		if ok, wait := b.wider[i].take(n); !ok {
			return false, wait
		}
	}
	return true, 0
}

func (b *Buckets) take(key string) (ok bool, retryAfterS int) {
	now := b.clk.Now()
	k := hashKey(key)

	b.mu.Lock()
	defer b.mu.Unlock()

	var e *entry
	if el, found := b.items[k]; found {
		e = el.Value.(*entry)
		b.lru.MoveToFront(el)
		elapsed := now.Sub(e.last).Seconds()
		if elapsed > 0 {
			e.tokens = math.Min(b.cfg.Capacity, e.tokens+elapsed*b.cfg.RefillPerSecond)
		}
		e.last = now
	} else {
		if b.lru.Len() >= b.cfg.MaxKeys {
			oldest := b.lru.Back()
			delete(b.items, oldest.Value.(*entry).key)
			b.lru.Remove(oldest)
		}
		e = &entry{key: k, tokens: b.cfg.Capacity, last: now}
		b.items[k] = b.lru.PushFront(e)
	}
	if e.tokens >= 1 {
		e.tokens--
		return true, 0
	}
	if b.cfg.RefillPerSecond <= 0 {
		return false, 3600
	}
	wait := int(math.Ceil((1 - e.tokens) / b.cfg.RefillPerSecond))
	if wait < 1 {
		wait = 1
	}
	return false, wait
}

// Len is the number of keys held.
func (b *Buckets) Len() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.lru.Len()
}

// Has reports whether key is held (a test helper; it does not touch the LRU order).
func (b *Buckets) Has(key string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	_, ok := b.items[hashKey(key)]
	return ok
}

// Sweep removes entries idle for longer than a full refill and returns how many it removed.
func (b *Buckets) Sweep() int {
	for _, w := range b.wider {
		w.Sweep()
	}
	now := b.clk.Now()
	idle := time.Duration(0)
	if b.cfg.RefillPerSecond > 0 {
		idle = time.Duration(b.cfg.Capacity / b.cfg.RefillPerSecond * float64(time.Second))
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	removed := 0
	// The back of the list is the least recently used, so stop at the first entry that is not idle.
	for el := b.lru.Back(); el != nil; el = b.lru.Back() {
		e := el.Value.(*entry)
		if now.Sub(e.last) <= idle {
			break
		}
		delete(b.items, e.key)
		b.lru.Remove(el)
		removed++
	}
	return removed
}

// Run sweeps once a minute until ctx ends.
func (b *Buckets) Run(ctx context.Context) {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			b.Sweep()
		}
	}
}
