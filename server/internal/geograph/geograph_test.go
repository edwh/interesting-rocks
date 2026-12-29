package geograph

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const page = "https://www.geograph.org.uk/photo/1234567"

// The shape of the API's answer (19 December 2026), with made-up words.
const answer = `{"title":" Old stone ","realname":"A. N. Other","imgserver":"https://s0.geograph.org.uk","image":"\/geophotos\/01\/23\/45\/1234567_abcdef01.jpg",
	"sizeinfo":["480","640","0"],"comment":"By the road.\r\n\r\n\r\n\r\nInscription reads:-\r\nTo \/ Testing\r\nMilestone Society National ID: ZZ_TEST01"}`

func client(t *testing.T, h http.HandlerFunc) (*Client, *time.Time) {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	now := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	var mu sync.Mutex
	return &Client{Key: "rocks.example.org", Base: srv.URL, Now: func() time.Time { mu.Lock(); defer mu.Unlock(); return now }}, &now
}

func TestPhoto(t *testing.T) {
	t.Run("SV-GEO-01 a photo page's photo is looked up once with the website's name as the key, and kept for a day: its address as given, title, credit, size and description without the Society's number [REQ-13]", func(t *testing.T) {
		var asked atomic.Int32
		c, now := client(t, func(w http.ResponseWriter, r *http.Request) {
			asked.Add(1)
			if r.URL.Path != "/api/photo/1234567/rocks.example.org" || r.URL.Query().Get("format") != "json" {
				t.Errorf("asked for %s", r.URL)
			}
			time.Sleep(20 * time.Millisecond)
			io.WriteString(w, answer)
		})
		var wg sync.WaitGroup
		for range 8 {
			wg.Go(func() {
				p := c.Photo(context.Background(), page)
				if p == nil || *p != (Photo{Src: "https://s0.geograph.org.uk/geophotos/01/23/45/1234567_abcdef01.jpg", Page: page, Title: "Old stone", Artist: "A. N. Other",
					Text: "By the road.\n\nInscription reads:-\nTo / Testing", W: 480, H: 640}) {
					t.Errorf("%+v", p)
				}
			})
		}
		wg.Wait()
		if n := asked.Load(); n != 1 {
			t.Errorf("%d look-ups for one photo", n)
		}
		*now = now.Add(25 * time.Hour)
		if c.Photo(context.Background(), page) == nil || asked.Load() != 2 {
			t.Errorf("a day later: %d look-ups", asked.Load())
		}
	})
	t.Run("SV-GEO-02 nothing is shown, and Geograph is not asked again for ten minutes, when it answers with an error, late, or with something that is not its own photo with a name to credit [REQ-13]", func(t *testing.T) {
		swap := func(old, new string) string { return strings.Replace(answer, old, new, 1) }
		for name, body := range map[string]string{
			"an error": "", "not JSON": "<html>", "another site": swap("https://s0.geograph.org.uk", "https://example.org"), "a look-alike": swap("https://s0.geograph.org.uk", "https://geograph.org.uk.example.org"),
			"plain http": swap("https://s0", "http://s0"), "no name": swap("A. N. Other", " "), "a path upwards": swap("geophotos", ".."), "not a picture": swap(".jpg", ".svg"), "markup in the address": swap("1234567_", `\"onerror=`),
		} {
			var asked atomic.Int32
			c, now := client(t, func(w http.ResponseWriter, r *http.Request) {
				asked.Add(1)
				if body == "" {
					w.WriteHeader(http.StatusServiceUnavailable)
				}
				io.WriteString(w, body)
			})
			if p := c.Photo(context.Background(), page); p != nil {
				t.Errorf("%s: %+v", name, p)
			}
			if c.Photo(context.Background(), page); asked.Load() != 1 {
				t.Errorf("%s: asked %d times", name, asked.Load())
			}
			*now = now.Add(11 * time.Minute)
			if c.Photo(context.Background(), page); asked.Load() != 2 {
				t.Errorf("%s: not asked again later", name)
			}
		}
		wait := make(chan struct{})
		c, _ := client(t, func(http.ResponseWriter, *http.Request) { <-wait })
		defer close(wait)
		ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()
		if begun := time.Now(); c.Photo(ctx, page) != nil || time.Since(begun) > time.Second {
			t.Errorf("a page waited %v for an answer that does not come", time.Since(begun))
		}
	})
	t.Run("SV-GEO-03 with no key, for an address that is not a photo page, or past the limit, Geograph is not asked [REQ-13]", func(t *testing.T) {
		var asked atomic.Int32
		c, _ := client(t, func(w http.ResponseWriter, r *http.Request) { asked.Add(1); io.WriteString(w, answer) })
		for _, bad := range []string{"", "https://www.geograph.org.uk/photo/", "https://www.geograph.org.uk/photo/12/../3", "http://www.geograph.org.uk/photo/1", "https://www.geograph.ie/photo/1", page + "?x"} {
			if c.Photo(context.Background(), bad) != nil {
				t.Errorf("%q has a photo", bad)
			}
		}
		allowed := false
		c.Allow = func(context.Context) bool { return allowed }
		if c.Photo(context.Background(), page) != nil || asked.Load() != 0 {
			t.Errorf("asked %d times", asked.Load())
		}
		allowed = true
		if c.Photo(context.Background(), page) == nil || asked.Load() != 1 {
			t.Error("not asked once it was allowed")
		}
		allowed = false
		if c.Photo(context.Background(), page) == nil {
			t.Error("what is kept needs no look-up")
		}
		var none *Client
		if none.Photo(context.Background(), page) != nil || (&Client{Now: time.Now}).Photo(context.Background(), page) != nil {
			t.Error("a photo without a key")
		}
	})
}
