package web

import (
	"html/template"
	"regexp"
	"strconv"
	"time"

	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/placepages"
	"interestingrocks/internal/review"
	"interestingrocks/internal/webtext"
)

// What a card shows of a part that would change the map: the old value, an arrow and the new one, with everything else
// folded away, and the place itself in a pop-up (Edward, 30 December 2026: "who did this? what are they changing?", and
// of a first answer in sentences: "too wordy ... more icons, more formatting, more terseness, more stuff hidden, unless you
// actually want to see it"; decision I-96).

// Fact is a line of a card's folded details.
type Fact struct{ Label, Value string }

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

// PlaceHead is a place at the top of a card: its layer as our own data names and colours it, else as the phone said it.
type PlaceHead struct {
	Name, Layer string
	Color       template.CSS
}

var layerColour = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func placeHead(name, layer string, r *placecheck.Result) PlaceHead {
	h := PlaceHead{Name: name, Layer: layer, Color: "#757e77"}
	if r != nil && r.Place != nil {
		h.Name, h.Layer = r.Name, r.Place.Layer.Name
		if layerColour.MatchString(r.Place.Layer.Color) {
			h.Color = template.CSS(r.Place.Layer.Color)
		}
	}
	return h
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
const popCSS = `.i{width:1.15em;height:1.15em;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;vertical-align:-.2em}
.see{display:inline-flex;gap:.4rem;align-items:center}
.pop{width:min(60rem,94vw);height:88vh;box-sizing:border-box;padding:0;border:1px solid #6b737c;border-radius:10px;background:#fff;color:#1b1b1b;overflow:hidden}
.pop:popover-open{display:flex;flex-direction:column}
.pop::backdrop{background:rgba(0,0,0,.55)}
.pop .bar{display:flex;gap:1rem;align-items:center;padding:.5rem .75rem;border-bottom:1px solid #c9ced4}
.pop .bar b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pop iframe{flex:1;width:100%;border:0}
@media (prefers-color-scheme:dark){.pop{background:#14181d;color:#eef0f2}.pop .bar{border-color:#3a434c}}
`

const popTpl = `{{define "pop"}}<button type="button" class="quiet see" popovertarget="{{.ID}}">{{icon "map"}}{{.See}}</button>
<div popover id="{{.ID}}" class="pop" role="dialog" aria-label="{{.Name}}">
<div class="bar"><b>{{.Name}}</b><a href="{{.URL}}" target="_blank" rel="noopener">{{.Tab}}</a><button type="button" class="quiet" popovertarget="{{.ID}}" popovertargetaction="hide">{{.Close}}</button></div>
<iframe src="{{.Framed}}" title="{{.Name}}" loading="lazy"></iframe>
</div>{{end}}`

// withPop is a page's template with the pop-up's.
func withPop(name, page string) *template.Template {
	return template.Must(template.Must(template.New(name).Funcs(template.FuncMap{"icon": icon}).Parse(page)).Parse(popTpl))
}

// Sender is what a card says of the account a visit came from.
type Sender struct {
	JoinedAt, Reports int64
	You               bool // the reviewer's own account
}

// ShowSenders adds to each card's details who sent it. of is asked once for each account.
func (p *ReviewPage) ShowSenders(of func(userID int64) (Sender, error)) error {
	seen := map[int64]Sender{}
	for i := range p.Groups {
		g := &p.Groups[i]
		s, ok := seen[g.user]
		if !ok {
			var err error
			if s, err = of(g.user); err != nil {
				return err
			}
			seen[g.user] = s
		}
		if g.You = s.You; !s.You && s.JoinedAt > 0 {
			g.Facts = append(g.Facts, Fact{rt("fact.joined"), time.Unix(s.JoinedAt, 0).UTC().Format(cardDay)}, Fact{rt("fact.reports"), strconv.FormatInt(s.Reports, 10)})
		}
	}
	return nil
}

const cardDay = "2 Jan 2006"

// dayWords is a day of a report (2026-12-30) as a card shows it.
func dayWords(day string) string {
	if d, err := time.Parse("2006-01-02", day); err == nil {
		return d.Format(cardDay)
	}
	return day
}
