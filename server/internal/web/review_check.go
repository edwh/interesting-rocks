package web

import (
	"strconv"

	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/review"
	"interestingrocks/internal/webtext"
)

func pluralKey(key string, n int) string {
	if n == 1 {
		return key + "_one"
	}
	return key + "_other"
}

// PlaceWarnings are the sentences that tell the reviewer what a phone sent about a place that our own data does not
// bear out (decision I-80), none when all agrees. Without a places database there is one: the name and pin are the
// phone's.
func PlaceWarnings(r placecheck.Result) []string {
	if !r.Checked {
		return []string{rt("check.none")}
	}
	if !r.Known {
		return []string{rt("check.unknown")}
	}
	var out []string
	s := r.Sent
	for _, w := range r.Warnings {
		switch w {
		case placecheck.WarnName:
			out = append(out, webtext.Format("page.review.check.name", "name", s.Name))
		case placecheck.WarnLayer:
			out = append(out, webtext.Format("page.review.check.layer", "layer", s.Layer, "ours", r.Layer))
		case placecheck.WarnPos:
			out = append(out, webtext.Format("page.review.check.pos", "distance", strconv.FormatInt(r.OffM, 10),
				"direction", rt("dir."+review.Compass(review.Bearing(r.Pos, s.Pos)))))
		case placecheck.WarnSrc:
			out = append(out, webtext.Format("page.review.check.src", "src", s.Src, "ours", r.Src))
		}
	}
	return out
}
