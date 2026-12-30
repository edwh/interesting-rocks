package web

import (
	"html/template"
	"strconv"
	"time"

	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/placepages"
	"interestingrocks/internal/review"
	"interestingrocks/internal/webtext"
)

// What a card says of a part that would change the map: what the map says now, what it would say, who asks for it, and
// the place itself in a pop-up (Edward, 30 December 2026, of a card that said "Access: open with conditions" and where
// the phone was: "who did this? not obvious. what are they changing? maybe the pin?"; decision I-96).

// ReviewChange is one part as a change to the map.
type ReviewChange struct {
	Now, New string // Now is "" when it is not known what the map says
	Said     string // the sender's own answer, or how the new spot was found
	Note     string // the map already says it, or accepting changes nothing by itself
	OnMap    bool   // accepting it changes the map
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

// itemChange is a part as a change to the map, nil for a note.
func itemChange(it review.Item) *ReviewChange {
	var pl *placepages.Place
	if it.PlaceCheck != nil {
		pl = it.PlaceCheck.Place
	}
	c := &ReviewChange{OnMap: true}
	same := false
	switch it.Kind() {
	case "position":
		from, _ := it.Payload["from"].([2]float64)
		to, _ := it.Payload["to"].([2]float64)
		c.Now = coords(from)
		c.New = webtext.Format("page.review.change.move", "to", coords(to), "moved", strconv.FormatInt(toInt(it.Payload["movedM"]), 10),
			"direction", rt("dir."+review.Compass(review.Bearing(from, to))))
		c.Said, _ = webtext.Lookup("page.review.method." + toString(it.Payload["method"]))
	case "gone":
		c.New, c.Said = webtext.Get("filters.access_gone"), rt("gone")
		if pl != nil {
			c.Now = rt("change.on_map")
			if same = pl.Access == 3; same {
				c.Now = accessNow(pl)
			}
		}
	case "access":
		v := toString(it.Payload["value"])
		on := v // what the export writes: a place not open to the public becomes "limited" with a dated note
		if v == "restricted" {
			on = "limited"
		}
		c.New, _ = webtext.Lookup("filters.access_" + on)
		if pl != nil {
			c.Now = accessNow(pl)
			same = c.Now == c.New && v == on
		}
		if v == "restricted" {
			c.New = webtext.Format("page.review.change.with_note", "text", c.New, "note", webtext.Get("page.export.restricted_note"))
		}
		if chose, ok := webtext.Lookup("log.access." + v); ok {
			c.Said = webtext.Format("page.review.change.chose", "text", chose)
		}
	case "detail":
		field, text := toString(it.Payload["field"]), toString(it.Payload["text"])
		label, _ := webtext.Lookup("page.review.field." + field)
		c.New = webtext.Format("page.review.change.field", "field", label, "text", text)
		now, can := detailNow(pl, field)
		c.OnMap = can && !it.NameChangesID
		if !can {
			c.Note = rt("change.by_hand")
		} else if pl != nil {
			same = now == text
			if now == "" {
				now = rt("change.nothing")
			}
			c.Now = webtext.Format("page.review.change.field", "field", label, "text", now)
		}
	default:
		return nil
	}
	if same {
		c.OnMap, c.Note = false, rt("change.same")
	}
	return c
}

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

// reviewPolicyRest ends the content security policy of the review pages that have pop-ups.
const reviewPolicyRest = "; style-src 'unsafe-inline'; frame-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"

// popCSS and popTpl are the pop-up in a page's template.
const popCSS = `.see{margin:.25rem 0 .75rem}
.pop{width:min(60rem,94vw);height:88vh;box-sizing:border-box;padding:0;border:1px solid #6b737c;border-radius:10px;background:#fff;color:#1b1b1b;overflow:hidden}
.pop:popover-open{display:flex;flex-direction:column}
.pop::backdrop{background:rgba(0,0,0,.55)}
.pop .bar{display:flex;gap:1rem;align-items:center;padding:.5rem .75rem;border-bottom:1px solid #c9ced4}
.pop .bar b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pop iframe{flex:1;width:100%;border:0}
@media (prefers-color-scheme:dark){.pop{background:#14181d;color:#eef0f2}.pop .bar{border-color:#3a434c}}
`

const popTpl = `{{define "pop"}}<button type="button" class="quiet see" popovertarget="{{.ID}}">{{.See}}</button>
<div popover id="{{.ID}}" class="pop" role="dialog" aria-label="{{.Name}}">
<div class="bar"><b>{{.Name}}</b><a href="{{.URL}}" target="_blank" rel="noopener">{{.Tab}}</a><button type="button" class="quiet" popovertarget="{{.ID}}" popovertargetaction="hide">{{.Close}}</button></div>
<iframe src="{{.Framed}}" title="{{.Name}}" loading="lazy"></iframe>
</div>{{end}}`

// withPop is a page's template with the pop-up's.
func withPop(name, page string) *template.Template {
	return template.Must(template.Must(template.New(name).Parse(page)).Parse(popTpl))
}

// Sender is what a card says of the account a visit came from.
type Sender struct {
	JoinedAt, Reports int64
	You               bool // the reviewer's own account
}

// ShowSenders adds to each card who sent it. of is asked once for each account.
func (p *ReviewPage) ShowSenders(of func(userID int64) (Sender, error)) error {
	seen := map[int64]string{}
	for i := range p.Groups {
		g := &p.Groups[i]
		text, ok := seen[g.user]
		if !ok {
			s, err := of(g.user)
			if err != nil {
				return err
			}
			switch {
			case s.You:
				text = rt("visit.you")
			case s.JoinedAt > 0:
				text = webtext.Format(pluralKey("page.review.visit.sender", int(s.Reports)), "joined", time.Unix(s.JoinedAt, 0).UTC().Format(longDay),
					"n", strconv.FormatInt(s.Reports, 10))
			}
			seen[g.user] = text
		}
		g.Sender = text
	}
	return nil
}

const longDay = "2 January 2006"

// dayWords is a day of a report (2026-12-30) as people write it.
func dayWords(day string) string {
	if d, err := time.Parse("2006-01-02", day); err == nil {
		return d.Format(longDay)
	}
	return day
}
