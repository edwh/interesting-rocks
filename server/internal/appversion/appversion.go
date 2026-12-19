// Package appversion holds the oldest app the server works with, per platform, and the version people are told to
// update to (Edward, 19 December 2026: a minimum app version that forces an upgrade, as in his Booktastic app). It has
// no net/http in it: the gate and the endpoint are in package api, the command in cmd/rocks-server.
//
// The rules are rows of the meta table (`app.min.<platform>`, `app.recommended.<platform>`), set with
// `rocks-server app-version` on the host, so raising a minimum needs no deploy and no restart: the server reads the rows
// again at most every 10 seconds. MIN_APP_VERSION, the older setting from the environment, still applies to every
// platform; the higher of the two wins.
package appversion

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"interestingrocks/internal/clock"
	"interestingrocks/internal/store"
)

// Platforms are the app's platforms that can have a rule, in the order `show` lists them.
var Platforms = []string{"android", "ios", "web"}

// RereadEvery is how long the server uses the rules it has read before reading them again.
const RereadEvery = 10 * time.Second

// Rule is one platform's: below Min the app is refused, below Recommended it is told a newer version is out.
// An empty string is no rule.
type Rule struct {
	Min         string `json:"min"`
	Recommended string `json:"recommended"`
}

// Rules are the rules by platform.
type Rules map[string]Rule

// Client is what a request says about the app that sent it. Version is empty when the request does not name one
// (a browser, a script); Platform is empty when it cannot be told.
type Client struct {
	Version  string
	Platform string
}

// Decision is the answer for one client.
type Decision struct {
	// Refuse: the app is older than its platform's minimum.
	Refuse bool
	// Recommend: the app is older than its platform's recommended version (and not refused).
	Recommend   bool
	Min         string
	Recommended string
}

var versionRE = regexp.MustCompile(`^\d{1,6}\.\d{1,6}\.\d{1,6}$`)

// ValidVersion: three dotted whole numbers, as the app's versions are ("0.8.0").
func ValidVersion(v string) bool { return versionRE.MatchString(v) }

// ValidPlatform: one of Platforms.
func ValidPlatform(p string) bool {
	for _, x := range Platforms {
		if x == p {
			return true
		}
	}
	return false
}

func parts(v string) ([3]int, bool) {
	var out [3]int
	core := v
	if i := strings.IndexAny(core, "-+"); i >= 0 {
		core = core[:i]
	}
	ps := strings.Split(core, ".")
	if len(ps) != 3 {
		return out, false
	}
	for i, p := range ps {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return out, false
		}
		out[i] = n
	}
	return out, true
}

// Less reports whether version a is older than b. Either one not a version: false (nothing is refused on a guess).
func Less(a, b string) bool {
	x, ok1 := parts(a)
	y, ok2 := parts(b)
	if !ok1 || !ok2 {
		return false
	}
	for i := 0; i < 3; i++ {
		if x[i] != y[i] {
			return x[i] < y[i]
		}
	}
	return false
}

// higher is the later of two versions, either of which may be empty.
func higher(a, b string) string {
	if a == "" {
		return b
	}
	if b == "" || Less(b, a) {
		return a
	}
	return b
}

// agentRE finds the app's token anywhere in the user agent, as a word of its own, with the platform the app's own HTTP
// client puts after it ("InterestingRocks/0.8.0 (android)"). The web view's own requests (the photo upload) end with
// "InterestingRocks/0.8.0 (+https://interesting-rocks.org/)", which names no platform (api.md D-API-07).
var agentRE = regexp.MustCompile(`(?:^|[\s(;,])InterestingRocks/(\d+\.\d+\.\d+)(?:[-+][0-9A-Za-z.-]*)?(?:\s+\(([a-z]+)\))?`)

// FromAgent reads the app's version and platform from a user agent. When the token names no platform, the system's
// own agent tells Android from iPhone and iPad; an iPad that presents itself as a Mac is left unknown.
func FromAgent(ua string) Client {
	m := agentRE.FindStringSubmatch(ua)
	if m == nil {
		return Client{}
	}
	c := Client{Version: m[1]}
	if ValidPlatform(m[2]) {
		c.Platform = m[2]
		return c
	}
	switch {
	case strings.Contains(ua, "Android"):
		c.Platform = "android"
	case strings.Contains(ua, "iPhone"), strings.Contains(ua, "iPad"), strings.Contains(ua, "iPod"):
		c.Platform = "ios"
	}
	return c
}

// Decide applies the rules (and the environment's minimum, for every platform) to one client. A client that names no
// version, or whose platform cannot be told, is never refused: every released app names both on its own requests, so
// what is left is browsers, scripts and the web view's photo upload on an iPad presenting itself as a Mac.
func Decide(rules Rules, envMin string, c Client) Decision {
	if c.Version == "" {
		return Decision{}
	}
	var r Rule
	if c.Platform != "" {
		r = rules[c.Platform]
		r.Min = higher(r.Min, envMin)
	} else if envMin != "" {
		r.Min = envMin
	}
	d := Decision{Min: r.Min, Recommended: r.Recommended}
	switch {
	case r.Min != "" && Less(c.Version, r.Min):
		d.Refuse = true
	case r.Recommended != "" && Less(c.Version, r.Recommended):
		d.Recommend = true
	}
	return d
}

func init() {
	store.RegisterQuery("appversion.rules", `SELECT key, value FROM meta WHERE key LIKE 'app.min.%' OR key LIKE 'app.recommended.%'`)
}

// Load reads the rules from the meta table.
func Load(ctx context.Context, db *sql.DB) (Rules, error) {
	rows, err := db.QueryContext(ctx, `SELECT key, value FROM meta WHERE key LIKE 'app.min.%' OR key LIKE 'app.recommended.%'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := Rules{}
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		kind, platform, ok := strings.Cut(strings.TrimPrefix(k, "app."), ".")
		if !ok || !ValidPlatform(platform) || !ValidVersion(v) {
			continue
		}
		r := out[platform]
		if kind == "min" {
			r.Min = v
		} else {
			r.Recommended = v
		}
		out[platform] = r
	}
	return out, rows.Err()
}

// ErrBad is a command argument that is not a platform, a version or "off".
var ErrBad = errors.New("appversion: bad argument")

// Set writes one rule: kind is "min" or "recommended", value a version or "off" (no rule).
func Set(ctx context.Context, db *store.DB, kind, platform, value string) error {
	if (kind != "min" && kind != "recommended") || !ValidPlatform(platform) || (value != "off" && !ValidVersion(value)) {
		return fmt.Errorf("%w: %s %s %s", ErrBad, kind, platform, value)
	}
	key := "app." + kind + "." + platform
	return db.Tx(ctx, func(tx *sql.Tx) error {
		if value == "off" {
			_, err := tx.ExecContext(ctx, `DELETE FROM meta WHERE key = ?`, key)
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value)
		return err
	})
}

// Cache keeps the rules it last read for RereadEvery of the injected clock. A failed read keeps the rules it had
// (none, before the first), so a busy database never shuts anyone out.
type Cache struct {
	DB    *sql.DB
	Clock clock.Clock

	mu    sync.Mutex
	at    time.Time
	have  bool
	rules Rules
}

// Rules are the rules in force.
func (c *Cache) Rules(ctx context.Context) Rules {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.Clock.Now()
	if c.have && now.Sub(c.at) < RereadEvery && !now.Before(c.at) {
		return c.rules
	}
	r, err := Load(ctx, c.DB)
	c.at, c.have = now, true
	if err == nil {
		c.rules = r
	}
	return c.rules
}
