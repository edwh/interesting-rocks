package web

import (
	"net/http"

	"interestingrocks/internal/suggestions"
	"interestingrocks/internal/webtext"
)

// The suggestions review page (api.md section 16, E25 as HTML): suggestions of one status, each with buttons that
// set another status. No script; the suggested address is shown as text and never as a link (it was never
// checked). Every word comes from webtext (page.review.suggestions.*).

// SuggestionCard is one suggestion as the page shows it.
type SuggestionCard struct {
	ID, Item, Name, Why string
	By                  By
	RunsIt              bool
	Facts               []Fact
	Buttons             []SuggestionButton
}

// SuggestionButton is one that sets another status.
type SuggestionButton struct{ Value, Label, Icon, Class string }

// SuggestionsPage is the whole page.
type SuggestionsPage struct {
	CSRF, Title, Notice, Empty string
	Tabs                       []ReviewTab
	SubTabs                    []SubTab // one for each status
	Cards                      []SuggestionCard
	NextURL                    string
}

var suggestionsTpl = reviewTemplate("suggestions", `{{template "start" .Title}}{{template "tabs" .Tabs}}{{template "subtabs" .SubTabs}}{{if .Notice}}<p class="notice" role="status">{{.Notice}}</p>
{{end}}{{if .Empty}}<p>{{.Empty}}</p>
{{end}}{{range .Cards}}<div class="visit">
<div class="top"><div><h2>{{icon "book"}} {{.Name}}</h2></div></div>
{{template "by" .By}}{{with .Why}}<p class="text" dir="auto">{{.}}</p>
{{end}}{{if .RunsIt}}<p class="kind">{{icon "check"}} {{rt "suggestions.runs_it"}}</p>
{{end}}{{template "facts" .Facts}}<form method="post" action="/review/suggestions" class="row main">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="id" value="{{.ID}}">
<input type="hidden" name="item" value="{{.Item}}">
{{range .Buttons}}<button type="submit" name="status" value="{{.Value}}"{{with .Class}} class="{{.}}"{{end}}>{{with .Icon}}{{icon .}}{{end}}{{.Label}}</button>{{end}}
</form>
</div>
{{end}}{{if .NextURL}}<p><a href="{{.NextURL}}">{{rt "next"}}</a></p>
{{end}}{{template "end" .CSRF}}`)

func st(key string) string { return webtext.Get("page.review.suggestions." + key) }

// suggestionFacts are the facts of one suggestion, those that were given.
func suggestionFacts(it suggestions.ReviewItem) []Fact {
	contact := it.Contact
	switch {
	case it.Author == "":
		contact = st("gone")
	case contact == "":
		contact = st("no_contact")
	}
	var facts []Fact
	for _, f := range []Fact{{"covers", it.Covers}, {"url", it.URL}, {"licence", it.Licence}, {"format", it.Format}, {"size", it.Size}, {"layer", it.Layer}, {"contact", contact}} {
		if f.Value != "" {
			facts = append(facts, Fact{st(f.Label), f.Value})
		}
	}
	return facts
}

// suggestionButtons are how the buttons look: taking one up stands out.
var suggestionButtons = map[string]SuggestionButton{"accepted": {Icon: "check"}, "declined": {Icon: "cross", Class: "no"}}

// BuildSuggestionsPage turns one page of suggestions into the page. done is "saved", "error" or "" (the result
// of the last form, from the redirect the server itself chose).
func BuildSuggestionsPage(items []suggestions.ReviewItem, status string, more bool, done, csrf string) SuggestionsPage {
	p := SuggestionsPage{CSRF: csrf, Title: st("title")}
	for _, s := range suggestions.Statuses {
		p.SubTabs = append(p.SubTabs, SubTab{"/review/suggestions?status=" + s, st("status." + s), s == status})
	}
	switch done {
	case "saved":
		p.Notice = rt("saved")
	case "error":
		p.Notice = st("error")
	}
	if len(items) == 0 {
		p.Empty = st("empty")
	}
	for _, it := range items {
		c := SuggestionCard{ID: it.ID, Item: it.Item, Name: it.Name, Why: it.Why, RunsIt: it.IRunIt, Facts: suggestionFacts(it),
			By: By{Author: it.Author, On: rt("fact.sent"), Day: dayWords(it.CreatedDay)}}
		for _, s := range suggestions.SetStatuses {
			if s != it.Status {
				b, main := suggestionButtons[s]
				if !main {
					b.Class = "quiet"
				}
				b.Value, b.Label = s, st("set."+s)
				c.Buttons = append(c.Buttons, b)
			}
		}
		p.Cards = append(p.Cards, c)
	}
	if more && len(items) > 0 {
		p.NextURL = "/review/suggestions?status=" + status + "&cursor=" + items[len(items)-1].Item // after the last one shown
	}
	return p
}

// RenderSuggestions writes the suggestions page.
func RenderSuggestions(w http.ResponseWriter, p SuggestionsPage) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_ = suggestionsTpl.Execute(w, p)
}
