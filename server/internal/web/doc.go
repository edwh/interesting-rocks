package web

import (
	"html/template"
	"net/http"
	"strings"
)

// Block is one piece of a document page: a heading, a paragraph or a list (exactly one is set).
type Block struct {
	Heading string
	Text    string
	Items   []string
}

// Link is a link to another page of this server (a path, never another host).
type Link struct{ Href, Text string }

// EmailForm is a form with one email field and a button.
type EmailForm struct {
	Action, Label, Button string
}

// DocPage is a page of headings, paragraphs and lists, optionally with an email form and links below.
type DocPage struct {
	Title  string
	Blocks []Block
	Email  *EmailForm
	Links  []Link
}

// docTpl shares the look of the frame's page template (the same colours and fonts' fallbacks) and adds headings,
// lists, an email field and links. No script, no image, no font, no remote resource.
var docTpl = template.Must(template.New("doc").Parse(`<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}}</title>
<style>
body{margin:0;padding:24px 16px;background:#fff;color:#1b1b1b;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:18px;line-height:1.5}
main{max-width:34rem;margin:0 auto}
h1{font-size:1.4rem;line-height:1.25;margin:0 0 1rem}
h2{font-size:1.15rem;line-height:1.3;margin:1.5rem 0 .5rem}
p,ul{margin:0 0 1rem}
li{margin:0 0 .5rem}
a{color:#1d4f91;font-weight:600}
label{display:block;font-weight:600;margin:0 0 .25rem}
input{font:inherit;width:100%;box-sizing:border-box;padding:.6rem .75rem;min-height:48px;border:2px solid #5c6670;border-radius:8px;margin:0 0 1rem;background:#fff;color:#1b1b1b}
button{font:inherit;font-weight:600;color:#fff;background:#1d4f91;border:0;border-radius:8px;padding:.75rem 1.25rem;min-height:48px;cursor:pointer}
button:focus-visible,input:focus-visible,a:focus-visible{outline:3px solid #1b1b1b;outline-offset:2px}
@media (prefers-color-scheme:dark){body{background:#14181d;color:#eef0f2}a{color:#8fb8f0}input{background:#1d232a;color:#eef0f2;border-color:#9aa4ae}button{background:#8fb8f0;color:#10151a}button:focus-visible,input:focus-visible,a:focus-visible{outline-color:#eef0f2}}
</style>
</head>
<body>
<main>
<h1>{{.Title}}</h1>
{{range .Blocks}}{{if .Heading}}<h2>{{.Heading}}</h2>
{{else if .Items}}<ul>
{{range .Items}}<li>{{.}}</li>
{{end}}</ul>
{{else}}<p>{{.Text}}</p>
{{end}}{{end}}{{with .Email}}<form method="post" action="{{.Action}}">
<label for="email">{{.Label}}</label>
<input id="email" type="email" name="email" autocomplete="email" required maxlength="254">
<button type="submit">{{.Button}}</button>
</form>
{{end}}{{range .Links}}<p><a href="{{.Href}}">{{.Text}}</a></p>
{{end}}</main>
</body>
</html>
`))

// RenderDoc writes a document page with the status. Like Render, it is never cached.
func RenderDoc(w http.ResponseWriter, status int, p DocPage) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = docTpl.Execute(w, p)
}

// parseNotice reads the small Markdown subset the privacy notice is written in: "# " is the title, "## " a
// heading, "- " starts a list item (indented lines continue it), any other line joins its paragraph, and a blank
// line ends a paragraph or list. Text is kept as text: the template escapes it.
func parseNotice(md string) (title string, blocks []Block) {
	var para []string
	var items []string
	flush := func() {
		if len(para) > 0 {
			blocks = append(blocks, Block{Text: strings.Join(para, " ")})
			para = nil
		}
		if len(items) > 0 {
			blocks = append(blocks, Block{Items: items})
			items = nil
		}
	}
	for _, raw := range strings.Split(strings.ReplaceAll(md, "\r\n", "\n"), "\n") {
		line := strings.TrimSpace(raw)
		switch {
		case line == "":
			flush()
		case strings.HasPrefix(line, "## "):
			flush()
			blocks = append(blocks, Block{Heading: strings.TrimSpace(line[3:])})
		case strings.HasPrefix(line, "# "):
			flush()
			title = strings.TrimSpace(line[2:])
		case strings.HasPrefix(line, "- "):
			if len(para) > 0 {
				flush()
			}
			items = append(items, strings.TrimSpace(line[2:]))
		case len(items) > 0 && raw != line && strings.HasPrefix(raw, " "):
			items[len(items)-1] += " " + line
		default:
			if len(items) > 0 {
				flush()
			}
			para = append(para, line)
		}
	}
	flush()
	return title, blocks
}
