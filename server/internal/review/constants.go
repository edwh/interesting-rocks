// Package review is the owner's review of report parts (api.md section 13, design server.md 8.1 and 8.2): the queue
// and its order, a decision per part with the corrections row it writes, undo before export, muting an author,
// the author handle, and the browser sessions of the review pages. It has no net/http in it.
package review

import "time"

// The queue (design 8.1).
const (
	// QueueWindow is how many parts the queue shows; waiting counts the rest.
	QueueWindow = 300
	// AgreeWithinM: another position proposal within this distance agrees.
	AgreeWithinM = 30
	// MaxDecisions is the most decisions in one request.
	MaxDecisions = 50
)

// Browser sessions of the review pages (design section 13).
const (
	SessionLife = 12 * time.Hour
	SessionIdle = 2 * time.Hour
	LinkTTL     = 15 * time.Minute
	// MailLinkTTL is the life of the sign-in link on the button of a review notice, and of one printed by the command
	// review-link: the owner may open it days later (decision I-93). The link of the sign-in form keeps LinkTTL.
	MailLinkTTL = 7 * 24 * time.Hour
)

// Landings are the only places a review link may go on to after signing in (its optional "to"); anything else goes
// to /review. Never a value taken from the request as it is (no open redirect).
var Landings = []string{"/review", "/review/data", "/review/photos", "/review/comments", "/review/places", "/review/flags", "/review/suggestions"}

// Landing returns to when it is exactly one of Landings, otherwise "/review".
func Landing(to string) string {
	for _, l := range Landings {
		if to == l {
			return l
		}
	}
	return "/review"
}

// kindOrder is the second sort key of the queue.
var kindOrder = map[string]int{"gone": 0, "position": 1, "access": 2, "detail": 3, "note": 4}
