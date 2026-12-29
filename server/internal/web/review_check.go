package web

import (
	"strconv"
	"strings"

	"interestingrocks/internal/hiding"

	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/review"
	"interestingrocks/internal/webtext"
)

// liveLines say who can see a waiting photo or comment (decision I-92) and what its open reports say. flagWords turns
// a report's reason into words.
func liveLines(shown, hidden bool, open hiding.Open, flagWords func(string) string) []string {
	var lines []string
	switch {
	case hidden:
		lines = append(lines, rt("live.hidden"))
	case shown:
		lines = append(lines, rt("live.shown"))
	default:
		lines = append(lines, rt("live.waiting"))
	}
	if open.Count > 0 {
		words := make([]string, len(open.Reasons))
		for i, r := range open.Reasons {
			words[i] = flagWords(r)
		}
		lines = append(lines, webtext.Format(pluralKey("page.review.live.reports", open.Count), "n", strconv.Itoa(open.Count), "reasons", strings.Join(words, ", ")))
	}
	return lines
}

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
