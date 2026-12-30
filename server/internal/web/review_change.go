package web

import (
	"regexp"
	"strconv"

	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/placepages"
	"interestingrocks/internal/review"
	"interestingrocks/internal/webtext"
)

// What a card shows of a part that would change the map: the old value, an arrow and the new one, with everything else
// folded away, and the place itself in a pop-up (Edward, 30 December 2026: "who did this? what are they changing?", and
// of a first answer in sentences: "too wordy ... more icons, more formatting, more terseness, more stuff hidden, unless you
// actually want to see it"; decision I-96).

// ReviewChange is one part as a change to the map.
type ReviewChange struct {
	Old, New string // Old is "" when it is not known what the map says
	None     bool   // the map has nothing recorded
	Turn     string // for a moved pin, the way it goes as degrees from north
	Extra    string // what comes with it
	Note     string // the map already says it, or accepting changes nothing by itself
}

// accessCodes are the places database's codes for who can visit, in its order (scripts/app/lib/load.mjs).
var accessCodes = []string{"open", "limited", "unknown", "gone"}

func accessNow(p *placepages.Place) string {
	if p.Access < 0 || p.Access >= len(accessCodes) {
		return ""
	}
	return webtext.Get("filters.access_" + accessCodes[p.Access])
}

// detailNow is what our record has for a field of a correction, and whether the export can change that field.
func detailNow(p *placepages.Place, field string) (now string, can bool) {
	if p == nil {
		p = &placepages.Place{}
	}
	switch field {
	case "name":
		return p.Name, true
	case "kind":
		return p.Kind, true
	case "year":
		return p.Year, true
	case "artist":
		return p.Artist, true
	case "description":
		return p.About, true
	}
	return "", false
}

// itemChange is a part as a change to the map, nil for a note, and what goes in the card's details.
func itemChange(it review.Item) (c *ReviewChange, facts []Fact) {
	var pl *placepages.Place
	if it.PlaceCheck != nil {
		pl = it.PlaceCheck.Place
	}
	c = &ReviewChange{}
	same := false
	switch it.Kind() {
	case "position":
		from, _ := it.Payload["from"].([2]float64)
		to, _ := it.Payload["to"].([2]float64)
		way := review.Bearing(from, to)
		c.Old = rt("change.pin_now")
		c.New = webtext.Format("page.review.change.move", "moved", strconv.FormatInt(toInt(it.Payload["movedM"]), 10), "direction", rt("dir."+review.Compass(way)))
		c.Turn = strconv.Itoa(int(way))
		facts = append(facts, Fact{rt("fact.new_spot"), coords(to)})
		if how, ok := webtext.Lookup("page.review.method." + toString(it.Payload["method"])); ok {
			facts = append(facts, Fact{rt("fact.how"), how})
		}
	case "gone":
		c.Old, c.New = rt("change.there"), webtext.Get("filters.access_gone")
		if pl != nil {
			if same = pl.Access == 3; same {
				c.Old = c.New
			}
		}
	case "access":
		v := toString(it.Payload["value"])
		on := v // what the export writes: a place not open to the public becomes "limited" with a dated note
		if v == "restricted" {
			on = "limited"
			c.Extra = webtext.Format("page.review.change.with_note", "note", webtext.Get("page.export.restricted_note"))
		}
		c.New, _ = webtext.Lookup("filters.access_" + on)
		if pl != nil {
			c.Old = accessNow(pl)
			same = c.Old == c.New && v == on
			if pl.Access == 2 {
				c.Old, c.None = rt("change.nothing"), true
			}
		}
		if chose, ok := webtext.Lookup("log.access." + v); ok {
			facts = append(facts, Fact{rt("fact.answer"), chose})
		}
	case "detail":
		c.New = toString(it.Payload["text"])
		now, can := detailNow(pl, toString(it.Payload["field"]))
		if !can {
			c.Note = rt("change.by_hand")
		} else if pl != nil {
			c.Old, same = now, now == c.New
			if now == "" {
				c.Old, c.None = rt("change.nothing"), true
			}
		}
	default:
		return nil, nil
	}
	if same {
		c.Note = rt("change.same")
	}
	return c, facts
}

// itemTitle is what a part is about, and its icon.
func itemTitle(it review.Item) (title, icon string) {
	switch it.Kind() {
	case "position":
		return rt("about.pin"), "pin"
	case "detail":
		label, _ := webtext.Lookup("page.review.field." + toString(it.Payload["field"]))
		return label, "detail"
	}
	return rt("about." + it.Kind()), it.Kind()
}

var layerColour = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// PlacePop is a place's own page on our site, shown in a pop-up over the card. It is drawn only when it is opened, by
// the browser itself (the popover attribute): these pages have no script. The address is the place's id alone, so no
// position of a phone goes anywhere (decision I-33).
type PlacePop struct {
	ID, Name, URL, Framed string
	See, Tab, Close       string
}

// placePop is the pop-up of a place our own data has, nil for any other: it has no page.
func placePop(r placecheck.Result, id string) *PlacePop {
	if r.Place == nil {
		return nil
	}
	path := placepages.Path(r.Place.ID)
	return &PlacePop{ID: id, Name: r.Place.Name, URL: path, Framed: path + "?" + placepages.FramedQuery,
		See: rt("see"), Tab: rt("see_tab"), Close: rt("see_close")}
}

// ReviewPageCSP is the content security policy of the review pages without images: our own place pages in the pop-ups.
const ReviewPageCSP = "default-src 'none'" + reviewPolicyRest

const reviewPolicyRest = "; style-src 'unsafe-inline'; frame-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"

// ShowSenders adds to each card's details who sent it.
func (p *ReviewPage) ShowSenders(of func(userID int64) Sender) {
	for i := range p.Groups {
		g := &p.Groups[i]
		s := of(g.user)
		g.You, g.Facts = s.You, append(g.Facts, s.facts()...)
	}
}
