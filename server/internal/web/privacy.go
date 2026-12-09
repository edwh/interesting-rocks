package web

import (
	_ "embed"
	"net/http"
	"strings"

	"interestingrocks/internal/webtext"
)

// notice is a generated copy of core/text/privacy.en-GB.md (node scripts/app/gen-server-privacy.mjs); a test fails
// when it is stale.
//
//go:embed privacy.en-GB.md
var notice string

// NoticeSource returns the embedded notice as written, placeholders and all.
func NoticeSource() string { return notice }

// NoticeValues are the owner's values the notice's placeholders take. An empty one is shown as a plain marker
// naming what is missing, in square brackets, so an unconfigured server is obvious and never shows a blank.
type NoticeValues struct {
	Owner     string // {owner}: OWNER_NAME
	Contact   string // {contact}: OWNER_CONTACT_EMAIL
	Mailer    string // {mailer}: the mail provider, named by the owner in MAIL_PROVIDER
	DeleteURL string // {delete_url}: PUBLIC_URL + /account/delete
	LogDays   string // {log_days}: days log lines are kept (14, design 10.1)
}

// Fill replaces the placeholders of text with the values, or with the markers when a value is empty.
func (v NoticeValues) Fill(text string) string {
	pairs := []struct{ name, value, marker string }{
		{"owner", v.Owner, "[OWNER_NAME]"},
		{"contact", v.Contact, "[OWNER_CONTACT_EMAIL]"},
		{"mailer", v.Mailer, "[MAIL_PROVIDER]"},
		{"delete_url", v.DeleteURL, "[PUBLIC_URL]/account/delete"},
		{"log_days", v.LogDays, "[LOG_DAYS]"},
	}
	args := make(map[string]string, len(pairs))
	for _, p := range pairs {
		val := strings.TrimSpace(p.value)
		if val == "" {
			val = p.marker
		}
		args[p.name] = val
	}
	// One pass over the notice (webtext.Fill), so a configured value holding "{contact}" is shown as written.
	return webtext.Fill(text, args)
}

// PrivacyPage answers GET /privacy: the notice with the values filled in. It is built once.
func PrivacyPage(v NoticeValues) http.HandlerFunc {
	_, blocks := parseNotice(v.Fill(notice))
	page := DocPage{Title: webtext.Get("page.privacy.title"), Blocks: blocks}
	return func(w http.ResponseWriter, r *http.Request) {
		RenderDoc(w, http.StatusOK, page)
	}
}
