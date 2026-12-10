package web

import (
	"os"
	"strings"
	"testing"
	"unicode"
	"unicode/utf8"

	"interestingrocks/internal/photo"
	"interestingrocks/internal/webtext"
)

func TestPhotoPageWords(t *testing.T) {
	t.Run("SV-PHOTO-24 the photo review pages take every word from the catalogue: counts by plural pair, the reject reasons are the app's photo.reason.* with a capital, report reasons and outcomes from page.review.photo.* [REQ-22]", func(t *testing.T) {
		handle := func(int64) string { return "abc123" }
		one := BuildPhotoPage(PhotoPageInput{Pending: 1, Handle: handle,
			Queue: []photo.Queued{{Item: photo.Item{Key: "k1", PlaceName: "Stone", State: "pending", Source: "camera"}, Outcome: "not_found"}}})
		if one.Counts != webtext.Get("page.review.photo.counts_one") || one.Counts != "1 photo waiting for review." {
			t.Errorf("counts for 1: %q", one.Counts)
		}
		if two := BuildPhotoPage(PhotoPageInput{Pending: 2, Handle: handle}); two.Counts != "2 photos waiting for review." {
			t.Errorf("counts for 2: %q", two.Counts)
		}
		c := one.Cards[0]
		if c.Alt != webtext.Format("page.review.photo.alt", "place", "Stone") {
			t.Errorf("alt %q", c.Alt)
		}
		if want := webtext.Format("page.review.photo.visit", "outcome", webtext.Get("page.review.photo.outcome.not_found")); !contains(c.Lines, want) {
			t.Errorf("no visit line %q in %q", want, c.Lines)
		}
		if c.Reasons[0].Label != webtext.Get("page.review.photo.no_reason") || len(c.Reasons) != 1+len(photo.RejectReasons) {
			t.Fatalf("reasons %+v", c.Reasons)
		}
		for i, r := range photo.RejectReasons {
			app := webtext.Get("photo.reason." + r) // the words the sender reads
			first, n := utf8.DecodeRuneInString(app)
			if got := c.Reasons[i+1]; got.Value != r || got.Label != string(unicode.ToUpper(first))+app[n:] {
				t.Errorf("reason %s: %+v, app's words %q", r, got, app)
			}
		}

		flags := BuildPhotoPage(PhotoPageInput{Flags: true, Handle: handle, Flagged: []photo.Flagged{
			{Item: photo.Item{Key: "k2", PlaceName: "Well", Source: "library"}, Devices: 2, Reasons: []string{"person", "wrong_place"}}}})
		if flags.Counts != "1 reported photo waiting for a decision." || flags.Empty != "" {
			t.Errorf("flag counts %q", flags.Counts)
		}
		want := webtext.Get("page.review.photo.flag.person") + ", " + webtext.Get("page.review.photo.flag.wrong_place")
		if !strings.Contains(strings.Join(flags.Cards[0].Lines, "\n"), want) {
			t.Errorf("flag reasons: %q", flags.Cards[0].Lines)
		}
		if none := BuildPhotoPage(PhotoPageInput{Flags: true, Handle: handle}); none.Empty != webtext.Get("page.review.photo.flag_empty") ||
			none.Counts != "0 reported photos waiting for a decision." {
			t.Errorf("no flags: %q %q", none.Empty, none.Counts)
		}
		for code, key := range map[string]string{"undone": "undone", photo.ErrCodeNotFound: "error.not_found", photo.ErrCodeNotPending: "error.not_pending",
			photo.ErrCodeBadDecision: "error.bad_decision", photo.ErrCodeBadReason: "error.bad_reason", photo.ErrCodeCannotUndo: "error.cannot_undo"} {
			if got := DonePhotoNotice(code); got != webtext.Get("page.review.photo."+key) {
				t.Errorf("%s: %q", code, got)
			}
		}
		if one.RecentBody != webtext.Get("page.review.photo.recent_body") {
			t.Errorf("recent body %q", one.RecentBody)
		}
	})

	t.Run("SV-PHOTO-24 no photo words are held as Go constants any more [REQ-22]", func(t *testing.T) {
		if _, err := os.Stat("photo_words.go"); err == nil {
			t.Fatal("photo_words.go still holds words")
		}
		src, _ := os.ReadFile("review_photos.go")
		for _, w := range []string{"waiting for review", "Choose a reason", "kept shown", "found it", "can be recognised"} {
			if strings.Contains(string(src), w) {
				t.Errorf("review_photos.go holds the words %q", w)
			}
		}
	})
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}
