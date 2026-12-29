package api

import (
	"errors"
	"net/http"
	"regexp"
	"slices"

	"interestingrocks/internal/accounts"
	"interestingrocks/internal/datareview"
	"interestingrocks/internal/review"
	"interestingrocks/internal/web"
	"interestingrocks/internal/webtext"
)

// The owner's yes or no to the data changes the weekly source check kept back (decision I-93). The list and the
// answers go in and out through rocks-server review-data on the host; this is the page. The form is a review form like
// every other (reviewForm: session, same origin, CSRF). A single change names its key and the version the card showed;
// a group names itself, the digest of the keys and versions the card listed, and the part of the page it was in, and
// is answered only while the server would list the same set there. No key or place id is logged.
func init() {
	RegisterFeature("review_data", func(s *Server) []Route {
		return []Route{
			{Pattern: "GET /review/data", Who: Anyone, Page: true, Handler: s.reviewDataPage},
			{Pattern: "POST /review/data", Who: Anyone, Page: true, Handler: s.reviewForm(s.reviewDataAnswer)},
		}
	})
}

var digestRE = regexp.MustCompile(`^[0-9a-f]{32}$`)

func (s *Server) reviewDataPage(w http.ResponseWriter, r *http.Request) {
	sess, _, ok := s.session(r)
	if !ok {
		toSignIn(w, r)
		return
	}
	items, _, err := datareview.Load(r.Context(), s.DB.R)
	if err != nil {
		s.log.Error("review data page failed", "req", RequestID(r.Context()), "err", err.Error())
		web.Render(w, http.StatusInternalServerError, web.Page{Title: webtext.Get("page.review.data.title")})
		return
	}
	done := r.URL.Query().Get("done")
	if !slices.Contains(web.DataDone, done) {
		done = ""
	}
	web.RenderData(w, web.BuildDataPage(items, done, review.CSRF(s.Secret, sess.Cookie)))
}

func (s *Server) reviewDataAnswer(w http.ResponseWriter, r *http.Request, _ review.Session, _ accounts.Account) {
	answer := r.PostForm.Get("answer")
	back := func(code string) { http.Redirect(w, r, "/review/data?done="+code, http.StatusSeeOther) }
	if answer != "yes" && answer != "no" {
		back("error")
		return
	}
	var pairs []datareview.Pair
	if group := r.PostForm.Get("group"); group != "" {
		set, digest := r.PostForm.Get("set"), r.PostForm.Get("digest")
		if (set != "open" && set != "answered") || !digestRE.MatchString(digest) {
			back("error")
			return
		}
		items, _, err := datareview.Load(r.Context(), s.DB.R)
		if err != nil {
			s.log.Error("review data answer failed", "req", RequestID(r.Context()), "err", err.Error())
			back("error")
			return
		}
		members := datareview.GroupMembers(items, group, set == "answered")
		if len(members) == 0 || datareview.Digest(members) != digest {
			back("stale")
			return
		}
		for _, h := range members {
			pairs = append(pairs, datareview.Pair{Key: h.Key, Version: h.Version})
		}
	} else {
		pairs = []datareview.Pair{{Key: r.PostForm.Get("key"), Version: r.PostForm.Get("version")}}
	}
	// Answer checks again, in its own transaction, that every pair is still listed with that version.
	err := datareview.Answer(r.Context(), s.DB, s.Clock.Now(), answer, pairs)
	switch {
	case errors.Is(err, datareview.ErrStale):
		back("stale")
	case err != nil:
		s.log.Error("review data answer failed", "req", RequestID(r.Context()), "err", err.Error())
		back("error")
	default:
		back(answer)
	}
}
