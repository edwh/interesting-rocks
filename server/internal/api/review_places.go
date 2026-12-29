package api

import (
	"context"
	"sync"

	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/placepages"
	"interestingrocks/internal/review"
)

// The review pages look up the place a phone named in our own places database (PLACE_PAGES_DB), so the reviewer sees
// our name, layer and pin and is warned when the phone's differ (decision I-80). Without the database they say the
// name is as the phone sent it.

type reviewPlaces struct {
	once sync.Once
	src  *placepages.Source
}

// placeChecker is a checker for one request: nil database when PLACE_PAGES_DB is empty.
func (s *Server) placeChecker(ctx context.Context) *placecheck.Checker {
	if s.Cfg.PlacePagesDB == "" {
		return placecheck.New(ctx, nil)
	}
	s.places.once.Do(func() { s.places.src = placepages.NewSource(s.Cfg.PlacePagesDB, s.Clock.Now) })
	return placecheck.New(ctx, s.places.src)
}

// reviewTrust is what the review queue needs to tell which accounts count as other people (decision I-80): the time,
// and the reviewer allow-list, whose accounts count at once as in the public status.
func (s *Server) reviewTrust() review.Trust {
	return review.Trust{Now: s.Clock.Now(), Exempt: *s.reviewers.Load()}
}

// placeJSON is a place as the review JSON gives it (decision I-80): id, then our name, layer and pin when our data has
// the place (the phone's otherwise), whether our data was asked and knows the id, the warnings, and what the phone
// sent when anything differs.
func placeJSON(id string, res placecheck.Result) map[string]any {
	m := map[string]any{"id": id, "layer": res.Layer, "name": res.Name, "pos": res.Pos,
		"checked": res.Checked, "known": res.Known, "warnings": res.Warnings}
	if len(res.Warnings) > 0 {
		m["sent"] = map[string]any{"name": res.Sent.Name, "layer": res.Sent.Layer, "pos": res.Sent.Pos}
	}
	return m
}
