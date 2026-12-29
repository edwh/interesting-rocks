// Package geograph looks up a photo on Geograph (www.geograph.org.uk) when a place's page on the website is asked for
// (docs/app/design/server.md section 17). It keeps to Geograph's terms for this (their email to Edward, 19 December 2026,
// as site/app/lib/map/geograph.ts does for the map): the page shows the image from Geograph's own server, at the address the
// API gives and at most 640 px, linked to its photo page, with the credit of the API's realname field, its title and its
// licence; photos are looked up as they are needed, never in a batch, so lookups are also limited here.
package geograph

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// Every photo on Geograph has this licence.
const (
	Licence    = "CC BY-SA 2.0"
	LicenceURL = "https://creativecommons.org/licenses/by-sa/2.0/"
	Site       = "Geograph"
)

// Images is where the photos come from, for a page's content security policy.
const Images = "https://*.geograph.org.uk"

// PageRE is the address of a photo page; its number is the photo's id.
var PageRE = regexp.MustCompile(`^https://www\.geograph\.org\.uk/photo/([1-9]\d{0,9})$`)

// Photo is a photo as a page shows it.
type Photo struct {
	Src    string // the image on Geograph's server, as the API gave it
	Page   string // its photo page, which the image and the credit link to
	Title  string
	Artist string // the credit
	Text   string // the contributor's own description, "" for none
	W, H   int    // 0 when not given
}

const (
	apiBase  = "https://api.geograph.org.uk"
	timeout  = 2500 * time.Millisecond
	keepFor  = 24 * time.Hour
	retryIn  = 10 * time.Minute // after a lookup that failed
	keptMost = 5000             // photos kept in memory, about 1 kB each
	textMost = 4000             // characters of a description that are kept and shown
)

// Client looks photos up and keeps what it found for a day.
type Client struct {
	Key   string // sent as the API key: the website's domain name, as Geograph asks of a public web page. "": nothing is looked up
	Now   func() time.Time
	Allow func(ctx context.Context) bool // asked before a lookup that cannot be answered from memory; nil: always

	Base string       // for tests; "" is Geograph's
	HTTP *http.Client // for tests; nil is one with this package's time limit

	mu   sync.Mutex
	kept map[string]*entry
}

type entry struct {
	photo *Photo
	until time.Time
	done  chan struct{} // closed once the lookup has an answer
}

// Photo is the photo at a photo page, or nil: no key, not such a page, too many lookups just now, or no usable answer
// in time. Requests for the same photo share one lookup.
func (c *Client) Photo(ctx context.Context, page string) *Photo {
	m := PageRE.FindStringSubmatch(page)
	if c == nil || c.Key == "" || m == nil {
		return nil
	}
	now := c.Now()
	c.mu.Lock()
	e := c.kept[page]
	if e == nil || !e.until.IsZero() && now.After(e.until) {
		if c.Allow != nil && !c.Allow(ctx) {
			c.mu.Unlock()
			return nil
		}
		e = &entry{done: make(chan struct{})}
		c.make(now)
		c.kept[page] = e
		// The answer is kept for the next reader too, so it does not stop when this one leaves.
		go c.lookUp(context.WithoutCancel(ctx), e, page, m[1])
	}
	c.mu.Unlock()
	select {
	case <-e.done:
		return e.photo
	case <-ctx.Done():
		return nil
	}
}

// make has room for one more: what is out of date goes, and when that is not enough the tenth that goes out of date soonest,
// never everything, or a robot reading page after page would empty it for everyone. Called with the lock held.
func (c *Client) make(now time.Time) {
	if c.kept == nil {
		c.kept = map[string]*entry{}
	}
	if len(c.kept) < keptMost {
		return
	}
	for k, e := range c.kept {
		if !e.until.IsZero() && now.After(e.until) {
			delete(c.kept, k)
		}
	}
	if len(c.kept) < keptMost {
		return
	}
	type aged struct {
		page  string
		until time.Time
	}
	done := make([]aged, 0, len(c.kept))
	for k, e := range c.kept {
		if !e.until.IsZero() { // one still being looked up has readers waiting
			done = append(done, aged{k, e.until})
		}
	}
	slices.SortFunc(done, func(a, b aged) int { return a.until.Compare(b.until) })
	for _, a := range done[:min(len(done), keptMost/10)] {
		delete(c.kept, a.page)
	}
}

func (c *Client) lookUp(ctx context.Context, e *entry, page, id string) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	photo, err := c.fetch(ctx, page, id)
	c.mu.Lock()
	e.photo, e.until = photo, c.Now().Add(keepFor)
	if err != nil {
		e.until = c.Now().Add(retryIn)
	}
	c.mu.Unlock()
	close(e.done)
}

var errUnusable = errors.New("geograph: no usable answer")

func (c *Client) fetch(ctx context.Context, page, id string) (*Photo, error) {
	base, client := c.Base, c.HTTP
	if base == "" {
		base = apiBase
	}
	if client == nil {
		client = &http.Client{Timeout: timeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/api/photo/"+id+"/"+url.PathEscape(c.Key)+"?format=json", nil)
	if err != nil {
		return nil, err
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 256<<10))
	if err != nil || res.StatusCode != http.StatusOK {
		return nil, errUnusable
	}
	p := fromAPI(page, body)
	if p == nil {
		return nil, errUnusable
	}
	return p, nil
}

var (
	serverRE = regexp.MustCompile(`^https://([a-z0-9-]+\.)*geograph\.org\.uk$`)
	imageRE  = regexp.MustCompile(`^(/[A-Za-z0-9_-][A-Za-z0-9_.-]*)+\.jpe?g$`)
	numberRE = regexp.MustCompile(`(?im)^\s*Milestone Society National ID:.*$`) // the page shows the number already
	linesRE  = regexp.MustCompile(`\n{3,}`)
)

// fromAPI is the photo in the API's answer, or nil when it is not one a page may show: it must come from Geograph and
// have a name to credit.
func fromAPI(page string, body []byte) *Photo {
	var o struct {
		Title    string `json:"title"`
		RealName string `json:"realname"`
		Server   string `json:"imgserver"`
		Image    string `json:"image"`
		Comment  string `json:"comment"`
		Size     []any  `json:"sizeinfo"`
	}
	if json.Unmarshal(body, &o) != nil {
		return nil
	}
	p := &Photo{Page: page, Title: strings.TrimSpace(o.Title), Artist: strings.TrimSpace(o.RealName), Src: strings.TrimSpace(o.Server) + strings.TrimSpace(o.Image)}
	if p.Artist == "" || !serverRE.MatchString(strings.TrimSpace(o.Server)) || !imageRE.MatchString(strings.TrimSpace(o.Image)) {
		return nil
	}
	p.Text = strings.NewReplacer("\r\n", "\n", "\r", "\n").Replace(o.Comment)
	p.Text = strings.TrimSpace(linesRE.ReplaceAllString(numberRE.ReplaceAllString(p.Text, ""), "\n\n"))
	if t := []rune(p.Text); len(t) > textMost {
		p.Text = strings.TrimSpace(string(t[:textMost])) + "…"
	}
	if len(o.Size) >= 2 {
		if w, h := side(o.Size[0]), side(o.Size[1]); w > 0 && h > 0 {
			p.W, p.H = w, h
		}
	}
	return p
}

// side reads a width or a height, which the API gives as text or as a number.
func side(v any) int {
	n := 0
	switch x := v.(type) {
	case float64:
		n = int(x)
	case string:
		if json.Unmarshal([]byte(x), &n) != nil {
			return 0
		}
	}
	if n < 1 || n > 20000 {
		return 0
	}
	return n
}
