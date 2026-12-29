// Package web renders the pages the server shows to people in a browser: the sign-in approval page and the shared
// pieces other pages (account deletion, review) are built from. Pages are server rendered with html/template, no
// script, no image, no font, no remote resource; one inline stylesheet. Every word comes from package webtext.
//
// The security headers of a page (Content-Security-Policy and the rest) are added by the api pipeline to every
// path outside /v1, /data and /.well-known, so a page written here or elsewhere gets them without asking.
package web

import (
	"context"
	"errors"
	"html/template"
	"net/http"

	"interestingrocks/internal/auth"
	"interestingrocks/internal/webtext"
)

// Field is a hidden form field.
type Field struct{ Name, Value string }

// Code is a box for typing a short number into, with its label.
type Code struct{ Name, Label string }

// Form is a single-button form that POSTs to Action.
type Form struct {
	Action string
	Fields []Field
	Code   *Code
	Button string
}

// Page is what Render shows: a title (also the heading), paragraphs, and optionally one form.
type Page struct {
	Title      string
	Paragraphs []string
	Form       *Form
	// Error is said above the paragraphs, for a form that came back.
	Error string
	// After is said under the form.
	After []string
}

var tpl = template.Must(template.New("page").Parse(`<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}}</title>
<style>
body{margin:0;padding:24px 16px;background:#fff;color:#1b1b1b;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:18px;line-height:1.5}
main{max-width:34rem;margin:0 auto}
h1{font-size:1.4rem;line-height:1.25;margin:0 0 1rem}
p{margin:0 0 1rem}
label{display:block;margin:0 0 .5rem;font-weight:600}
input.code{display:block;box-sizing:border-box;width:9rem;min-height:56px;margin:0 0 1rem;padding:.25rem .75rem;font:inherit;font-size:1.6rem;letter-spacing:.3em;color:inherit;background:transparent;border:2px solid #6b7480;border-radius:8px}
.error{padding:.5rem .75rem;border-left:4px solid #b3261e;font-weight:600}
form{margin:0 0 1.5rem}
button{font:inherit;font-weight:600;color:#fff;background:#1d4f91;border:0;border-radius:8px;padding:.75rem 1.25rem;min-height:48px;cursor:pointer}
button:focus-visible,input:focus-visible{outline:3px solid #1b1b1b;outline-offset:2px}
@media (prefers-color-scheme:dark){body{background:#14181d;color:#eef0f2}button{background:#8fb8f0;color:#10151a}button:focus-visible,input:focus-visible{outline-color:#eef0f2}input.code{border-color:#98a2ad}.error{border-color:#f2b8b5}}
</style>
</head>
<body>
<main>
<h1>{{.Title}}</h1>
{{with .Error}}<p class="error" role="alert">{{.}}</p>
{{end}}{{range .Paragraphs}}<p>{{.}}</p>
{{end}}{{with .Form}}<form method="post" action="{{.Action}}">
{{range .Fields}}<input type="hidden" name="{{.Name}}" value="{{.Value}}">
{{end}}{{with .Code}}<label for="code">{{.Label}}</label>
<input class="code" id="code" name="{{.Name}}" type="text" inputmode="numeric" autocomplete="off" maxlength="12" required>
{{end}}<button type="submit">{{.Button}}</button>
</form>
{{end}}{{range .After}}<p>{{.}}</p>
{{end}}</main>
</body>
</html>
`))

// Render writes a page with the status. Pages that hold a token are never cached.
func Render(w http.ResponseWriter, status int, p Page) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = tpl.Execute(w, p)
}

// MaxLinkLen is the longest sign-in link the page will carry in its form; a real one is 43 characters.
const MaxLinkLen = 512

// SignInPage answers GET and HEAD /signin?t=<link>. It changes nothing, whatever t is (D-API-13): it never looks
// the link up, so a mail scanner that opens it approves nothing and learns nothing. With no t it says the link is
// incomplete.
func SignInPage(w http.ResponseWriter, r *http.Request) {
	t := r.URL.Query().Get("t")
	if t == "" || len(t) > MaxLinkLen {
		Render(w, http.StatusOK, Page{Title: webtext.Get("page.signin.title"), Paragraphs: []string{webtext.Get("page.signin.incomplete")}})
		return
	}
	Render(w, http.StatusOK, signInForm(t, ""))
}

// signInForm asks for the code on the screen of the phone that asked (I-78), and tells a person who did not ask to stop.
func signInForm(t, errText string) Page {
	return Page{
		Title:      webtext.Get("page.signin.title"),
		Error:      errText,
		Paragraphs: []string{webtext.Get("page.signin.body")},
		Form: &Form{Action: "/signin", Fields: []Field{{Name: "t", Value: t}}, Button: webtext.Get("page.signin.button"),
			Code: &Code{Name: "code", Label: webtext.Get("page.signin.code")}},
		After: []string{webtext.Get("page.signin.unasked"), webtext.Get("page.signin.no_code")},
	}
}

// ApproveFunc approves a link with the code that was typed; auth.ErrLinkInvalid means "unknown, expired, withdrawn or
// used", auth.ErrOtherDevice that the code is missing and auth.ErrWrongCode that it is not the right one.
type ApproveFunc func(ctx context.Context, link, code string) error

// SignInPost answers POST /signin (form fields t and code): it approves as E06 does. Success is a page saying so; a
// missing or wrong code gives the form again; every other refusal is the same 400 page; a failure while completing is a
// 500 page that does not claim success, and the same link can be tried again.
func SignInPost(approve ApproveFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			var tooBig *http.MaxBytesError
			if errors.As(err, &tooBig) {
				w.WriteHeader(http.StatusRequestEntityTooLarge)
				return
			}
			signInFailed(w, http.StatusBadRequest)
			return
		}
		t := r.PostForm.Get("t")
		err := approve(r.Context(), t, r.PostForm.Get("code"))
		switch {
		case errors.Is(err, auth.ErrOtherDevice):
			Render(w, http.StatusBadRequest, signInForm(t, webtext.Get("page.signin.code_missing")))
		case errors.Is(err, auth.ErrWrongCode):
			Render(w, http.StatusBadRequest, signInForm(t, webtext.Get("page.signin.code_wrong")))
		case err == nil:
			Render(w, http.StatusOK, Page{Title: webtext.Get("page.signin.title"), Paragraphs: []string{webtext.Get("page.signin.done")}})
		case errors.Is(err, auth.ErrLinkInvalid):
			signInFailed(w, http.StatusBadRequest)
		default:
			signInFailed(w, http.StatusInternalServerError)
		}
	}
}

func signInFailed(w http.ResponseWriter, status int) {
	Render(w, status, Page{Title: webtext.Get("page.signin.title"), Paragraphs: []string{webtext.Get("page.signin.failed")}})
}
