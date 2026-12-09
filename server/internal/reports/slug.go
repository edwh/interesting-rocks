package reports

import (
	"regexp"
	"strings"
)

var nonSlug = regexp.MustCompile(`[^a-z0-9]+`)

// Slug folds a name the way scripts/build-layers.mjs makes a fallback id for a record with no source id:
// lower case, every run of other characters a hyphen, no hyphen at either end.
func Slug(name string) string {
	return strings.Trim(nonSlug.ReplaceAllString(strings.ToLower(name), "-"), "-")
}

// NameChangesID is true when a place's id is the slug of its name, so a changed name would change the id the
// build gives it (design server.md 8.4: such a name change is left out of the export).
func NameChangesID(placeID, name string) bool {
	return placeID == Slug(name)
}
