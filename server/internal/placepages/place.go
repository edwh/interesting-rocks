package placepages

import (
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"

	"interestingrocks/internal/webtext"
)

// clean puts accents in one form and takes out what is not text: control characters, marks that only change the
// direction or joining of letters, and repeated spaces.
func clean(s string) string {
	s = strings.Map(func(r rune) rune {
		switch {
		case unicode.IsSpace(r):
			return ' '
		case unicode.IsControl(r), unicode.Is(unicode.Cf, r), r == unicode.ReplacementChar:
			return -1
		}
		return r
	}, norm.NFC.String(s))
	return strings.Join(strings.Fields(s), " ")
}

func (p *Place) tidy() {
	for _, f := range []*string{&p.Name, &p.Kind, &p.Where, &p.Group, &p.Artist, &p.Author, &p.Year, &p.About, &p.Note, &p.Grid} {
		*f = clean(*f)
	}
	p.Where = once(p.Where)
	if p.Name == "" {
		p.Name = p.Layer.Name
	}
	if p.Kind == "" && p.Grade != "" {
		p.Kind = p.Layer.Kinds[p.Grade]
	}
}

// Society says whether the record came from the Milestone Society's database (core/src/places/society.ts).
func (p Place) Society() bool { return strings.HasPrefix(p.ID, "mss-") }

const (
	societyName  = "The Milestone Society"
	societyURL   = "https://www.milestonesociety.co.uk/"
	societyShort = "milestonesociety.co.uk"
)

var (
	societyIDRE   = regexp.MustCompile(`^mss-(?:([a-z]{2})-)?(.+)$`)
	canalEndRE    = regexp.MustCompile(`(\d)([qht]|[1357]e)$`)
	revisedRE     = regexp.MustCompile(`spreadsheets revised ([^)]+)\)`)
	societyPartRE = regexp.MustCompile(`Milestone data © The Milestone Society[^)]*\)\.\s*`)
	fractions     = map[string]string{"q": "¼", "h": "½", "t": "¾", "1e": "⅛", "3e": "⅜", "5e": "⅝", "7e": "⅞"}
)

// societyRecord is the Society's own number for a record, as core/src/places/society.ts writes it.
func societyRecord(id string) string {
	m := societyIDRE.FindStringSubmatch(id)
	if m == nil {
		return ""
	}
	rest := m[2]
	if m[1] == "cn" {
		if e := canalEndRE.FindStringSubmatch(rest); e != nil {
			rest = strings.TrimSuffix(rest, e[2]) + fractions[e[2]]
		}
	}
	return strings.ToUpper(rest)
}

func startsWith(s, prefix string) bool {
	return prefix != "" && len(s) >= len(prefix) && strings.EqualFold(s[:len(prefix)], prefix)
}

// location is where the place is, in words: its own text, else "near" a town or village, else nothing.
func (p Place) location() string {
	switch {
	case p.Where != "":
		return p.Where
	case p.Near != "":
		return webtext.Format("page.place.near", "place", p.Near)
	}
	return ""
}

// capital gives a line that stands by itself its capital letter: "Near Chipping, Lancashire".
func capital(s string) string {
	r := []rune(s)
	if len(r) > 0 {
		r[0] = unicode.ToUpper(r[0])
	}
	return string(r)
}

// nameSaysWhere: the name already holds the first part of the place text ("Gunnerside bridge", Gunnerside).
func (p Place) nameSaysWhere() bool {
	first, _, _ := strings.Cut(p.Where, ",")
	first = strings.TrimSpace(strings.TrimPrefix(first, "near "))
	return first != "" && strings.Contains(strings.ToLower(p.Name), strings.ToLower(first))
}

// Title is the place's name, with where it is when the name does not say.
func (p Place) Title() string {
	if at := p.location(); at != "" && !p.nameSaysWhere() {
		return p.Name + ", " + at
	}
	return p.Name
}

// what is the kind of place, else its layer.
func (p Place) what() string {
	if p.Kind != "" {
		return p.Kind
	}
	return p.Layer.Name
}

// descriptionLen is the most characters of a link's description: about what Facebook and WhatsApp show.
const descriptionLen = 200

// Description says what the place is and begins its about text, for the preview of a link. A short one ends with what
// Interesting Rocks is.
func (p Place) Description() string {
	var parts []string
	if !startsWith(p.About, p.what()) {
		lead := p.what()
		if at := p.location(); at != "" {
			lead += ", " + at
		}
		parts = append(parts, lead+".")
	}
	if p.About != "" {
		parts = append(parts, p.About)
	}
	d := shorten(strings.Join(parts, " "), descriptionLen)
	if site := webtext.Format("page.place.og_site", "n", count(p.Total)); p.Total > 0 && len([]rune(d))+len([]rune(site)) < descriptionLen {
		d += " " + site
	}
	return d
}

// shorten cuts s at a space so that it has at most n characters, the dots included.
func shorten(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	cut := string(r[:n-1])
	if i := strings.LastIndexByte(cut, ' '); i > n/2 {
		cut = cut[:i]
	}
	return strings.TrimRight(cut, " ,;:.-–") + "…"
}

// count writes a number as people do: 245,148.
func count(n int) string {
	s := strconv.Itoa(n)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return s
}

// eyebrow is the line above the name: the layer, and the group when it adds something (core/src/places/facts.ts).
func (p Place) eyebrow() string {
	g := p.Group
	if g == "" || g == p.Artist || strings.EqualFold(g, p.Layer.Name) || strings.EqualFold(g, strings.TrimSuffix(p.Layer.Name, "s")) {
		return p.Layer.Name
	}
	return p.Layer.Name + " · " + g
}

// Link is a word or two that may lead somewhere.
type Link struct{ Text, Href string }

// Fact is one row of the page's table.
type Fact struct {
	Label string
	Value string
	Mono  bool
	Links []Link // set instead of Value for the sources
}

// facts are the rows of the web map's own card, in its order.
func (p Place) facts() []Fact {
	var out []Fact
	add := func(key, value string, mono bool) {
		if value != "" {
			out = append(out, Fact{Label: webtext.Get("card.fact." + key), Value: value, Mono: mono})
		}
	}
	add("artist", p.Artist, false)
	add("author", p.Author, false)
	switch {
	case p.Kind != "" && p.Count > 1:
		add("type", webtext.Format("card.fact.type_n", "type", p.Kind, "n", strconv.Itoa(p.Count)), false)
	case !startsWith(p.Name, p.Kind):
		add("type", p.Kind, false)
	}
	add("date", p.Year, false)
	switch p.Access {
	case 0:
		add("access", webtext.Get("filters.access_open"), false)
	case 1:
		add("access", webtext.Get("filters.access_limited"), false)
	case 3:
		add("access", webtext.Get("filters.access_gone"), false)
	}
	add("grid", p.Grid, true)
	at := p.lat() + ", " + p.lon()
	if p.Approx {
		at = webtext.Format("card.fact.approx", "coords", at)
	}
	add("latlon", at, true)
	if links := p.sources(); len(links) > 0 {
		out = append(out, Fact{Label: webtext.Get("card.fact.source"), Links: links})
	}
	return out
}

func degrees(v int) string { return strconv.FormatFloat(float64(v)/1e5, 'f', -1, 64) }

func (p Place) lat() string { return degrees(p.Lat5) }
func (p Place) lon() string { return degrees(p.Lon5) }

type sourceRule struct {
	re   *regexp.Regexp
	key  string
	href string // with %s for the id, or empty
}

// The sources a record may name and their addresses, as on the web map (site/app/lib/map/sources.ts).
var sourceRules = []sourceRule{
	{regexp.MustCompile(`wikidata (Q\d+)`), "card.src.wikidata", "https://www.wikidata.org/wiki/%s"},
	{regexp.MustCompile(`osm ((?:node|way|relation) \d+)`), "card.src.osm", "https://www.openstreetmap.org/%s"},
	{regexp.MustCompile(`(?i)commons (File:[^+;]+?\.(?:jpe?g|png|tiff?|gif))`), "card.src.commons", "https://commons.wikimedia.org/wiki/%s"},
	{regexp.MustCompile(`geograph (\d+)`), "card.src.geograph", "https://www.geograph.org.uk/photo/%s"},
	{regexp.MustCompile(`openplaques (\d+)`), "card.src.openplaques", "https://openplaques.org/plaques/%s"},
	{regexp.MustCompile(`nhle (\d+)`), "card.src.nhle", "https://historicengland.org.uk/listing/the-list/list-entry/%s"},
	{regexp.MustCompile(`hes (LB\d+)`), "card.src.hes", "https://portal.historicenvironment.scot/designation/%s"},
	{regexp.MustCompile(`cadw (\d+)`), "card.src.cadw", "https://cadwpublic-api.azurewebsites.net/reports/listedbuilding/FullReport?lang=en&id=%s"},
	{regexp.MustCompile(`gcr ([\d/]*\d[\d/]*)`), "card.src.gcr", ""},
	{regexp.MustCompile(`lpo ([^;]+)`), "card.src.lpo", ""},
}

// Ids that say where a record came from, for layers that leave its source out.
var idSources = []struct {
	re   *regexp.Regexp
	name string
}{
	{regexp.MustCompile(`^nhle-(\d+)$`), "nhle "},
	{regexp.MustCompile(`^hes-(lb\d+)$`), "hes "},
	{regexp.MustCompile(`^cadw-(\d+)$`), "cadw "},
	{regexp.MustCompile(`^op-(\d+)$`), "openplaques "},
	{regexp.MustCompile(`^osm-n(\d+)$`), "osm node "},
	{regexp.MustCompile(`^osm-w(\d+)$`), "osm way "},
	{regexp.MustCompile(`^osm-r(\d+)$`), "osm relation "},
	{regexp.MustCompile(`^wd-(q\d+)$`), "wikidata "},
}

var hostRE = regexp.MustCompile(`(?i)^[a-z0-9-]+(\.[a-z0-9-]+)+$`)

// sources are the records behind the place, each once. A Society record's number is in the Society's own credit.
func (p Place) sources() []Link {
	src := p.Src
	if src == "" {
		for _, s := range idSources {
			if m := s.re.FindStringSubmatch(p.ID); m != nil {
				src = s.name + strings.ToUpper(m[1])
			}
		}
	}
	if p.Wikidata != "" && !strings.Contains(src, p.Wikidata) {
		src += "; wikidata " + p.Wikidata
	}
	var out []Link
	seen := map[string]int{}
	for _, r := range sourceRules {
		for _, m := range r.re.FindAllStringSubmatch(src, -1) {
			id := strings.TrimSpace(m[1])
			l := Link{Text: webtext.Format(r.key, "id", strings.ReplaceAll(id, "/", ", "))}
			switch {
			case strings.HasSuffix(r.key, ".osm"):
				l.Href = fmt.Sprintf(r.href, strings.Replace(id, " ", "/", 1))
			case strings.HasSuffix(r.key, ".commons"):
				l.Href = fmt.Sprintf(r.href, url.PathEscape(strings.ReplaceAll(id, " ", "_")))
			case r.href != "":
				l.Href = fmt.Sprintf(r.href, id)
			}
			if seen[l.Text]++; seen[l.Text] == 1 {
				out = append(out, l)
			}
		}
	}
	if len(out) == 0 {
		for _, piece := range strings.Split(src, ";") {
			t := clean(strings.TrimSuffix(strings.TrimSpace(piece), " (official list)"))
			switch {
			case t == "hand":
				out = append(out, Link{Text: webtext.Get("card.src.hand")})
			case hostRE.MatchString(t):
				out = append(out, Link{Text: t})
			}
		}
	}
	for i, l := range out {
		if n := seen[l.Text]; n > 1 {
			out[i].Text = webtext.Format("card.src.repeat", "label", l.Text, "n", strconv.Itoa(n))
		}
	}
	return out
}

var geographRE = regexp.MustCompile(`^https://www\.geograph\.org\.uk/photo/\d+$`)

// geograph is the place's photo page on Geograph, when its record links to one.
func (p Place) geograph() string {
	if geographRE.MatchString(p.URL) {
		return p.URL
	}
	return ""
}
