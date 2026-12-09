package web

import (
	"net/http"

	"interestingrocks/internal/webtext"
)

// HomePage answers GET / (api.md section 16): what this server is, and links to the privacy notice and the
// deletion page.
func HomePage(w http.ResponseWriter, r *http.Request) {
	RenderDoc(w, http.StatusOK, DocPage{
		Title:  webtext.Get("page.home.title"),
		Blocks: []Block{{Text: webtext.Get("page.home.body")}},
		Links: []Link{
			{Href: "/privacy", Text: webtext.Get("page.home.privacy")},
			{Href: "/account/delete", Text: webtext.Get("page.home.delete")},
		},
	})
}

// Robots is the text of /robots.txt: no robot is asked in.
const Robots = "User-agent: *\nDisallow: /\n"

// RobotsTxt answers GET /robots.txt.
func RobotsTxt(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write([]byte(Robots))
	}
}
