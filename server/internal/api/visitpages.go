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
	"interestingrocks/internal/reports"
	"interestingrocks/internal/visits"
)

// A visit someone chose to share, /visit/<key>, with their photo and the picture shown with a link to it (server.md section
// 18, decision I-72). The page is package placepages, the share package visits; the routes are with those of the places'
// pages (placepages.go) and exist under the same condition. Everything is looked up on every request, and nothing may be
// kept without asking again, so a visit or a photo taken away is gone with the next one.
func (p *placePages) visitRoutes(page, picture []Limit) []Route {
	return []Route{
		{Pattern: "POST /v1/visits/share", Stores: true, Who: Account, BodyCap: 4 << 10, Limits: []Limit{{"visitshare_user", ByAccount}}, Handler: p.share},
		{Pattern: "GET /visit/{key}", Who: Anyone, Page: true, Limits: page, Handler: p.visitPage},
		{Pattern: "GET /visit/{key}/preview.jpg", Who: Anyone, Page: true, Limits: picture, Handler: p.visitPicture},
		{Pattern: "GET /visit/{key}/photo.jpg", Who: Anyone, Page: true, Limits: page, Handler: p.visitPhoto},
	}
}

// share is E54: the person shares a visit of theirs and gets its address, the same one each time. It names their report,
// photo and comment by the ids their phone gave them, which may still be on their way here; the page shows each once it has
// come, and the words are the comment's, so nothing is on the page that is not also looked at in the review.
func (p *placePages) share(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	var b struct {
		PlaceID string  `json:"placeId"`
		Day     string  `json:"day"`
		Report  *string `json:"report"`
		Photo   *string `json:"photo"`
		Comment *string `json:"comment"`
	}
	if err := ReadJSON(r, &b); err != nil {
		p.s.WriteError(w, r, err)
		return
	}
	now := p.s.Clock.Now()
	if d, err := time.Parse("2006-01-02", b.Day); err != nil || d.After(now.Add(36*time.Hour)) || d.Year() < 1900 {
		p.s.WriteError(w, r, BadRequest("day", "day is not the day of a visit."))
		return
	}
	s := visits.Share{UserID: acc.UserID, Day: b.Day}
	for _, f := range []struct {
		name string
		in   *string
		out  *string
	}{{"report", b.Report, &s.Report}, {"photo", b.Photo, &s.PhotoID}, {"comment", b.Comment, &s.Comment}} {
		if f.in == nil {
			continue
		}
		if !reports.IsID(*f.in) {
			p.s.WriteError(w, r, BadRequest(f.name, f.name+" is not an id the app makes."))
			return
		}
		*f.out = *f.in
	}
	pl, err := p.placeOf(r.Context(), b.PlaceID)
	if errors.Is(err, placepages.ErrNotFound) {
		p.s.WriteError(w, r, NotFound()) // the app shares the place's own page instead
		return
	}
	var key string
	if err == nil {
		s.PlaceID = pl.ID
		key, err = visits.Make(r.Context(), p.s.DB, now, s)
	}
	if errors.Is(err, visits.ErrTooMany) {
		p.s.WriteError(w, r, &Error{Status: http.StatusTooManyRequests, Code: CodeRateLimited, Message: "This account shares as many visits as it can.", RetryAfterS: 86400})
		return
	}
	if err != nil {
		p.s.WriteError(w, r, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{"key": key, "url": p.s.Cfg.PublicURL + placepages.VisitPath(key)})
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
	gone := errors.Is(err, placepages.ErrNotFound)
	if err == nil {
		// Taken off the visited list under any id the place has had, and on it under none (decision I-79): a phone with older
		// data unmarks under the old id, and move-places moves the share but not the marks.
		var old []string
		if old, err = p.pages.OldIDs(ctx, pl.ID); err == nil {
			var withdrawn bool
			withdrawn, err = visits.Withdrawn(ctx, p.s.DB, share.UserID, append([]string{pl.ID, share.PlaceID}, old...))
			gone = err == nil && withdrawn
		}
	}
	if gone {
		p.noVisit(w, r)
		return
	}
	v = placepages.Visit{Key: share.Key, Day: share.Day, Who: share.Credit, Words: share.Words, Condition: share.Condition, Needs: share.Needs}
	if err == nil && share.PhotoID != "" && p.s.Cfg.PhotosEnabled {
		var it photo.Item
		switch it, err = photo.Shared(ctx, p.s.DB, share.UserID, share.PhotoID, share.PlaceID, share.Day); {
		case err == nil:
			file = p.s.photoFiles().Path(it.Key, "d")
			v.Photo = &placepages.Photo{Key: it.Key, Credit: it.Credit, Licence: it.Licence, W: it.W, H: it.H,
				Open: func() (io.ReadSeekCloser, error) { return os.Open(file) }}
			if v.Who == "" {
				v.Who = it.Credit
			}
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
	release, ok := p.s.pictures.take(ClientKey(r.Context()))
	if !ok {
		p.busy(w, r, placepages.ErrBusy)
		return
	}
	defer release()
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
