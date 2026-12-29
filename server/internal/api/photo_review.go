package api

import (
	"errors"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"time"

	"interestingrocks/internal/accounts"
	"interestingrocks/internal/hiding"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/review"
	"interestingrocks/internal/web"
	"interestingrocks/internal/webtext"
)

// The review of photos, build step 3 of docs/app/design/photos.md (6.2 E36 to E38, 6.4, 11): the reviewer's JSON
// lists and decisions, and the pages /review/photos and /review/flags with each photo drawn from
// /review/photos/{key}/{d|t} under the review session. With PHOTOS_ENABLED empty none of these routes exists.
func init() {
	RegisterFeature("photo_review", func(s *Server) []Route {
		if !s.Cfg.PhotosEnabled {
			return nil
		}
		return []Route{
			{Pattern: "GET /v1/review/photos", Who: Reviewer, Handler: s.reviewPhotosJSON},
			{Pattern: "GET /v1/review/flags", Who: Reviewer, Handler: s.reviewFlagsJSON},
			{Pattern: "POST /v1/review/photos/decisions", Who: Reviewer, BodyCap: 1 << 10, Handler: s.reviewPhotoDecision},
			{Pattern: "GET /review/photos", Who: Anyone, Page: true, Handler: s.reviewPhotosPage(false)},
			{Pattern: "GET /review/flags", Who: Anyone, Page: true, Handler: s.reviewPhotosPage(true)},
			{Pattern: "POST /review/photos/decide", Who: Anyone, Page: true, Handler: s.reviewForm(s.reviewPhotoDecideForm)},
			{Pattern: "GET /review/photos/{key}/{size}", Who: Anyone, Page: true, Handler: s.reviewPhotoImage},
		}
	})
	RegisterFeature("rules", func(s *Server) []Route {
		if !s.Cfg.PhotosEnabled && !s.Cfg.PlacesEnabled && !s.Cfg.CommentsEnabled {
			return nil
		}
		return []Route{{Pattern: "GET /rules", Who: Anyone, Page: true, Handler: s.rulesPage}}
	})
}

// rulesPage is /rules (photos.md 9.3, new-places.md 6, comments.md 6): the rules for photos while photos are on, the
// part for places while places are on and the part for comments while comments are on, for anybody, with the
// owner's contact. It exists only while one of them is on: with all off nobody can send any, the app links to it
// from nowhere, and the server answers exactly as before.
func (s *Server) rulesPage(w http.ResponseWriter, r *http.Request) {
	p := web.Page{Title: webtext.Get("page.rules.title")}
	if s.Cfg.PhotosEnabled {
		for _, k := range []string{"own", "place", "people", "private", "content", "name", "enforce"} {
			p.Paragraphs = append(p.Paragraphs, webtext.Get("page.rules."+k))
		}
		p.Paragraphs = append(p.Paragraphs, webtext.Format("page.rules.report", "contact", s.Cfg.OwnerContactEmail))
	}
	if s.Cfg.PlacesEnabled {
		for _, k := range []string{"head", "seen", "private", "copy", "enforce", "report"} {
			p.Paragraphs = append(p.Paragraphs, webtext.Get("page.rules.places_"+k))
		}
	}
	if s.Cfg.CommentsEnabled {
		for _, k := range []string{"head", "own", "people", "safe", "content", "enforce"} {
			p.Paragraphs = append(p.Paragraphs, webtext.Get("page.rules.comments_"+k))
		}
		p.Paragraphs = append(p.Paragraphs, webtext.Format("page.rules.comments_report", "contact", s.Cfg.OwnerContactEmail))
	}
	web.Render(w, http.StatusOK, p)
}

// Sizes of the review lists.
const (
	photoPageSize  = 20  // photos on one page of /review/photos (each drawn at up to 2048 px)
	flaggedListMax = 100 // photos with open reports listed at once (E36, /review/flags)
)

// photoFiles is the folder of the photo copies.
func (s *Server) photoFiles() photo.Files { return photo.Files(filepath.Join(s.Cfg.PhotoDir, "files")) }

// deletePhotoFiles deletes the files of keys after the change that freed them was stored. A failure is logged and
// left to the daily prune, which deletes any file no row keeps.
func (s *Server) deletePhotoFiles(reqID string, keys ...string) {
	files := s.photoFiles()
	for _, k := range keys {
		if err := files.Delete(k); err != nil {
			s.log.Error("photo files not deleted", "req", reqID, "err", err.Error())
		}
	}
}

// reviewItem is a photo as the reviewer sees it in E36: the author's review handle, the place and its pin, the
// position with its distance and bearing from the pin, and the address of the copy under the review session.
// The place is as our own data has it, with what the phone sent where it differs (decision I-80).
func (s *Server) reviewItem(it photo.Item, places *placecheck.Checker) map[string]any {
	pl := places.Check(placecheck.Sent{ID: it.PlaceID, Layer: it.Layer, Name: it.PlaceName, Pos: it.PlacePos, HasPos: true})
	m := map[string]any{
		"key": it.Key, "author": s.handle(it.UserID), "credit": it.Credit,
		"place":  placeJSON(it.PlaceID, pl),
		"report": it.Report, "takenDay": it.TakenDay, "source": it.Source, "createdDay": day(it.CreatedAt), "pos": nil,
		"w": it.W, "h": it.H, "hidden": it.Hidden, "image": "/review/photos/" + it.Key + "/d",
	}
	if p := it.Pos; p != nil {
		to := [2]float64{p.Lat, p.Lon}
		pos := map[string]any{"lat": p.Lat, "lon": p.Lon, "from": p.From,
			"distanceM": int64(math.Round(reports.DistanceM(pl.Pos, to))), "bearing": review.Bearing(pl.Pos, to)}
		if p.AccuracyM != nil {
			pos["accuracyM"] = *p.AccuracyM
		}
		m["pos"] = pos
	}
	return m
}

// reviewPhotosJSON is E36's queue: pending photos of authors neither muted nor sandbox, oldest first.
func (s *Server) reviewPhotosJSON(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, err := intParam(q.Get("limit"), 50, 1, 100, "limit")
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	var after int64
	if c := q.Get("cursor"); c != "" {
		n, e := strconv.ParseInt(c, 10, 64)
		if e != nil || n < 1 {
			s.WriteError(w, r, BadRequest("cursor", "cursor is not one this server gave."))
			return
		}
		after = n
	}
	items, next, pending, err := photo.Queue(r.Context(), s.DB, after, limit)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	used, err := photo.Used(r.Context(), s.DB.R)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	out := make([]any, len(items))
	places := s.placeChecker(r.Context())
	for i, it := range items {
		m := s.reviewItem(it.Item, places)
		m["shown"] = it.OwnState() == "shown" // everyone can see it already (decision I-92)
		m["visit"] = nil
		if it.Outcome != "" {
			m["visit"] = it.Outcome
		}
		out[i] = m
	}
	var nextV any
	if next != 0 {
		nextV = strconv.FormatInt(next, 10)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"photos": out, "next": nextV, "pending": pending,
		"space": map[string]any{"usedMB": used >> 20, "budgetMB": s.Cfg.PhotoBudgetMB}})
}

// reviewFlagsJSON is E36's reports: accepted photos with open reports, grouped by photo, the longest waiting first.
func (s *Server) reviewFlagsJSON(w http.ResponseWriter, r *http.Request) {
	list, err := photo.Flags(r.Context(), s.DB, flaggedListMax)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	out := make([]any, len(list))
	places := s.placeChecker(r.Context())
	for i, f := range list {
		m := s.reviewItem(f.Item, places)
		notes := f.Notes
		if notes == nil {
			notes = []string{}
		}
		m["devices"], m["reasons"], m["notes"], m["firstDay"], m["latestDay"], m["seen"] = f.Devices, f.Reasons, notes, day(f.First), day(f.Latest), f.Seen
		out[i] = m
	}
	WriteJSON(w, http.StatusOK, map[string]any{"flags": out})
}

type photoDecisionBody struct {
	Key      *string `json:"key"`
	Decision *string `json:"decision"`
	Reason   *string `json:"reason"`
	Seen     int64   `json:"seen"` // with keep: "seen" of the reported list, so that a report that came since stays open
}

// seenOf is the newest report a page listed, from its form.
func seenOf(r *http.Request) int64 {
	n, _ := strconv.ParseInt(r.PostForm.Get("seen"), 10, 64)
	return max(n, 0)
}

// decidePhoto applies a decision and deletes the files it freed; code is "" or an item error of photo. Straight
// after the decision the photo is settled by package hiding (its open reports closed if it left the accepted state,
// its hidden mark worked out by the rule of three accounts), and the photo as it then stands is returned.
func (s *Server) decidePhoto(r *http.Request, reviewerID int64, key, decision, reason string, seen int64) (photo.Item, string, error) {
	now := s.Clock.Now()
	it, hadFiles, err := photo.Decide(r.Context(), s.DB, now, reviewerID, key, decision, reason, seen)
	var de *photo.DecisionError
	if errors.As(err, &de) {
		return photo.Item{}, de.Code, nil
	}
	if err != nil {
		return photo.Item{}, "", err
	}
	if hadFiles {
		s.deletePhotoFiles(RequestID(r.Context()), it.Key)
	}
	if err := hiding.Photos.Settle(r.Context(), s.DB, now, it.Seq); err != nil {
		return photo.Item{}, "", err
	}
	if it, err = photo.ByKey(r.Context(), s.DB.R, key); err != nil {
		return photo.Item{}, "", err
	}
	return it, "", nil
}

// reviewPhotoDecision is E37: one decision on one photo. 200 with the new state, or with the item error.
func (s *Server) reviewPhotoDecision(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	var b photoDecisionBody
	if err := ReadJSON(r, &b); err != nil {
		s.WriteError(w, r, err)
		return
	}
	switch {
	case b.Key == nil || *b.Key == "":
		s.WriteError(w, r, BadRequest("key", "key is required."))
		return
	case b.Decision == nil:
		s.WriteError(w, r, BadRequest("decision", "decision is required."))
		return
	}
	reason := ""
	if b.Reason != nil {
		reason = *b.Reason
	}
	it, code, err := s.decidePhoto(r, acc.UserID, *b.Key, *b.Decision, reason, b.Seen)
	switch {
	case err != nil:
		s.WriteError(w, r, err)
	case code != "":
		WriteJSON(w, http.StatusOK, map[string]any{"key": *b.Key, "error": code})
	default:
		WriteJSON(w, http.StatusOK, map[string]any{"key": it.Key, "state": it.State, "reason": it.Reason, "hidden": it.Hidden})
	}
}

// reviewPhotosPage is /review/photos (the queue as HTML, 20 a page, the checklist above each photo) or, with
// flags, /review/flags (the reported photos with Keep and Take down).
func (s *Server) reviewPhotosPage(flags bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess, acc, ok := s.session(r)
		if !ok {
			toSignIn(w, r)
			return
		}
		ctx := r.Context()
		in := web.PhotoPageInput{Flags: flags, CSRF: review.CSRF(s.Secret, sess.Cookie), Done: r.URL.Query().Get("done"),
			Handle: s.handle, BudgetMB: s.Cfg.PhotoBudgetMB, Places: s.placeChecker(ctx)}
		var err error
		if flags {
			in.Flagged, err = photo.Flags(ctx, s.DB, flaggedListMax)
		} else {
			var after int64
			if n, e := strconv.ParseInt(r.URL.Query().Get("cursor"), 10, 64); e == nil && n > 0 {
				after = n // a cursor this server did not give: the first page
			}
			in.Queue, in.Next, in.Pending, err = photo.Queue(ctx, s.DB, after, photoPageSize)
			if err == nil {
				in.Open, err = openPhotos(ctx, s, in.Queue)
			}
		}
		if err == nil {
			in.Recent, err = photo.RecentDecisions(ctx, s.DB, s.Clock.Now(), acc.UserID)
		}
		if err == nil {
			in.UsedBytes, err = photo.Used(ctx, s.DB.R)
		}
		if err != nil {
			s.log.Error("photo review page failed", "req", RequestID(ctx), "err", err.Error())
			web.Render(w, http.StatusInternalServerError, web.Page{Title: webtext.Get("page.review.photo.title")})
			return
		}
		page := web.BuildPhotoPage(in)
		page.PlacesTab = web.PlacesTab(s.Cfg.PlacesEnabled)
		page.CommentsTab = web.CommentsTab(s.Cfg.CommentsEnabled)
		web.RenderPhotoPage(w, page)
	}
}

// backTo is the page a photo form returns to, from the server's own names only (design 13: no redirect to a value
// taken from the request).
func backTo(r *http.Request) string {
	switch r.PostForm.Get("back") {
	case "photos":
		return "/review/photos"
	case "flags":
		return "/review/flags"
	case "places":
		return "/review/places"
	case "comments":
		return "/review/comments"
	}
	return "/review"
}

// reviewPhotoDecideForm is the form of the photo pages: E37 by a form post, then back to the page with the result.
func (s *Server) reviewPhotoDecideForm(w http.ResponseWriter, r *http.Request, _ review.Session, acc accounts.Account) {
	decision := r.PostForm.Get("decision")
	_, code, err := s.decidePhoto(r, acc.UserID, r.PostForm.Get("key"), decision, r.PostForm.Get("reason"), seenOf(r))
	back, prefix := backTo(r), ""
	if r.PostForm.Get("back") == "queue" {
		prefix = web.PhotoDone // the queue page shows results of reports and of photos, in their own words
	} else if back == "/review" {
		back = "/review/photos"
	}
	done := "saved"
	switch {
	case err != nil:
		s.log.Error("photo decision failed", "req", RequestID(r.Context()), "err", err.Error())
		http.Redirect(w, r, back, http.StatusSeeOther)
		return
	case code != "":
		done = code
	case decision == "undo":
		done = "undone"
	}
	if !slices.Contains(web.DonePhotoCodes, done) {
		http.Redirect(w, r, back, http.StatusSeeOther)
		return
	}
	http.Redirect(w, r, back+"?done="+prefix+done, http.StatusSeeOther)
}

// reviewPhotoImage is /review/photos/{key}/{d|t}: a copy of a pending or accepted photo for a live review session;
// anything else, a session included, is the same 404. Never kept by a cache.
func (s *Server) reviewPhotoImage(w http.ResponseWriter, r *http.Request) {
	key, size := r.PathValue("key"), r.PathValue("size")
	if _, _, ok := s.session(r); !ok || !keyRE.MatchString(key) || (size != "d" && size != "t") {
		s.WriteError(w, r, NotFound())
		return
	}
	it, err := photo.ByKey(r.Context(), s.DB.R, key)
	if err != nil || !photo.HasFiles(it.State) {
		if err != nil && !errors.Is(err, photo.ErrNotFound) {
			s.log.Error("photo look-up failed", "req", RequestID(r.Context()), "err", err.Error())
		}
		s.WriteError(w, r, NotFound())
		return
	}
	f, err := os.Open(s.photoFiles().Path(key, size))
	if err != nil {
		s.log.Error("photo file missing", "req", RequestID(r.Context()), "size", size)
		s.WriteError(w, r, NotFound())
		return
	}
	defer f.Close()
	h := w.Header()
	h.Set("Content-Type", "image/jpeg")
	h.Set("Cache-Control", "private, no-store")
	http.ServeContent(w, r, "", time.Time{}, f)
}
