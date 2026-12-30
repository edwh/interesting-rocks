package api

import (
	"context"
	"errors"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"interestingrocks/internal/accounts"
	"interestingrocks/internal/places"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/review"
	"interestingrocks/internal/web"
	"interestingrocks/internal/webtext"
)

// The review of new places, build step 3 of docs/app/design/new-places.md (4.2 E42 to E44, 4.5): the reviewer's
// JSON list and decisions, and the page /review/places. Mute is E24, by handle, as for reports. With PLACES_ENABLED
// empty none of these routes exists, and the prune step does nothing.
func init() {
	RegisterFeature("place_review", func(s *Server) []Route {
		if !s.Cfg.PlacesEnabled {
			return nil
		}
		return []Route{
			{Pattern: "GET /v1/review/places", Who: Reviewer, Handler: s.reviewPlacesJSON},
			{Pattern: "POST /v1/review/places/decisions", Who: Reviewer, BodyCap: 4 << 10, Handler: s.reviewPlaceDecision},
			{Pattern: "GET /review/places", Who: Anyone, Page: true, Handler: s.reviewPlacesPage},
			{Pattern: "POST /review/places/decide", Who: Anyone, Page: true, Handler: s.reviewForm(s.reviewPlaceDecideForm)},
		}
	})
	RegisterPrune("places", func(ctx context.Context, s *Server) error {
		// A row released by an earlier version loses what a release now clears (finding P8 of the review of 10
		// December 2026), whatever PLACES_ENABLED says; the expiry runs only while places are on.
		released, err := places.ReleaseLeftovers(ctx, s.DB)
		if err != nil || !s.Cfg.PlacesEnabled {
			return err
		}
		n, err := places.ExpirePending(ctx, s.DB, s.Clock.Now())
		s.log.Info("pruned", "step", "places", "expired", n, "released_again", released)
		return err
	})
}

// placePageSize is the number of proposals on one page of /review/places.
const placePageSize = 20

func (s *Server) handleOf(userID *int64) any {
	if userID == nil {
		return nil
	}
	return s.handle(*userID)
}

// reviewPlaceItem is a proposal as the reviewer sees it in E42: everything of the row but the account, with the
// sender's handle and history, the phone's position with its distance and bearing from the proposed one, the nearby
// list as the phone showed it, and other proposals within 150 m.
func (s *Server) reviewPlaceItem(ctx context.Context, it places.Item) (map[string]any, error) {
	m := it.Own()
	m["item"] = strconv.FormatInt(it.Seq, 10)
	m["author"] = s.handleOf(it.UserID)
	m["dataVersion"] = it.DataVersion
	// A released row's time of agreement is gone (0): its day is null.
	var atDay any
	if it.AgreedAt != 0 {
		atDay = places.DayOf(it.AgreedAt)
	}
	m["agreement"] = map[string]any{"version": it.Agreement, "atDay": atDay}
	m["about"] = it.About
	m["exportedIn"], m["removedIn"] = it.ExportedIn, it.RemovedIn
	var flags []string
	for _, f := range []struct {
		bit  int
		name string
	}{{reports.FlagURL, "url"}, {reports.FlagEmail, "email"}, {reports.FlagPhone, "phone"}} {
		if it.Flags&f.bit != 0 {
			flags = append(flags, f.name)
		}
	}
	if flags == nil {
		flags = []string{}
	}
	m["flags"] = flags
	if it.Fix != nil {
		sent := [2]float64{places.Deg(it.Lat5), places.Deg(it.Lon5)}
		fix := [2]float64{places.Deg(it.Fix.Lat5), places.Deg(it.Fix.Lon5)}
		f := m["fix"].(map[string]any)
		f["distanceM"] = int64(math.Round(reports.DistanceM(sent, fix)))
		f["bearing"] = review.Bearing(sent, fix)
	}
	// The phone sends no position for a place it showed nearby, only the distance: no bearing can be worked out.
	near := []any{}
	for _, n := range it.NearbyList() {
		near = append(near, map[string]any{"id": n.ID, "name": n.Name, "layer": n.Layer, "distM": n.DistM, "bearing": nil})
	}
	m["nearby"] = near
	m["history"] = nil
	if it.UserID != nil {
		h, err := places.HistoryOf(ctx, s.DB.R, s.Clock.Now(), *it.UserID)
		if err != nil {
			return nil, err
		}
		m["history"] = map[string]any{"accepted": h.Accepted, "rejected": h.Rejected, "pending": h.Pending, "reports": h.Reports, "accountDays": h.AccountDays}
	}
	others, err := places.Others(ctx, s.DB.R, it, review.Bearing)
	if err != nil {
		return nil, err
	}
	ol := []any{}
	for _, o := range others {
		name, layer := o.Shown()
		var lv any
		if layer != "" {
			lv = layer
		}
		ol = append(ol, map[string]any{"name": name, "layer": lv, "distanceM": o.DistanceM, "bearing": o.Bearing, "state": o.State, "author": s.handleOf(o.UserID)})
	}
	m["others"] = ol
	return m, nil
}

// parsePlaceCursor reads E42's cursor: a server number for the queue, "decidedAt.seq" for the accepted list.
func parsePlaceCursor(state, c string) (after int64, acc *places.Cursor, ok bool) {
	if c == "" {
		return 0, nil, true
	}
	if state == "accepted" {
		a, b, found := strings.Cut(c, ".")
		at, e1 := strconv.ParseInt(a, 10, 64)
		seq, e2 := strconv.ParseInt(b, 10, 64)
		if !found || e1 != nil || e2 != nil || seq < 1 {
			return 0, nil, false
		}
		return 0, &places.Cursor{At: at, Seq: seq}, true
	}
	n, err := strconv.ParseInt(c, 10, 64)
	return n, nil, err == nil && n >= 1
}

// reviewPlacesJSON is E42: pending proposals oldest first (senders neither muted nor sandbox), or accepted ones
// newest decided first.
func (s *Server) reviewPlacesJSON(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	q := r.URL.Query()
	state := q.Get("state")
	if state == "" {
		state = "pending"
	}
	if state != "pending" && state != "accepted" {
		s.WriteError(w, r, BadRequest("state", "state is pending or accepted."))
		return
	}
	limit, err := intParam(q.Get("limit"), 50, 1, 100, "limit")
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	after, accCursor, ok := parsePlaceCursor(state, q.Get("cursor"))
	if !ok {
		s.WriteError(w, r, BadRequest("cursor", "cursor is not one this server gave."))
		return
	}
	var items []places.Item
	var nextV any
	var pending int
	if state == "pending" {
		var next int64
		items, next, pending, err = places.Queue(ctx, s.DB, after, limit)
		if next != 0 {
			nextV = strconv.FormatInt(next, 10)
		}
	} else {
		var next *places.Cursor
		items, next, err = places.Accepted(ctx, s.DB, accCursor, limit)
		if err == nil {
			pending, _, err = places.CountQueue(ctx, s.DB.R, 0)
		}
		if next != nil {
			nextV = strconv.FormatInt(next.At, 10) + "." + strconv.FormatInt(next.Seq, 10)
		}
	}
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	out := make([]any, 0, len(items))
	for _, it := range items {
		m, err := s.reviewPlaceItem(ctx, it)
		if err != nil {
			s.WriteError(w, r, err)
			return
		}
		out = append(out, m)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"places": out, "next": nextV, "pending": pending})
}

type placeDecisionBody struct {
	Item     *string  `json:"item"`
	Decision *string  `json:"decision"`
	Name     *string  `json:"name"`
	Layer    *string  `json:"layer"`
	Lat      *float64 `json:"lat"`
	Lon      *float64 `json:"lon"`
	About    *string  `json:"about"`
	Reason   *string  `json:"reason"`
}

// decidePlace applies a decision; code is "" or an item error of places.
func (s *Server) decidePlace(r *http.Request, reviewerID int64, d places.Decision) (places.Item, string, error) {
	it, err := places.Decide(r.Context(), s.DB, s.Clock.Now(), reviewerID, d)
	var de *places.DecisionError
	if errors.As(err, &de) {
		return places.Item{}, de.Code, nil
	}
	return it, "", err
}

// reviewPlaceDecision is E43: one decision on one proposal. 200 with the new state, or with the item error.
func (s *Server) reviewPlaceDecision(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	var b placeDecisionBody
	if err := ReadJSON(r, &b); err != nil {
		s.WriteError(w, r, err)
		return
	}
	var seq int64
	switch {
	case b.Item == nil || *b.Item == "":
		s.WriteError(w, r, BadRequest("item", "item is required."))
		return
	case b.Decision == nil:
		s.WriteError(w, r, BadRequest("decision", "decision is required."))
		return
	default:
		n, err := strconv.ParseInt(*b.Item, 10, 64)
		if err != nil || n < 1 {
			s.WriteError(w, r, BadRequest("item", "item is not one this server gave."))
			return
		}
		seq = n
	}
	it, code, err := s.decidePlace(r, acc.UserID, places.Decision{Item: seq, Decision: *b.Decision, Name: b.Name, Layer: b.Layer,
		About: b.About, Reason: b.Reason, Lat: b.Lat, Lon: b.Lon})
	switch {
	case err != nil:
		s.WriteError(w, r, err)
	case code != "":
		WriteJSON(w, http.StatusOK, map[string]any{"item": *b.Item, "error": code})
	default:
		own := it.Own()
		WriteJSON(w, http.StatusOK, map[string]any{"item": *b.Item, "state": it.State, "reason": it.Reason, "final": own["final"], "about": it.About})
	}
}

// reviewPlacesPage is /review/places: the Waiting tab (the queue, 20 a page, with the reviewer's recent rejections
// to undo) or, with tab=accepted, the Accepted tab.
func (s *Server) reviewPlacesPage(w http.ResponseWriter, r *http.Request) {
	sess, acc, ok := s.session(r)
	if !ok {
		toSignIn(w, r)
		return
	}
	ctx := r.Context()
	q := r.URL.Query()
	in := web.PlacePageInput{Accepted: q.Get("tab") == "accepted", CSRF: review.CSRF(s.Secret, sess.Cookie), Done: q.Get("done"), Places: s.placeChecker(ctx)}
	var items []places.Item
	var err error
	if in.Accepted {
		var cur *places.Cursor
		if _, c, ok := parsePlaceCursor("accepted", q.Get("cursor")); ok {
			cur = c // a cursor this server did not give: the first page
		}
		var next *places.Cursor
		items, next, err = places.Accepted(ctx, s.DB, cur, placePageSize)
		if next != nil {
			in.NextURL = "/review/places?tab=accepted&cursor=" + strconv.FormatInt(next.At, 10) + "." + strconv.FormatInt(next.Seq, 10)
		}
	} else {
		var after, next int64
		if n, e := strconv.ParseInt(q.Get("cursor"), 10, 64); e == nil && n > 0 {
			after = n
		}
		items, next, in.Pending, err = places.Queue(ctx, s.DB, after, placePageSize)
		if next != 0 {
			in.NextURL = "/review/places?cursor=" + strconv.FormatInt(next, 10)
		}
		if err == nil {
			in.Recent, err = places.RecentRejected(ctx, s.DB, s.Clock.Now(), acc.UserID)
		}
	}
	var held map[int64]bool
	if err == nil && !in.Accepted {
		var per map[int64]int
		if held, per, err = places.Held(ctx, s.DB.R); err == nil {
			in.HeldBy = map[string]int{}
			for u, n := range per {
				in.HeldBy[s.handle(u)] = n
			}
		}
	}
	for _, it := range items {
		if err != nil {
			break
		}
		c := web.PlaceCardInput{Item: it, Held: held[it.Seq]}
		if it.UserID != nil {
			c.Author = s.handle(*it.UserID)
			var h places.History
			if h, err = places.HistoryOf(ctx, s.DB.R, s.Clock.Now(), *it.UserID); err == nil {
				c.History = &h
			}
		}
		var others []places.Other
		if err == nil {
			others, err = places.Others(ctx, s.DB.R, it, review.Bearing)
		}
		for _, o := range others {
			v := web.PlaceOtherView{Other: o}
			if o.UserID != nil {
				v.Author = s.handle(*o.UserID)
			}
			c.Others = append(c.Others, v)
		}
		in.Cards = append(in.Cards, c)
	}
	if err != nil {
		s.log.Error("place review page failed", "req", RequestID(ctx), "err", err.Error())
		web.Render(w, http.StatusInternalServerError, web.Page{Title: webtext.Get("page.review.place.title")})
		return
	}
	page := web.BuildPlacePage(in)
	page.Tabs = s.waiting(ctx).Tabs("/review/places")
	web.RenderPlacePage(w, page)
}

// formOpt is a form field as a decision's optional value: nil when the field is absent.
func formOpt(r *http.Request, key string) *string {
	if _, ok := r.PostForm[key]; !ok {
		return nil
	}
	v := r.PostForm.Get(key)
	return &v
}

// reviewPlaceDecideForm is the form of /review/places: E43 by a form post, then back to the tab with the result.
// Empty name, latitude and longitude fields keep what was sent; a position that is not two numbers is "outside".
func (s *Server) reviewPlaceDecideForm(w http.ResponseWriter, r *http.Request, _ review.Session, acc accounts.Account) {
	back := "/review/places"
	if r.PostForm.Get("back") == "accepted" {
		back = "/review/places?tab=accepted"
	}
	sep := "?"
	if strings.Contains(back, "?") {
		sep = "&"
	}
	seq, err := strconv.ParseInt(r.PostForm.Get("item"), 10, 64)
	if err != nil {
		http.Redirect(w, r, back+sep+"done="+places.ErrCodeNotFound, http.StatusSeeOther)
		return
	}
	decision := r.PostForm.Get("decision")
	d := places.Decision{Item: seq, Decision: decision, Layer: formOpt(r, "layer"), About: formOpt(r, "about"), Reason: formOpt(r, "reason")}
	if n := formOpt(r, "name"); n != nil && strings.TrimSpace(*n) != "" {
		d.Name = n
	}
	code := ""
	la, lo := strings.TrimSpace(r.PostForm.Get("lat")), strings.TrimSpace(r.PostForm.Get("lon"))
	if la != "" || lo != "" {
		lat, e1 := strconv.ParseFloat(la, 64)
		lon, e2 := strconv.ParseFloat(lo, 64)
		if e1 != nil || e2 != nil {
			code = places.ErrCodeOutside
		}
		d.Lat, d.Lon = &lat, &lon
	}
	if code == "" || decision != "accept" {
		if decision != "accept" {
			d.Lat, d.Lon = nil, nil
		}
		var err error
		_, code, err = s.decidePlace(r, acc.UserID, d)
		if err != nil {
			s.log.Error("place decision failed", "req", RequestID(r.Context()), "err", err.Error())
			http.Redirect(w, r, back, http.StatusSeeOther)
			return
		}
	}
	done := "saved"
	switch {
	case code != "":
		done = code
	case decision == "undo":
		done = "undone"
	}
	if !slices.Contains(web.DonePlaceCodes, done) {
		http.Redirect(w, r, back, http.StatusSeeOther)
		return
	}
	http.Redirect(w, r, back+sep+"done="+done, http.StatusSeeOther)
}
