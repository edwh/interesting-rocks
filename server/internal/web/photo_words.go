package web

// Words the photo review pages need that the text catalogue (docs/app/design/ux.md, appendix) does not hold yet.
// They are held here as constants, each named for the catalogue key it should become, until the words step enters
// them in ux.md and gen-server-text.mjs carries them into webtext; then each use turns into rt(...) and this file
// goes. Listed for the lead session in the final message of photos.md build steps 3 and 4.
const (
	// page.review.photo.counts
	wordPhotoCounts = "{n} photos waiting for review."
	// page.review.photo.flag_counts
	wordFlagCounts = "{n} reported photos waiting for a decision."
	// page.review.photo.flag_empty
	wordFlagEmpty = "No reported photos are waiting."
	// page.review.photo.alt
	wordPhotoAlt = "The photo sent for {place}"
	// page.review.photo.kind (the kind of a line in "Your recent decisions")
	wordPhotoKind = "Photo"
	// page.review.photo.decision.kept
	wordDecisionKept = "kept shown"
	// page.review.photo.recent_body
	wordPhotoRecentBody = "An accept or a keep can be undone for 24 hours. A photo not used or taken down cannot: its files are gone."
	// page.review.photo.undone
	wordPhotoUndone = "Undone."
	// page.review.photo.error.not_found
	wordPhotoErrNotFound = "That photo is no longer here. Its sender may have removed it or deleted their account."
	// page.review.photo.error.not_pending
	wordPhotoErrNotPending = "That photo was already decided, or was removed by its sender."
	// page.review.photo.error.bad_decision
	wordPhotoErrBadDecision = "That choice does not fit this photo."
	// page.review.photo.error.bad_reason
	wordPhotoErrBadReason = "Choose why the photo is not used, then press the button again."
	// page.review.photo.error.cannot_undo
	wordPhotoErrCannotUndo = "That decision can no longer be undone: only an accept or a keep can, for 24 hours."
	// page.review.photo.no_reason (the empty first choice of the reject list)
	wordPhotoNoReason = "Choose a reason"
)

// wordRejectReason are the reasons a photo is not used, as the reviewer chooses them (page.review.photo.reason.*).
// The words are the app's own photo.reason.* (what the sender reads), with a capital letter.
var wordRejectReason = map[string]string{
	"blurry":      "It is too dark or blurred to show the place",
	"other_place": "It does not show this place",
	"people":      "People can be recognised in it",
	"private":     "It shows something private, such as a home or a number plate",
	"rules":       "It breaks the photo rules",
	"copy":        "It may be someone else's photo",
	"duplicate":   "The place already has photos like it",
}

// wordFlagReason are the reasons of a report of a photo as the reviewer reads them (page.review.photo.flag.*),
// shortened from the app's photo_flag.* (what the reporter chose).
var wordFlagReason = map[string]string{
	"person":      "a person can be recognised",
	"offensive":   "offensive or unpleasant",
	"unlawful":    "may be unlawful",
	"private":     "something private",
	"copy":        "someone else's photo",
	"wrong_place": "not this place",
	"other":       "something else",
}

// wordOutcome are the outcomes of a visit log (page.review.photo.outcome.*), for page.review.photo.visit.
var wordOutcome = map[string]string{
	"found":      "found it",
	"not_found":  "did not find it",
	"not_looked": "did not look for it",
}
