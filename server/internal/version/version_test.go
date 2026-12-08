package version

import (
	"os"
	"strings"
	"testing"
)

// The embedded copy must match the root VERSION file (make sync-version refreshes it).
func TestMatchesRootVersionFile(t *testing.T) {
	b, err := os.ReadFile("../../../VERSION")
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(b)) != Version() {
		t.Fatalf("root VERSION %q, embedded %q: run make sync-version", strings.TrimSpace(string(b)), Version())
	}
}
