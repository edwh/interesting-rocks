package placepages

import (
	"bytes"
	"container/list"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"interestingrocks/internal/geograph"
)

// Options are what New needs.
type Options struct {
	DB        string // the places database's path (PLACE_PAGES_DB)
	PublicURL string // no slash at the end
	AppID     string // the Android application's id, for its store address
	Now       func() time.Time
}

// Pages makes the pages and the pictures.
type Pages struct {
	src       *Source
	publicURL string
	host      string
	playURL   string

	// One picture is drawn at a time: the canvas is the painter's own, and the server is small.
	slot    chan struct{}
	waiting atomic.Int32
	painter *painter
	made    pictures
}

// ErrBusy: too many pictures are waiting to be drawn.
var ErrBusy = errors.New("placepages: busy")

const (
	// maxWaiting is how many requests may wait for the one that is drawing.
	maxWaiting = 6
	// keptBytes is the most memory the last pictures drawn may take.
	keptBytes = 4 << 20
)

// AppStoreURL is the app on the App Store, as the website links to it (scripts/site/ios-store-url.txt; a test holds
// them together).
const AppStoreURL = "https://apps.apple.com/gb/app/interesting-rocks/id6845099286"

// New makes Pages. Nothing is opened or loaded until it is asked for.
func New(o Options) *Pages {
	_, host, _ := strings.Cut(o.PublicURL, "://")
	return &Pages{
		src: NewSource(o.DB, o.Now), publicURL: o.PublicURL, host: host, slot: make(chan struct{}, 1),
		playURL: "https://play.google.com/store/apps/details?id=" + o.AppID, made: pictures{most: keptBytes},
	}
}

// Close closes the places database.
func (p *Pages) Close() error { return p.src.Close() }

// Find reads one place (Source.Find).
func (p *Pages) Find(ctx context.Context, id string) (Place, error) { return p.src.Find(ctx, id) }

// OldIDs are the ids a place was known by before (the database's id_aliases to it).
func (p *Pages) OldIDs(ctx context.Context, id string) ([]string, error) {
	return p.src.OldIDs(ctx, id)
}

// Path is the address of a place's page on the website.
func Path(id string) string { return "/place/" + id }

// PicturePath is the address of a place's picture.
func PicturePath(id string) string { return "/place/" + id + "/preview.png" }

// Version names what a picture shows: everything drawn on it, the photo's key included, so that a photo that comes or
// goes makes another picture.
func (p *Pages) Version(pl Place, ph *Photo) string {
	h := sha256.New()
	fmt.Fprintf(h, "%s\n%s\n%s\n%s\n%s\n%s\n%d %d\n%s %s %s %s\n", design, p.host, pl.Name, pl.Kind, pl.location(), pl.eyebrow(), pl.Lat5, pl.Lon5,
		pl.Layer.Key, pl.Layer.Icon, pl.Layer.Color, pl.Layer.Ink)
	if pl.Society() {
		h.Write([]byte("society\n"))
	}
	if ph != nil {
		fmt.Fprintf(h, "%s\n%s\n", ph.Key, ph.creditLine())
	}
	return hex.EncodeToString(h.Sum(nil))[:12]
}

// Picture draws the place's picture, or gives the one it drew before. With a photo that everyone may see it is the
// photo, a JPEG; otherwise, or when the photo's file cannot be read, the card with the map, a PNG. The error is ErrBusy
// when too many are waiting, or the context's.
func (p *Pages) Picture(ctx context.Context, pl Place, ph *Photo) (body []byte, contentType string, err error) {
	return p.drawn(ctx, "place "+pl.ID+" "+p.Version(pl, ph), pl, ph != nil, func(z *painter) error { return z.onPhoto(ctx, pl, *ph, p.host) })
}

// drawn gives the picture kept under key, or draws it when its turn comes: with onPhoto when there is a photo, as a
// JPEG, else the place's card, a PNG.
func (p *Pages) drawn(ctx context.Context, key string, pl Place, photo bool, onPhoto func(*painter) error) (body []byte, contentType string, err error) {
	if m, ok := p.made.get(key); ok {
		return m.body, m.contentType, nil
	}
	if p.waiting.Add(1) > maxWaiting {
		p.waiting.Add(-1)
		return nil, "", ErrBusy
	}
	select {
	case p.slot <- struct{}{}:
		p.waiting.Add(-1)
	case <-ctx.Done():
		p.waiting.Add(-1)
		return nil, "", ctx.Err()
	}
	defer func() { <-p.slot }()
	if m, ok := p.made.get(key); ok { // another request drew it while this one waited
		return m.body, m.contentType, nil
	}
	if p.painter == nil {
		p.painter = newPainter()
	}
	if photo {
		switch err := onPhoto(p.painter); {
		case err == nil:
			if body, err = p.painter.jpeg(); err != nil {
				return nil, "", err
			}
			p.made.put(key, made{body, "image/jpeg"})
			return body, "image/jpeg", nil
		case ctx.Err() != nil:
			return nil, "", ctx.Err()
		}
		// The file has just gone, or cannot be read: the card, which is not kept under the photo's key.
		p.painter.card(pl, p.host)
		body, err = p.painter.png()
		return body, "image/png", err
	}
	p.painter.card(pl, p.host)
	if body, err = p.painter.png(); err != nil {
		return nil, "", err
	}
	p.made.put(key, made{body, "image/png"})
	return body, "image/png", nil
}

type made struct {
	body        []byte
	contentType string
}

// pictures keeps the last pictures drawn, the least lately asked for going first once they take more than most bytes.
type pictures struct {
	most  int
	mu    sync.Mutex
	size  int
	order list.List // of keyed, the latest asked for in front
	at    map[string]*list.Element
}

type keyed struct {
	key string
	made
}

func (c *pictures) get(key string) (made, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e := c.at[key]
	if e == nil {
		return made{}, false
	}
	c.order.MoveToFront(e)
	return e.Value.(keyed).made, true
}

func (c *pictures) put(key string, m made) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.at == nil {
		c.at = map[string]*list.Element{}
	}
	if c.at[key] != nil || len(m.body) > c.most {
		return
	}
	c.at[key] = c.order.PushFront(keyed{key, m})
	c.size += len(m.body)
	for c.size > c.most {
		last := c.order.Back()
		old := last.Value.(keyed)
		c.order.Remove(last)
		delete(c.at, old.key)
		c.size -= len(old.body)
	}
}

// Render writes the page of a place, with the newest photo a visitor sent (nil for none) and its photo on Geograph (nil when
// it has none, or it was not to be had just now: then the page only links to it).
func (p *Pages) Render(pl Place, ph *Photo, geo *geograph.Photo) ([]byte, error) {
	return execute("place", p.view(pl, ph, geo))
}

// RenderMissing writes the page for an address with no place.
func (p *Pages) RenderMissing() ([]byte, error) { return execute("missing", p.shell()) }

// RenderBusy writes the page shown while the places cannot be read.
func (p *Pages) RenderBusy() ([]byte, error) { return execute("busy", p.shell()) }

func execute(name string, v any) ([]byte, error) {
	var b bytes.Buffer
	if err := tpl.ExecuteTemplate(&b, name, v); err != nil {
		return nil, fmt.Errorf("placepages: %s: %w", name, err)
	}
	return b.Bytes(), nil
}
