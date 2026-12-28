package api

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"time"

	"interestingrocks/internal/photo"
	"interestingrocks/internal/placepages"
	"interestingrocks/internal/visits"
)

// A visit someone chose to share, /visit/<key>, with their photo and the picture shown with a link to it (server.md section
// 18, decision I-72). The page is package placepages, the share package visits; the routes are with those of the places'
// pages (placepages.go) and exist under the same condition. Everything is looked up on every request, and nothing may be
// kept without asking again, so a visit or a photo taken away is gone with the next one.
func (p *placePages) visitRoutes(page, picture []Limit) []Route {
	return []Route{
		{Pattern: "GET /visit/{key}", Who: Anyone, Page: true, Limits: page, Handler: p.visitPage},
		{Pattern: "GET /visit/{key}/preview.jpg", Who: Anyone, Page: true, Limits: picture, Handler: p.visitPicture},
		{Pattern: "GET /visit/{key}/photo.jpg", Who: Anyone, Page: true, Limits: page, Handler: p.visitPhoto},
	}
}

// visitOf reads the shared visit a request is for. When it answers false the request has been answered.
func (p *placePages) visitOf(w http.ResponseWriter, r *http.Request) (pl placepages.Place, v placepages.Visit, file string, ok bool) {
	ctx := r.Context()
	w.Header().Set("X-Robots-Tag", "noindex")
	share, err := visits.ByKey(ctx, p.s.DB, r.PathValue("key"))
	if errors.Is(err, visits.ErrNotFound) {
		p.noVisit(w, r)
		return
	}
	if err == nil {
		pl, err = p.placeOf(ctx, share.PlaceID)
	}
	if errors.Is(err, placepages.ErrNotFound) {
		p.noVisit(w, r)
		return
	}
	v = placepages.Visit{Key: share.Key, Day: share.Day, Who: share.Credit, Words: share.Words, Condition: share.Condition, Needs: share.Needs}
	if err == nil && share.PhotoID != "" && p.s.Cfg.PhotosEnabled {
		var it photo.Item
		switch it, err = photo.Shared(ctx, p.s.DB, share.UserID, share.PhotoID); {
		case err == nil:
			file = p.s.photoFiles().Path(it.Key, "d")
			v.Photo = &placepages.Photo{Key: it.Key, Credit: it.Credit, Licence: it.Licence, W: it.W, H: it.H,
				Open: func() (io.ReadSeekCloser, error) { return os.Open(file) }}
		case errors.Is(err, photo.ErrNotFound):
			err = nil
		}
	}
	if err != nil {
		p.busy(w, r, err)
		return
	}
	return pl, v, file, true
}

// placeOf finds a visit's place, under its new id when the data has given it one since.
func (p *placePages) placeOf(ctx context.Context, id string) (placepages.Place, error) {
	pl, err := p.pages.Find(ctx, id)
	var moved *placepages.Moved
	if errors.As(err, &moved) {
		return p.pages.Find(ctx, moved.To)
	}
	return pl, err
}

func (p *placePages) visitPage(w http.ResponseWriter, r *http.Request) {
	pl, v, _, ok := p.visitOf(w, r)
	if !ok {
		return
	}
	body, err := p.pages.RenderVisit(pl, v)
	if err != nil {
		p.s.WriteError(w, r, err)
		return
	}
	p.sendFresh(w, r, "text/html; charset=utf-8", tagOf(body), body)
}

func (p *placePages) visitPicture(w http.ResponseWriter, r *http.Request) {
	pl, v, _, ok := p.visitOf(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cross-Origin-Resource-Policy", "cross-origin") // as a place's picture
	tag := `"` + p.pages.VisitVersion(pl, v) + `"`
	if matches(r, tag) {
		p.sendFresh(w, r, "", tag, nil)
		return
	}
	body, ctype, err := p.pages.VisitPicture(r.Context(), pl, v)
	if err != nil {
		p.busy(w, r, err)
		return
	}
	p.sendFresh(w, r, ctype, tag, body)
}

func (p *placePages) visitPhoto(w http.ResponseWriter, r *http.Request) {
	_, v, file, ok := p.visitOf(w, r)
	if !ok {
		return
	}
	if v.Photo == nil {
		p.noVisit(w, r)
		return
	}
	f, err := os.Open(file)
	if err != nil {
		p.busy(w, r, err)
		return
	}
	defer f.Close()
	h := w.Header()
	h.Set("Content-Type", "image/jpeg")
	h.Set("Cache-Control", "no-cache")
	h.Set("ETag", `"`+v.Photo.Key+`"`)
	h.Set("Cross-Origin-Resource-Policy", "cross-origin")
	http.ServeContent(w, r, "", time.Time{}, f)
}

func (p *placePages) noVisit(w http.ResponseWriter, r *http.Request) {
	body, err := p.pages.RenderNoVisit()
	if err != nil {
		p.s.WriteError(w, r, err)
		return
	}
	p.send(w, r, http.StatusNotFound, "text/html; charset=utf-8", "", body)
}
