package api

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"interestingrocks/internal/accounts"
	"interestingrocks/internal/auth"
	"interestingrocks/internal/comments"
	"interestingrocks/internal/hiding"
	"interestingrocks/internal/mail"
	"interestingrocks/internal/notice"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/places"
	"interestingrocks/internal/review"
	"interestingrocks/internal/web"
	"interestingrocks/internal/webtext"
)

// The review pages (api.md section 16, design server.md 8.1 and 13): sign-in by an emailed link of kind web, a
// browser session cookie on /review, a CSRF field and an origin check on every review POST.
func init() {
	RegisterLimiter("review_signin_pair", fixed(3, 3.0/3600))
	RegisterLimiter("review_signin_ip", fixed(5, 5.0/3600))
	RegisterFeature("review_pages", func(s *Server) []Route {
		return []Route{
			{Pattern: "GET /review/signin", Who: Anyone, Page: true, Handler: s.reviewSignInForm},
			{Pattern: "POST /review/signin", Who: Anyone, Page: true, Limits: []Limit{{"review_signin_ip", ByIP}}, Handler: s.reviewSignInPost},
			{Pattern: "GET /review/session", Who: Anyone, Page: true, Limits: []Limit{{"approve_ip", ByIP}}, Handler: s.reviewSession},
			{Pattern: "GET /review", Who: Anyone, Page: true, Handler: s.reviewPage},
			{Pattern: "POST /review/decide", Who: Anyone, Page: true, Handler: s.reviewForm(s.reviewDecide)},
			{Pattern: "POST /review/visit", Who: Anyone, Page: true, Handler: s.reviewForm(s.reviewVisit)},
			{Pattern: "POST /review/mute", Who: Anyone, Page: true, Handler: s.reviewForm(s.reviewMuteForm(true))},
			{Pattern: "POST /review/unmute", Who: Anyone, Page: true, Handler: s.reviewForm(s.reviewMuteForm(false))},
			{Pattern: "POST /review/signout", Who: Anyone, Page: true, Handler: s.reviewForm(s.reviewSignOut)},
		}
	})
}

// ReviewCookie is the name of the review session cookie.
const ReviewCookie = "ir_review"

func (s *Server) mayReview(email string) bool {
	return s.IsReviewer(accounts.Account{Email: email})
}

func (s *Server) reviewSignInForm(w http.ResponseWriter, r *http.Request) {
	web.ReviewSignInForm(w, false)
}

// reviewSignInPost answers the same for every address; the mail goes only to an allow-listed one, after the answer.
func (s *Server) reviewSignInPost(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		web.ReviewSignInForm(w, true)
		return
	}
	// One network may ask for one address three times an hour (I-81). Like every refusal here it is not told.
	if typed, valid := auth.NormaliseEmail(r.PostForm.Get("email")); valid {
		if ok, _ := s.Allow("review_signin_pair", auth.Network(ClientKey(r.Context()))+" "+typed); !ok {
			web.ReviewSignInForm(w, true)
			return
		}
	}
	email, link, ok, err := "", "", false, s.Auth.CheckMail(r.Context(), mail.KindReview)
	if err == nil {
		email, link, ok, err = review.StartWebSignIn(r.Context(), s.DB, s.Clock.Now(), r.PostForm.Get("email"), s.mayReview)
	}
	if err != nil {
		var rl *auth.RateLimitError
		if errors.As(err, &rl) {
			// The form answers the same page, so this line is the owner's only sign of it (SA-01b). No address.
			s.log.Warn("review sign-in mail held back by the mail ceiling", "req", RequestID(r.Context()))
		} else {
			s.log.Error("review sign-in failed", "req", RequestID(r.Context()), "err", err.Error())
		}
	}
	web.ReviewSignInForm(w, true)
	if ok && err == nil {
		s.MailQueue().Enqueue(mail.Review(email, s.Cfg.PublicURL+"/review/session?t="+link)) // a full queue logs its own line
	}
}

// reviewSession is the emailed link: opening it signs the browser in and goes on to the reviews, with nothing to press
// (Edward, 28 December 2026: "if I click sign in reviewing link no need for a page to start reviewing"; decision I-73).
func (s *Server) reviewSession(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodHead {
		w.Header().Set("Cache-Control", "no-store")
		return // a mail program that looks whether the address answers
	}
	// Where to go on to: only an exact path of a fixed list, never the request's value as it is (decision I-93).
	to := review.Landing(r.URL.Query().Get("to"))
	if _, _, ok := s.session(r); ok {
		web.ReviewSignedIn(w, to) // already signed in: straight on, and the link is left as it was
		return
	}
	cookie, err := review.ApproveWebLink(r.Context(), s.DB, s.Secret, s.Clock.Now(), r.URL.Query().Get("t"), s.mayReview)
	switch {
	case errors.Is(err, auth.ErrLinkInvalid):
		web.ReviewSessionFailed(w, http.StatusBadRequest)
		return
	case err != nil:
		s.log.Error("review session failed", "req", RequestID(r.Context()), "err", err.Error())
		web.ReviewSessionFailed(w, http.StatusInternalServerError)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: ReviewCookie, Value: cookie, Path: "/review", HttpOnly: true, SameSite: http.SameSiteStrictMode,
		Secure: strings.HasPrefix(s.Cfg.PublicURL, "https://"), MaxAge: int(review.SessionLife.Seconds()),
	})
	web.ReviewSignedIn(w, to)
}

// session returns the live session of a reviewer still on the allow-list, or false.
func (s *Server) session(r *http.Request) (review.Session, accounts.Account, bool) {
	c, err := r.Cookie(ReviewCookie)
	if err != nil {
		return review.Session{}, accounts.Account{}, false
	}
	sess, err := review.FindSession(r.Context(), s.DB, s.Clock.Now(), c.Value)
	if err != nil {
		return review.Session{}, accounts.Account{}, false
	}
	acc, err := s.Accounts.AccountByID(r.Context(), sess.UserID)
	if err != nil || !s.IsReviewer(acc) {
		return review.Session{}, accounts.Account{}, false
	}
	return sess, acc, true
}

func toSignIn(w http.ResponseWriter, r *http.Request) {
	http.Redirect(w, r, "/review/signin", http.StatusSeeOther)
}

// reviewPage is the queue as HTML, 50 parts a page, filtered by kind.
func (s *Server) reviewPage(w http.ResponseWriter, r *http.Request) {
	sess, acc, ok := s.session(r)
	if !ok {
		toSignIn(w, r)
		return
	}
	q := r.URL.Query()
	kind := q.Get("kind")
	if !review.ValidKind(kind) {
		kind = ""
	}
	after, err := review.ParseCursor(q.Get("cursor"))
	if err != nil {
		after = nil // a cursor this server did not give: the first page
	}
	trust := s.reviewTrust()
	queue, err := review.LoadQueue(r.Context(), s.DB, s.Secret, trust, kind, after, 50)
	var recent []review.Recent
	if err == nil {
		recent, err = review.RecentDecisions(r.Context(), s.DB, s.Clock.Now(), acc.UserID)
	}
	// Each place as our own data has it (decision I-80), and its found-it positions (decision I-31), read once for
	// each place id and measured from our pin, or without the database from the middle of the pins the phones showed.
	review.CheckPlaces(queue.Items, s.placeChecker(r.Context()))
	fixes := map[string]review.PlaceFixes{}
	for _, it := range queue.Items {
		key := web.FixKey(it.PlaceID)
		if _, done := fixes[key]; done || err != nil {
			continue
		}
		var pin *[2]float64
		if c := it.PlaceCheck; c != nil && c.Known {
			pin = &c.Pos
		}
		fixes[key], err = review.LoadPlaceFixes(r.Context(), s.DB, trust, it.PlaceID, pin)
	}
	if err != nil {
		s.log.Error("review page failed", "req", RequestID(r.Context()), "err", err.Error())
		web.Render(w, http.StatusInternalServerError, web.Page{Title: webtext.Get("page.review.title")})
		return
	}
	page := web.BuildReviewPage(queue, kind, review.CSRF(s.Secret, sess.Cookie), q.Get("done"), recent, fixes)
	page.Photos, page.SpaceLow = s.Cfg.PhotosEnabled, s.photoSpaceLow(r.Context())
	if s.Cfg.PlacesEnabled {
		// new places past the rule of places.UnreviewedMax wait for the owner (decision I-92): said here too
		if _, per, err := places.Held(r.Context(), s.DB.R); err != nil {
			s.log.Error("places held failed", "req", RequestID(r.Context()), "err", err.Error())
		} else if n := sumOf(per); n > 0 {
			page.PlacesHeld = webtext.Format("page.review.places_held", "n", strconv.Itoa(n), "max", strconv.Itoa(places.UnreviewedMax))
		}
	}
	if err := s.reviewExtras(r.Context(), &page, acc, kind == "" && after == nil); err != nil {
		s.log.Error("review page: the photos or the comments are missing", "req", RequestID(r.Context()), "err", err.Error())
	}
	page.ShowWaiting(s.waiting(r.Context()))
	page.ShowSenders(s.senderOf(r.Context(), acc.UserID))
	web.RenderReview(w, page)
}

// reviewExtras puts on the queue page the photos and the comments that wait, each on its visit's card (first: its first
// page, with every kind shown; decision I-90). Each is read a page at a time, as on its own page, so the work stays bounded.
func (s *Server) reviewExtras(ctx context.Context, page *web.ReviewPage, acc accounts.Account, first bool) error {
	var err error
	if s.Cfg.PhotosEnabled && first {
		in := web.PhotoPageInput{CSRF: page.CSRF, Handle: s.handle, BudgetMB: s.Cfg.PhotoBudgetMB, Places: s.placeChecker(ctx)}
		if in.Queue, in.Next, in.Pending, err = photo.Queue(ctx, s.DB, 0, photoPageSize); err != nil {
			return err
		}
		if in.Open, err = openPhotos(ctx, s, in.Queue); err != nil {
			return err
		}
		if in.Recent, err = photo.RecentDecisions(ctx, s.DB, s.Clock.Now(), acc.UserID); err != nil {
			return err
		}
		page.AddPhotos(in)
	}
	if s.Cfg.CommentsEnabled && first {
		in := web.CommentPageInput{CSRF: page.CSRF, Handle: s.handle, Places: s.placeChecker(ctx)}
		if in.Queue, _, in.Pending, err = comments.Queue(ctx, s.DB, 0, commentPageSize); err != nil {
			return err
		}
		if in.Open, err = openComments(ctx, s, in.Queue); err != nil {
			return err
		}
		if in.Recent, err = comments.RecentDecisions(ctx, s.DB, s.Clock.Now(), acc.UserID); err != nil {
			return err
		}
		page.AddComments(in)
	}
	return nil
}

// waiting is what waits on each review page, for the bar of tabs on all of them. When the numbers cannot be read the tabs
// are there without them.
func (s *Server) waiting(ctx context.Context) web.Waiting {
	w := web.Waiting{PhotosOn: s.Cfg.PhotosEnabled, PlacesOn: s.Cfg.PlacesEnabled, CommentsOn: s.Cfg.CommentsEnabled}
	n, err := notice.Count(ctx, s.DB.R, notice.State{}, notice.Kinds{Photos: w.PhotosOn, Places: w.PlacesOn, Comments: w.CommentsOn})
	if err != nil {
		s.log.Error("review pages: the counts are missing", "req", RequestID(ctx), "err", err.Error())
		return w
	}
	w.Reports, w.Suggestions, w.Photos, w.Flags, w.Places, w.Comments = n.Items, n.Suggestions, n.Photos, n.Flags, n.Places, n.Comments+n.CommentFlags
	return w
}

// photoSpaceLow is the warning that photo space is nearly full, "" when it is not or photos are off.
func (s *Server) photoSpaceLow(ctx context.Context) string {
	if !s.Cfg.PhotosEnabled {
		return ""
	}
	used, err := photo.Used(ctx, s.DB.R)
	if err != nil {
		s.log.Error("photo space failed", "req", RequestID(ctx), "err", err.Error())
	}
	_, low := web.SpaceLines(used, s.Cfg.PhotoBudgetMB)
	return low
}

// senderOf is what a card says of the account a thing came from, each account asked for once.
func (s *Server) senderOf(ctx context.Context, reviewer int64) func(userID int64) web.Sender {
	seen := map[int64]web.Sender{reviewer: {You: true}}
	return func(userID int64) web.Sender {
		who, ok := seen[userID]
		if !ok {
			h, err := places.HistoryOf(ctx, s.DB.R, s.Clock.Now(), userID)
			if err != nil {
				s.log.Error("review pages: who sent it is missing", "req", RequestID(ctx), "err", err.Error())
			}
			who = web.Sender{JoinedAt: h.JoinedAt, Reports: h.Reports}
			seen[userID] = who
		}
		return who
	}
}

// sameOrigin is true when the request's Origin (or, without one, its Referer) is absent or PUBLIC_URL's origin.
func (s *Server) sameOrigin(r *http.Request) bool {
	pub, err := url.Parse(s.Cfg.PublicURL)
	if err != nil {
		return false
	}
	want := pub.Scheme + "://" + pub.Host
	if o := r.Header.Get("Origin"); o != "" {
		return o == want
	}
	if ref := r.Header.Get("Referer"); ref != "" {
		u, err := url.Parse(ref)
		return err == nil && u.Scheme+"://"+u.Host == want
	}
	return true
}

type reviewAction func(w http.ResponseWriter, r *http.Request, sess review.Session, acc accounts.Account)

// reviewForm wraps a review POST: a live session, the same origin, a valid CSRF field; the session's idle clock
// restarts; the action runs and the browser goes back to /review.
func (s *Server) reviewForm(act reviewAction) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess, acc, ok := s.session(r)
		if !ok {
			toSignIn(w, r)
			return
		}
		if err := r.ParseForm(); err != nil || !s.sameOrigin(r) || !review.CheckCSRF(s.Secret, sess.Cookie, r.PostForm.Get("csrf")) {
			web.ReviewExpired(w)
			return
		}
		if err := review.Touch(r.Context(), s.DB, s.Clock.Now(), sess.Cookie); err != nil {
			s.WriteError(w, r, err)
			return
		}
		act(w, r, sess, acc)
	}
}

func (s *Server) reviewDecide(w http.ResponseWriter, r *http.Request, _ review.Session, acc accounts.Account) {
	d := review.Decision{Item: r.PostForm.Get("item"), ReportID: r.PostForm.Get("reportId"), Part: r.PostForm.Get("part"), Decision: r.PostForm.Get("decision")}
	if t := strings.TrimSpace(r.PostForm.Get("text")); t != "" {
		text := r.PostForm.Get("text")
		d.Text = &text
	}
	res := review.Decide(r.Context(), s.DB, s.Clock.Now(), acc.UserID, []review.Decision{d})[0]
	// The redirect target is built only from the server's own result codes (design 13: no redirect to a value
	// taken from the request); the page turns the code into a sentence.
	done := "saved"
	switch {
	case res.Error == "internal":
		s.log.Error("review decision failed", "req", RequestID(r.Context()))
		done = ""
	case res.Error != "":
		done = res.Error
	case d.Decision == "undo":
		done = "undone"
	}
	if !slices.Contains(web.DoneCodes, done) {
		http.Redirect(w, r, "/review", http.StatusSeeOther)
		return
	}
	http.Redirect(w, r, "/review?done="+done, http.StatusSeeOther)
}

func (s *Server) reviewMuteForm(mute bool) reviewAction {
	return func(w http.ResponseWriter, r *http.Request, _ review.Session, _ accounts.Account) {
		err := review.Mute(r.Context(), s.DB, s.Secret, s.Clock.Now(), strings.TrimSpace(r.PostForm.Get("author")), mute)
		if err != nil && !errors.Is(err, review.ErrNotFound) {
			s.log.Error("review mute failed", "req", RequestID(r.Context()), "err", err.Error())
		}
		http.Redirect(w, r, backTo(r), http.StatusSeeOther) // the photo pages' mute forms return to them
	}
}

func (s *Server) reviewSignOut(w http.ResponseWriter, r *http.Request, sess review.Session, _ accounts.Account) {
	if err := review.EndSession(r.Context(), s.DB, sess.Cookie); err != nil {
		s.WriteError(w, r, err)
		return
	}
	http.SetCookie(w, &http.Cookie{Name: ReviewCookie, Value: "", Path: "/review", HttpOnly: true, SameSite: http.SameSiteStrictMode,
		Secure: strings.HasPrefix(s.Cfg.PublicURL, "https://"), MaxAge: -1})
	toSignIn(w, r)
}

// openPhotos and openComments read the open reports of one page of waiting items: one shown before review can be
// reported (decision I-92), and the reviewer sees what was said before deciding.
func openPhotos(ctx context.Context, s *Server, q []photo.Queued) (map[int64]hiding.Open, error) {
	seqs := make([]int64, len(q))
	for i, it := range q {
		seqs[i] = it.Seq
	}
	return hiding.Photos.OpenOf(ctx, s.DB.R, seqs)
}

func openComments(ctx context.Context, s *Server, q []comments.Item) (map[int64]hiding.Open, error) {
	seqs := make([]int64, len(q))
	for i, it := range q {
		seqs[i] = it.Seq
	}
	return hiding.Comments.OpenOf(ctx, s.DB.R, seqs)
}

func sumOf(m map[int64]int) int {
	n := 0
	for _, v := range m {
		n += v
	}
	return n
}
