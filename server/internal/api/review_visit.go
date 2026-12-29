package api

import (
	"net/http"
	"strings"

	"interestingrocks/internal/accounts"
	"interestingrocks/internal/review"
)

// One approval for one visit (decision I-90; Edward, 29 December 2026: "you are still showing separate approval for
// both photos and visits - combine in admin app"). The card's form lists what the card showed, one "do" field each;
// every one is decided through the same function as its own form, so their rules all hold (states, corrections,
// files deleted, undo). Nothing is decided by person, place and day: what came in after the card was drawn is not
// listed, and so waits.

// visitMax is the most things one visit's form may list: far more than a card holds, few enough to bound the work.
const visitMax = 64

// visitRejectReason is the reason a photo or a comment is refused for when the whole visit is: the one both lists
// share. A more exact reason is given with the thing's own form.
const visitRejectReason = "rules"

func (s *Server) reviewVisit(w http.ResponseWriter, r *http.Request, _ review.Session, acc accounts.Account) {
	decision := r.PostForm.Get("decision")
	list := r.PostForm["do"]
	if (decision != "accept" && decision != "reject") || len(list) == 0 || len(list) > visitMax {
		http.Redirect(w, r, "/review?done=visit_none", http.StatusSeeOther)
		return
	}
	done, failed := 0, 0
	seen := map[string]bool{}
	for _, v := range list {
		if seen[v] {
			continue
		}
		seen[v] = true
		if s.decideVisitThing(r, acc.UserID, v, decision) {
			done++
		} else {
			failed++
		}
	}
	code := "visit_saved"
	switch {
	case done == 0:
		code = "visit_none"
	case failed > 0:
		code = "visit_some"
	}
	http.Redirect(w, r, "/review?done="+code, http.StatusSeeOther)
}

// decideVisitThing decides one listed thing and says whether it was decided. A malformed one, one of a feature that is
// off, and one its own rules refuse (not waiting, gone) are not.
func (s *Server) decideVisitThing(r *http.Request, reviewerID int64, v, decision string) bool {
	kind, rest, _ := strings.Cut(v, "|")
	switch kind {
	case "r":
		f := strings.SplitN(rest, "|", 3)
		if len(f) != 3 || f[0] == "" {
			return false // the item names the stored report; without it a report id could name another person's
		}
		d := review.Decision{Item: f[0], Part: f[1], ReportID: f[2], Decision: decision}
		if decision == "accept" && review.KindOf(d.Part) == "note" {
			d.Decision = "publish" // a note accepted is put on the map, as a comment is
		}
		res := review.Decide(r.Context(), s.DB, s.Clock.Now(), reviewerID, []review.Decision{d})[0]
		if res.Error == "internal" {
			s.log.Error("review decision failed", "req", RequestID(r.Context()))
		}
		return res.Error == ""
	case "p":
		if !s.Cfg.PhotosEnabled || !keyRE.MatchString(rest) {
			return false
		}
		_, code, err := s.decidePhoto(r, reviewerID, rest, decision, reasonFor(decision), 0)
		if err != nil {
			s.log.Error("photo decision failed", "req", RequestID(r.Context()), "err", err.Error())
		}
		return err == nil && code == ""
	case "c":
		if !s.Cfg.CommentsEnabled || !keyRE.MatchString(rest) {
			return false
		}
		_, code, err := s.decideComment(r, reviewerID, rest, decision, reasonFor(decision), 0)
		if err != nil {
			s.log.Error("comment decision failed", "req", RequestID(r.Context()), "err", err.Error())
		}
		return err == nil && code == ""
	}
	return false
}

func reasonFor(decision string) string {
	if decision == "reject" {
		return visitRejectReason
	}
	return ""
}
