package web

import (
	"context"
	"errors"
	"net/http"

	"interestingrocks/internal/privacy"
	"interestingrocks/internal/webtext"
)

// The account deletion pages (api.md section 16): a form for the address, a neutral answer, and the confirmation
// page opened from the emailed link. They work without the app.

// DeleteFormPage answers GET /account/delete: what deletion does, and a field for the account's address.
func DeleteFormPage(w http.ResponseWriter, r *http.Request) {
	RenderDoc(w, http.StatusOK, DocPage{
		Title:  webtext.Get("page.delete.title"),
		Blocks: []Block{{Text: webtext.Get("page.delete.body")}},
		Email:  &EmailForm{Action: "/account/delete", Label: webtext.Get("page.delete.email"), Button: webtext.Get("page.delete.send")},
		Links:  []Link{{Href: "/privacy", Text: webtext.Get("page.home.privacy")}},
	})
}

// AskFunc is handed the address typed in the deletion form, after the answer has been written. It decides alone,
// and silently, whether a mail goes: the person sees the same answer either way. It must return at once and do
// its work elsewhere (the server hands it to the mail queue's worker), because the answer only ends when the
// handler returns (SD-9).
type AskFunc func(ctx context.Context, email string)

// DeleteFormPost answers POST /account/delete (field email): always the same page, written and flushed before
// ask runs, so neither the words nor the timing say whether the address has an account.
func DeleteFormPost(ask AskFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			var tooBig *http.MaxBytesError
			if errors.As(err, &tooBig) {
				w.WriteHeader(http.StatusRequestEntityTooLarge)
				return
			}
		}
		email := r.PostForm.Get("email")
		RenderDoc(w, http.StatusOK, DocPage{
			Title:  webtext.Get("page.delete.title"),
			Blocks: []Block{{Text: webtext.Get("page.delete.neutral")}},
		})
		_ = http.NewResponseController(w).Flush()
		ask(r.Context(), email)
	}
}

// DeleteConfirmPage answers GET and HEAD /account/delete/confirm?t=<link>: a button that posts the link. It never
// looks the link up and changes nothing, so a mail scanner that opens it deletes nothing.
func DeleteConfirmPage(w http.ResponseWriter, r *http.Request) {
	t := r.URL.Query().Get("t")
	if t == "" || len(t) > MaxLinkLen {
		Render(w, http.StatusOK, Page{Title: webtext.Get("page.delete.title"), Paragraphs: []string{webtext.Get("page.delete.failed")}})
		return
	}
	Render(w, http.StatusOK, Page{
		Title:      webtext.Get("page.delete.confirm_title"),
		Paragraphs: []string{webtext.Get("page.delete.body")},
		Form:       &Form{Action: "/account/delete/confirm", Fields: []Field{{Name: "t", Value: t}}, Button: webtext.Get("page.delete.confirm_button")},
	})
}

// ConfirmFunc deletes the account a link was made for; privacy.ErrLinkInvalid means unknown, expired or used.
type ConfirmFunc func(ctx context.Context, link string) error

// DeleteConfirmPost answers POST /account/delete/confirm (field t): it deletes as E21 does. Done is a page saying
// so; every refusal is the same 400 page; a failure is a 500 page that does not claim the deletion happened.
func DeleteConfirmPost(confirm ConfirmFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		failed := func(status int) {
			Render(w, status, Page{Title: webtext.Get("page.delete.title"), Paragraphs: []string{webtext.Get("page.delete.failed")}})
		}
		if err := r.ParseForm(); err != nil {
			var tooBig *http.MaxBytesError
			if errors.As(err, &tooBig) {
				w.WriteHeader(http.StatusRequestEntityTooLarge)
				return
			}
			failed(http.StatusBadRequest)
			return
		}
		err := confirm(r.Context(), r.PostForm.Get("t"))
		switch {
		case err == nil:
			Render(w, http.StatusOK, Page{Title: webtext.Get("page.delete.title"), Paragraphs: []string{webtext.Get("page.delete.done")}})
		case errors.Is(err, privacy.ErrLinkInvalid):
			failed(http.StatusBadRequest)
		default:
			failed(http.StatusInternalServerError)
		}
	}
}
