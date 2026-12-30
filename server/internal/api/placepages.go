package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"interestingrocks/internal/geograph"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/placepages"
)

// A place's page on the website, /place/<id>, and the picture shown with a link to it (server.md section 17). The pages
// and the drawing are package placepages; this file finds the place and its photo, and sends. With PLACE_PAGES_DB empty
// none of these routes exists (404).
func init() {
	RegisterLimiter("placepage_ip", fixed(60, 1))
	RegisterLimiter("placepic_ip", fixed(20, 0.2))
	RegisterLimiter("visitshare_user", fixed(20, 1.0/60))
	// Look-ups at Geograph for the pages, by everyone together: they are for loading photos as needed, not for a robot
	// that reads thousands of our pages. Past it a page links to the photo instead.
	RegisterLimiter("geograph_ip", fixed(15, 0.05))
	RegisterLimiter("geograph_all", fixed(60, 0.25))
	RegisterFeature("placepages", func(s *Server) []Route {
		if s.Cfg.PlacePagesDB == "" {
			return nil
		}
		p := &placePages{s: s, pages: placepages.New(placepages.Options{DB: s.Cfg.PlacePagesDB, PublicURL: s.Cfg.PublicURL, AppID: s.Cfg.AppID, Now: s.Clock.Now}),
			geo: &geograph.Client{Key: s.Cfg.GeographKey, Now: s.Clock.Now, Base: geographBase, Allow: func(ctx context.Context) bool {
				// A client's own share first, so that one robot does not use up what everyone's pages have.
				if ok, _ := s.Allow("geograph_ip", ClientKey(ctx)); !ok {
					return false
				}
				ok, _ := s.Allow("geograph_all", "all")
				return ok
			}}}
		page, picture := []Limit{{"placepage_ip", ByIP}}, []Limit{{"placepic_ip", ByIP}}
		return append([]Route{
			{Pattern: "GET /place/{id}", Who: Anyone, Page: true, Limits: page, Handler: p.page},
			{Pattern: "GET /place/{id}/{$}", Who: Anyone, Page: true, Limits: page, Handler: p.page},
			{Pattern: "GET /place/{$}", Who: Anyone, Page: true, Limits: page, Handler: func(w http.ResponseWriter, r *http.Request) { p.missing(w, r) }},
			{Pattern: "GET /place/{id}/preview.png", Who: Anyone, Page: true, Limits: picture, Handler: p.picture},
		}, p.visitRoutes(page, picture)...)
	})
}

type placePages struct {
	s     *Server
	pages *placepages.Pages
	geo   *geograph.Client
}

// geographBase is where photos are looked up: "" for Geograph itself; a test sets its own server.
var geographBase string

// SetGeographForTest sends the look-ups of servers made from now on to base, and returns what puts it back.
func SetGeographForTest(base string) (undo func()) {
	old := geographBase
	geographBase = base
	return func() { geographBase = old }
}

// photoOf is the newest photo of the place that everyone may see, by the same gate as /photos/ (photo.OfPlace), asked
// again on every request so that one taken down leaves the page and the picture at once. nil with photos off, or none.
func (p *placePages) photoOf(ctx context.Context, id string) (*placepages.Photo, error) {
	if !p.s.Cfg.PhotosEnabled {
		return nil, nil
	}
	items, err := photo.OfPlace(ctx, p.s.DB, id, 1)
	if err != nil || len(items) == 0 {
		return nil, err
	}
	it := items[0]
	file := photo.Files(filepath.Join(p.s.Cfg.PhotoDir, "files")).Path(it.Key, "d")
	return &placepages.Photo{Key: it.Key, Credit: it.Credit, Licence: it.Licence, W: it.W, H: it.H,
		Open: func() (io.ReadSeekCloser, error) { return os.Open(file) }}, nil
}

// find reads the place a request is for and its photo. When it answers false the request has been answered: moved (301),
// not there (404), or not to be read just now (503).
func (p *placePages) find(w http.ResponseWriter, r *http.Request, path func(id string) string) (placepages.Place, *placepages.Photo, bool) {
	pl, err := p.pages.Find(r.Context(), r.PathValue("id"))
	var moved *placepages.Moved
	switch {
	case err == nil:
	case errors.As(err, &moved): // to is an id from the database, never text of the request
		w.Header().Set("Cache-Control", "public, max-age=3600")
		http.Redirect(w, r, path(moved.To), http.StatusMovedPermanently)
		return pl, nil, false
	case errors.Is(err, placepages.ErrNotFound):
		p.missing(w, r)
		return pl, nil, false
	default:
		p.busy(w, r, err)
		return pl, nil, false
	}
	ph, err := p.photoOf(r.Context(), pl.ID)
	if err != nil {
		p.busy(w, r, err)
		return pl, nil, false
	}
	return pl, ph, true
}

func (p *placePages) page(w http.ResponseWriter, r *http.Request) {
	if id := r.PathValue("id"); strings.HasSuffix(r.URL.Path, "/") && placepages.IsID(id) {
		http.Redirect(w, r, placepages.Path(id), http.StatusMovedPermanently)
		return
	}
	pl, ph, ok := p.find(w, r, placepages.Path)
	if !ok {
		return
	}
	geo := p.geo.Photo(r.Context(), pl.Geograph())
	body, err := p.pages.Render(pl, ph, geo)
	if err != nil {
		p.s.WriteError(w, r, err)
		return
	}
	policy := placepages.ContentSecurityPolicy
	if geo != nil {
		policy = placepages.GeographPolicy
	}
	if r.URL.RawQuery == placepages.FramedQuery {
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		p.sendKept(w, r, http.StatusOK, "text/html; charset=utf-8", "", "no-store", placepages.FramedPolicy(policy), placepages.Framed(body))
		return
	}
	p.sendKept(w, r, http.StatusOK, "text/html; charset=utf-8", tagOf(body), "public, max-age=3600", policy, body)
}

func tagOf(body []byte) string {
	sum := sha256.Sum256(body)
	return `"` + hex.EncodeToString(sum[:8]) + `"`
}

func (p *placePages) picture(w http.ResponseWriter, r *http.Request) {
	pl, ph, ok := p.find(w, r, placepages.PicturePath)
	if !ok {
		return
	}
	// The picture's version is known before it is drawn: a client that holds it costs no drawing.
	tag := `"` + p.pages.Version(pl, ph) + `"`
	if matches(r, tag) {
		p.send(w, r, http.StatusOK, "", tag, nil)
		return
	}
	release, ok := p.s.pictures.take(ClientKey(r.Context()))
	if !ok {
		p.busy(w, r, placepages.ErrBusy)
		return
	}
	defer release()
	body, ctype, err := p.pages.Picture(r.Context(), pl, ph)
	if err != nil {
		p.busy(w, r, err)
		return
	}
	// Any page may show it, as with the photos: some apps fetch a link's picture from inside a web view.
	w.Header().Set("Cross-Origin-Resource-Policy", "cross-origin")
	p.send(w, r, http.StatusOK, ctype, tag, body)
}

func (p *placePages) missing(w http.ResponseWriter, r *http.Request) {
	body, err := p.pages.RenderMissing()
	if err != nil {
		p.s.WriteError(w, r, err)
		return
	}
	p.send(w, r, http.StatusNotFound, "text/html; charset=utf-8", "", body)
}

// busy answers 503 with a page that says to try again, and logs why.
func (p *placePages) busy(w http.ResponseWriter, r *http.Request, why error) {
	if r.Context().Err() == nil {
		p.s.log.Warn("place page not made", "req", RequestID(r.Context()), "why", why.Error())
	}
	body, err := p.pages.RenderBusy()
	if err != nil {
		p.s.WriteError(w, r, err)
		return
	}
	w.Header().Set("Retry-After", "30")
	p.send(w, r, http.StatusServiceUnavailable, "text/html; charset=utf-8", "", body)
}

func matches(r *http.Request, tag string) bool {
	for _, t := range strings.Split(r.Header.Get("If-None-Match"), ",") {
		if t = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(t), "W/")); t == tag || t == "*" {
			return true
		}
	}
	return false
}

// send writes an answer. One with a tag may be kept for an hour, as the photos are, and is 304 when the client has it.
func (p *placePages) send(w http.ResponseWriter, r *http.Request, status int, ctype, tag string, body []byte) {
	keep := "public, max-age=3600"
	if tag == "" {
		keep = "no-store"
	}
	p.sendKept(w, r, status, ctype, tag, keep, placepages.ContentSecurityPolicy, body)
}

// sendFresh is send for what must be asked for again each time: 304 while it has not changed.
func (p *placePages) sendFresh(w http.ResponseWriter, r *http.Request, ctype, tag string, body []byte) {
	p.sendKept(w, r, http.StatusOK, ctype, tag, "no-cache", placepages.ContentSecurityPolicy, body)
}

func (p *placePages) sendKept(w http.ResponseWriter, r *http.Request, status int, ctype, tag, keep, policy string, body []byte) {
	h := w.Header()
	h.Set("Content-Security-Policy", policy)
	h.Set("Cache-Control", keep)
	if tag != "" {
		h.Set("ETag", tag)
		if matches(r, tag) {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}
	h.Set("Content-Type", ctype)
	h.Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(status)
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}
