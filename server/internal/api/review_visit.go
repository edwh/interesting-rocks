package api

import (
	"net/http"
	"strconv"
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

func (s *Server) reviewVisit(w http.ResponseWriter, r *http.Request, _ review.Session, acc accounts.Account) {
	decision := r.PostForm.Get("decision")
	list := r.PostForm["do"]
	if decision != "accept" {
		// The card only accepts: a refusal is told to the sender with its reason, so it is made in the thing's own
		// form, where the real reasons are.
		http.Redirect(w, r, "/review?done=bad_decision", http.StatusSeeOther)
		return
	}
	if len(list) == 0 || len(list) > visitMax {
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
		if review.KindOf(d.Part) == "note" {
			d.Decision = "publish" // a note accepted is put on the map, as a comment is
		}
		res := review.Decide(r.Context(), s.DB, s.Clock.Now(), reviewerID, []review.Decision{d})[0]
		if res.Error == "internal" {
			s.log.Error("review decision failed", "req", RequestID(r.Context()))
		}
		return res.Error == ""
	case "p":
		key, seen, ok := keySeen(rest)
		if !s.Cfg.PhotosEnabled || !ok {
			return false
		}
		_, code, err := s.decidePhoto(r, reviewerID, key, decision, "", seen)
		if err != nil {
			s.log.Error("photo decision failed", "req", RequestID(r.Context()), "err", err.Error())
		}
		return err == nil && code == ""
	case "c":
		key, seen, ok := keySeen(rest)
		if !s.Cfg.CommentsEnabled || !ok {
			return false
		}
		_, code, err := s.decideComment(r, reviewerID, key, decision, "", seen)
		if err != nil {
			s.log.Error("comment decision failed", "req", RequestID(r.Context()), "err", err.Error())
		}
		return err == nil && code == ""
	}
	return false
}

// keySeen reads "key" or "key|seen": a photo's or comment's key and the newest open report the card showed (decision
// I-92). Without seen, an accept answers every open report, as E37's does; the card gives it whenever there is one.
func keySeen(v string) (key string, seen int64, ok bool) {
	key, n, has := strings.Cut(v, "|")
	if !keyRE.MatchString(key) {
		return "", 0, false
	}
	if has {
		s, err := strconv.ParseInt(n, 10, 64)
		if err != nil || s < 1 || strconv.FormatInt(s, 10) != n {
			return "", 0, false
		}
		seen = s
	}
	return key, seen, true
}
