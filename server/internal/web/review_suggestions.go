package web

import (
	"html/template"
	"net/http"

	"interestingrocks/internal/suggestions"
	"interestingrocks/internal/webtext"
)

// The suggestions review page (api.md section 16, E25 as HTML): suggestions of one status, each with buttons that
// set another status. No script; the suggested address is shown as text and never as a link (it was never
// checked). Every word comes from webtext (page.review.suggestions.*).

// SuggestionCard is one suggestion as the page shows it.
type SuggestionCard struct {
	ID      string
	Item    string
	Name    string
	Lines   []string
	Buttons []ReviewButton
}

// SuggestionsPage is the whole page.
type SuggestionsPage struct {
	CSRF     string
	Notice   string
	Empty    string
	Statuses []ReviewOption
	Cards    []SuggestionCard
	NextURL  string
	T        map[string]string
	// PlacesTab is the New places tab while places are on ("" for none).
	PlacesTab string
	// CommentsTab is the Comments tab while comments are on ("" for none).
	CommentsTab string
}

var suggestionsTpl = template.Must(template.New("suggestions").Parse(`<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.T.title}}</title>
<style>
body{margin:0;padding:24px 16px;background:#fff;color:#1b1b1b;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:17px;line-height:1.5}
main{max-width:52rem;margin:0 auto}
h1{font-size:1.4rem;margin:0 0 1rem}
h2{font-size:1.15rem;margin:0 0 .5rem}
p{margin:0 0 .5rem}
.item{border:1px solid #c9ced4;border-radius:8px;padding:.75rem 1rem;margin:0 0 1rem;overflow-wrap:anywhere}
.notice{font-weight:600}
label{font-weight:600}
select{font:inherit;padding:.4rem;border:1px solid #6b737c;border-radius:6px}
.row{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem;align-items:center}
button{font:inherit;font-weight:600;color:#fff;background:#1d4f91;border:0;border-radius:8px;padding:.5rem 1rem;min-height:44px;cursor:pointer}
button.quiet{background:#5b636b}
button:focus-visible,a:focus-visible{outline:3px solid #1b1b1b;outline-offset:2px}
a{color:#1d4f91}
@media (prefers-color-scheme:dark){body{background:#14181d;color:#eef0f2}.item{border-color:#3a434c}button{background:#8fb8f0;color:#10151a}button.quiet{background:#a9b2bb}a{color:#8fb8f0}select{background:#1d232a;color:#eef0f2}}
</style>
</head>
<body>
<main>
<h1>{{.T.title}}</h1>
<p><a href="/review">{{.T.to_queue}}</a>{{if .PlacesTab}} · <a href="/review/places">{{.PlacesTab}}</a>{{end}}{{if .CommentsTab}} · <a href="/review/comments">{{.CommentsTab}}</a>{{end}}</p>
<form method="get" action="/review/suggestions" class="row">
<label for="status">{{.T.show}}</label>
<select id="status" name="status">{{range .Statuses}}<option value="{{.Value}}"{{if .Selected}} selected{{end}}>{{.Label}}</option>{{end}}</select>
<button type="submit" class="quiet">{{.T.show}}</button>
</form>
{{if .Notice}}<p class="notice" role="status">{{.Notice}}</p>{{end}}
{{if .Empty}}<p>{{.Empty}}</p>{{end}}
{{range .Cards}}<div class="item">
<h2>{{.Name}}</h2>
{{range .Lines}}<p>{{.}}</p>
{{end}}<form method="post" action="/review/suggestions" class="row">
<input type="hidden" name="csrf" value="{{$.CSRF}}">
<input type="hidden" name="id" value="{{.ID}}">
<input type="hidden" name="item" value="{{.Item}}">
{{range .Buttons}}<button type="submit" name="status" value="{{.Value}}">{{.Label}}</button>{{end}}
</form>
</div>
{{end}}{{if .NextURL}}<p><a href="{{.NextURL}}">{{.T.next}}</a></p>{{end}}
</main>
</body>
</html>
`))

func st(key string) string { return webtext.Get("page.review.suggestions." + key) }

// suggestionLines are the facts of one suggestion, each a sentence of the catalogue.
func suggestionLines(it suggestions.ReviewItem) []string {
	lines := []string{webtext.Format("page.review.suggestions.covers", "covers", it.Covers)}
	if it.URL != "" {
		lines = append(lines, webtext.Format("page.review.suggestions.url", "url", it.URL))
	}
	if it.Layer != "" {
		lines = append(lines, webtext.Format("page.review.suggestions.layer", "layer", it.Layer))
	}
	if it.Size != "" {
		lines = append(lines, webtext.Format("page.review.suggestions.size", "size", it.Size))
	}
	lines = append(lines, webtext.Format("page.review.suggestions.format", "format", it.Format, "licence", it.Licence))
	if it.Why != "" {
		lines = append(lines, webtext.Format("page.review.suggestions.why", "why", it.Why))
	}
	if it.IRunIt {
		lines = append(lines, st("runs_it"))
	}
	switch {
	case it.Author == "":
		lines = append(lines, st("gone"))
	case it.Contact != "":
		lines = append(lines, webtext.Format("page.review.suggestions.contact", "contact", it.Contact))
	default:
		lines = append(lines, st("no_contact"))
	}
	return append(lines, webtext.Format("page.review.suggestions.meta", "day", it.CreatedDay, "author", it.Author, "status", st("status."+it.Status)))
}

// BuildSuggestionsPage turns one page of suggestions into the page. done is "saved", "error" or "" (the result
// of the last form, from the redirect the server itself chose).
func BuildSuggestionsPage(items []suggestions.ReviewItem, status string, more bool, done, csrf string) SuggestionsPage {
	p := SuggestionsPage{CSRF: csrf, T: map[string]string{"title": st("title"), "to_queue": rt("to_queue"), "show": rt("show"), "next": rt("next")}}
	for _, s := range suggestions.Statuses {
		p.Statuses = append(p.Statuses, ReviewOption{Value: s, Label: st("status." + s), Selected: s == status})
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
		c := SuggestionCard{ID: it.ID, Item: it.Item, Name: it.Name, Lines: suggestionLines(it)}
		for _, s := range suggestions.SetStatuses {
			if s != it.Status {
				c.Buttons = append(c.Buttons, ReviewButton{Value: s, Label: st("set." + s)})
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
