package web

import (
	"testing"

	"interestingrocks/internal/places"
)

func TestDonePlaceNotice(t *testing.T) {
	t.Run("SV-PLACE-NOTICE-01 every result a place decision can end with has its own sentence; anything else has none", func(t *testing.T) {
		byText := map[string]string{}
		for _, code := range DonePlaceCodes {
			got := DonePlaceNotice(code) // a key missing from the catalogue panics
			if got == "" {
				t.Errorf("%s: no sentence", code)
				continue
			}
			// Not found and no longer pending mean the same to the reviewer: someone else has dealt with it.
			if other, ok := byText[got]; ok && !(code == places.ErrCodeNotPending && other == places.ErrCodeNotFound) {
				t.Errorf("%s and %s share the sentence %q", code, other, got)
			}
			byText[got] = code
		}
		if DonePlaceNotice(places.ErrCodeNotFound) != DonePlaceNotice(places.ErrCodeNotPending) {
			t.Error("not found and not pending should read the same")
		}
		for _, code := range []string{"", "nonsense", "<script>"} {
			if got := DonePlaceNotice(code); got != "" {
				t.Errorf("%q: %q", code, got)
			}
		}
	})

	t.Run("SV-PLACE-NOTICE-02 the page shows the notice for the result in its address", func(t *testing.T) {
		if p := BuildPlacePage(PlacePageInput{Done: "saved"}); p.Notice != DonePlaceNotice("saved") || p.Notice == "" {
			t.Errorf("notice %q", p.Notice)
		}
		if p := BuildPlacePage(PlacePageInput{Done: "nonsense"}); p.Notice != "" {
			t.Errorf("unknown result shows %q", p.Notice)
		}
	})
}
