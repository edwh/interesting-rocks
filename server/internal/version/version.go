// Package version holds the app version, taken from the root VERSION file at build time.
package version

import (
	_ "embed"
	"strings"
)

//go:embed VERSION
var raw string

// Version returns the version, for example "0.1.0".
func Version() string { return strings.TrimSpace(raw) }
