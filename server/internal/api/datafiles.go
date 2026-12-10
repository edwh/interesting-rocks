package api

import (
	"errors"
	"net/http"

	"interestingrocks/internal/datafiles"
)

func init() {
	RegisterLimiter("data_ip", fixed(20, 20.0/60))
	RegisterFeature("datafiles", func(s *Server) []Route {
		files := datafiles.New(s.Cfg.DataDir, s.Cfg.MaxDownloads)
		links, haveLinks := datafiles.AssetLinks(s.Cfg.AppID, s.Cfg.AssetlinksPrints, s.Cfg.AssetlinksDebug)
		apple, haveApple := datafiles.AppleAppSiteAssociation(s.Cfg.AppleTeamID, s.Cfg.AppID)
		return []Route{
			// E26. The in-flight cap and the handler deadline of the pipeline do not apply under /data/.
			{Pattern: "GET /data/{file}", Who: Anyone, Limits: []Limit{{"data_ip", ByIP}}, Handler: func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Access-Control-Allow-Origin", "*")
				key, _ := s.clientKey(r) // at most datafiles.PerClient downloads per address (SD-4)
				err := files.ServeFor(w, r, r.PathValue("file"), key)
				switch {
				case err == nil:
				case errors.Is(err, datafiles.ErrNotFound):
					s.WriteError(w, r, NotFound())
				case errors.Is(err, datafiles.ErrBusy):
					s.WriteError(w, r, &Error{Status: http.StatusServiceUnavailable, Code: CodeBusy, Message: "Too many downloads at once. Try again in a moment.", RetryAfterS: 30})
				default:
					s.WriteError(w, r, err)
				}
			}},
			// E27.
			{Pattern: "GET /.well-known/assetlinks.json", Who: Anyone, Handler: func(w http.ResponseWriter, r *http.Request) {
				if !haveLinks {
					s.WriteError(w, r, NotFound())
					return
				}
				w.Header().Set("Content-Type", "application/json")
				w.Header().Set("Cache-Control", "public, max-age=3600")
				w.WriteHeader(http.StatusOK)
				if r.Method != http.MethodHead {
					_, _ = w.Write(links)
				}
			}},
			// E28. The file an iPhone or iPad reads: no file extension, and it must be JSON with no redirect.
			{Pattern: "GET /.well-known/apple-app-site-association", Who: Anyone, Handler: func(w http.ResponseWriter, r *http.Request) {
				if !haveApple {
					s.WriteError(w, r, NotFound())
					return
				}
				w.Header().Set("Content-Type", "application/json")
				w.Header().Set("Cache-Control", "public, max-age=3600")
				w.WriteHeader(http.StatusOK)
				if r.Method != http.MethodHead {
					_, _ = w.Write(apple)
				}
			}},
		}
	})
}
