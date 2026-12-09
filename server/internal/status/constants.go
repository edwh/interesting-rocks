// Package status is the community status of a place (api.md section 9, design server.md section 7): the pure
// roll-up Compute, Recompute and its triggers over the store, and the reads behind E15 and E16. Only numbers and
// dates are public; nothing in a record names a person.
package status

import "time"

// The roll-up constants (design server.md 7.1). No other file of this package holds one of these values;
// TestRollup_ConstantsInOneFile checks it.
const (
	// MinAccountAge is how old an account must be before its reports count. decisions.md I-08 sets it to 0 so the
	// owner sees a first report roll up at once; 48 hours is the suggested value once strangers use the service.
	MinAccountAge = 0 * time.Hour
	// LogWindowMonths: found and not-found logs older than this do not count.
	LogWindowMonths = 24
	// AttributeWindowDays: condition, needs and access come from reports no older than this.
	AttributeWindowDays = 365
	// MayBeGoneNotFound: people whose latest log is "could not find it", later than the latest find.
	MayBeGoneNotFound = 3
	// MayBeGoneGoneFlags: people whose latest log marks it gone, later than the latest find.
	MayBeGoneGoneFlags = 2
	// RemovedKeptFor is how long a removal marker stays for clients that sync changes (api.md 9.2: 400 days).
	RemovedKeptFor = 400 * 24 * time.Hour
)

// CountingBands are the presence bands whose reports count.
var CountingBands = []string{"at", "near"}

// ConditionOrder runs from best to worst; a tie goes to the worse.
var ConditionOrder = []string{"good", "fair", "poor", "very_poor"}
