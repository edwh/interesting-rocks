package api

import "interestingrocks/internal/web"

// The server's own pages that belong to no feature (api.md section 16): the home page and robots.txt. "/{$}"
// matches the root only, so every other unknown path stays 404.
func init() {
	RegisterFeature("pages", func(s *Server) []Route {
		return []Route{
			{Pattern: "GET /{$}", Who: Anyone, Page: true, Handler: web.HomePage},
			{Pattern: "GET /robots.txt", Who: Anyone, Page: true, Handler: web.RobotsTxt},
		}
	})
}
