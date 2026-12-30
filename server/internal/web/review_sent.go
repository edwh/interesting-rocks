package web

import (
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"interestingrocks/internal/placecheck"
	"interestingrocks/internal/webtext"
)

// SentCard is one photo or comment, on its own page and on its visit's card of the reports page.
type SentCard struct {
	Key, Author string
	Seen        int64 // the newest report of it the card shows
	Head        PlaceHead
	Pop         *PlacePop // the place's page on our site, nil when it has none
	By          By
	Warnings    []string // what the phone sent about the place that differs from our data (decision I-80)
	Notices     []string // what is out of the ordinary: it was reported, is hidden, or its text holds an address
	Place       []Fact   // the details: of the place, then of the thing itself and its sender
	Facts       []Fact
	Text        string // a comment's
	ImageURL    string // a photo's
	Alt         string
	W, H        int
	Buttons     []ReviewButton // the first keeps it, the second does not
	Reasons     []ReviewOption // the choices of the second; none for one that was reported

	Action, CSRF, Back, MuteBack string // where its forms go

	meta, place, day string // what a visit's card compares with its own line (decision I-90)
	flagged          bool   // the server's checks found a web or email address or a phone number in the text
}

// visit is the card of a visit that this is the first thing of.
func (c SentCard) visit(user int64) ReviewGroup {
	return ReviewGroup{Head: c.Head, Facts: c.Place, ref: c.Place[0].Value, Warnings: c.Warnings, Author: c.Author, Pop: c.Pop,
		user: user, day: c.day, author: c.Author, placeName: c.place}
}

// sentCard is the start of a card: the place as our own data has it, with a warning where the phone's differs (decision
// I-80): the thing is published on the place id, so the reviewer judges it by that place.
func sentCard(sent placecheck.Sent, key, author, on, day string, places *placecheck.Checker) SentCard {
	pl := places.Check(sent)
	return SentCard{Key: key, Author: author, Head: placeHead(pl.Name, pl.Layer, &pl), Pop: placePop(pl, "see-"+key), Warnings: PlaceWarnings(pl),
		By: By{Author: author, On: on, Day: dayWords(day)}, Place: []Fact{{rt("fact.place"), sent.ID}}, place: pl.Name, day: day}
}

// Details are all the facts, those of the place first.
func (c SentCard) Details() []Fact { return append(slices.Clone(c.Place), c.Facts...) }

// by adds what is known of the sender, on the pages that ask.
func (c *SentCard) by(of func(int64) Sender, user int64) {
	if of != nil {
		s := of(user)
		c.By.You, c.Facts = s.You, append(c.Facts, s.facts()...)
	}
}

// reported says what people said of a thing they reported. of is photo or comment, for the words.
func (c *SentCard) reported(hidden bool, count int, reasons, notes []string, of string) {
	c.By.Live = &Pill{"on", "eye", rt("live.pill_shown"), rt("live.shown")}
	if hidden {
		c.By.Live = hiddenPill()
		c.By.Live.Title = rt(of + ".hidden")
	}
	words := make([]string, len(reasons))
	for i, r := range reasons {
		words[i] = rt(of + ".flag." + r)
	}
	c.Notices = append(c.Notices, webtext.Format("page.review."+of+".flag_meta", "count", strconv.Itoa(count), "reasons", strings.Join(words, ", ")))
	for _, n := range notes {
		c.Notices = append(c.Notices, webtext.Format("page.review."+of+".flag_note", "note", n))
	}
}

// SentPage is a page of photos or of comments, those that wait or those people reported.
type SentPage struct {
	CSRF, Back                   string // Back is where a form returns to
	Title, Notice, Counts, Empty string
	Space, SpaceLow              string // photos only
	Tabs                         []ReviewTab
	SubTabs                      []SubTab
	CheckHead                    string
	Check                        []string // the checklist, for those that wait
	Cards                        []SentCard
	NextURL                      string
	Recent                       UndoList
}

func reasonOption(key string) string { // the app's own words, as the sender reads them, with a capital letter
	w := webtext.Get(key)
	first, n := utf8.DecodeRuneInString(w)
	return string(unicode.ToUpper(first)) + w[n:]
}

var sentTpl = reviewTemplate("sent", `{{template "start" .Title}}{{template "tabs" .Tabs}}{{with .SubTabs}}{{template "subtabs" .}}{{end}}{{if .Notice}}<p class="notice" role="status">{{.Notice}}</p>
{{end}}{{if .SpaceLow}}<p class="notice">{{.SpaceLow}}</p>
{{end}}{{if .Empty}}<p>{{.Empty}}</p>
{{else}}<p class="small">{{.Counts}}</p>
{{end}}{{if .Cards}}{{if .Check}}<details class="check"><summary>{{.CheckHead}}</summary><ul>{{range .Check}}<li>{{.}}</li>{{end}}</ul></details>
{{end}}{{end}}{{range .Cards}}<div class="visit">
{{template "top" .}}{{template "by" .By}}{{template "notices" .Warnings}}{{template "notices" .Notices}}{{if .ImageURL}}<a class="photo" href="{{.ImageURL}}"><img src="{{.ImageURL}}" alt="{{.Alt}}" width="{{.W}}" height="{{.H}}" loading="lazy"></a>
{{else}}<p class="text" dir="auto">{{.Text}}</p>
{{end}}<form method="post" action="{{.Action}}" class="act">
<input type="hidden" name="csrf" value="{{.CSRF}}">
<input type="hidden" name="back" value="{{.Back}}">
<input type="hidden" name="key" value="{{.Key}}">{{if .Seen}}
<input type="hidden" name="seen" value="{{.Seen}}">{{end}}
{{with index .Buttons 0}}<button type="submit" name="decision" value="{{.Value}}">{{icon "check"}}{{.Label}}</button>{{end}}
{{if .Reasons}}<div class="refuse"><label for="r-{{.Key}}" class="hide">{{rt "photo.reason"}}</label>
<select id="r-{{.Key}}" name="reason">{{range .Reasons}}<option value="{{.Value}}"{{if .Selected}} selected{{end}}>{{.Label}}</option>{{end}}</select>
{{with index .Buttons 1}}<button type="submit" name="decision" value="{{.Value}}" class="no">{{icon "cross"}}{{.Label}}</button>{{end}}</div>
{{else}}{{with index .Buttons 1}}<button type="submit" name="decision" value="{{.Value}}" class="no">{{icon "cross"}}{{.Label}}</button>{{end}}
{{end}}</form>
<details class="more"><summary>{{rt "visit.details"}}</summary>
{{template "facts" .Details}}<form method="post" action="/review/mute">
<input type="hidden" name="csrf" value="{{.CSRF}}">
<input type="hidden" name="back" value="{{.MuteBack}}">
<input type="hidden" name="author" value="{{.Author}}">
<button type="submit" class="quiet">{{icon "mute"}}{{rt "mute"}}</button>
</form>
</details>
</div>
{{end}}{{if .NextURL}}<p><a href="{{.NextURL}}">{{rt "next"}}</a></p>
{{end}}{{template "undo" .Recent}}{{with .Space}}<p class="small">{{.}}</p>
{{end}}{{template "end" .CSRF}}`)

// RenderSentPage writes a page of photos (images from this server) or of comments (none), with our own place pages in the
// pop-ups.
func RenderSentPage(w http.ResponseWriter, p SentPage, policy string) {
	w.Header().Set("Content-Security-Policy", policy)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_ = sentTpl.Execute(w, p)
}
