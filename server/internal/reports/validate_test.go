package reports

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/testutil/fixtures"
)

// fixtureNow is the instant every report fixture is judged at (core/fixtures/reports/README.md).
var fixtureNow = time.UnixMilli(1796731200000).UTC()

func listFixtures(t *testing.T, dir string, suffix string) []string {
	t.Helper()
	entries, err := os.ReadDir(filepath.Join(fixtures.Root(t), "reports", dir))
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, e := range entries {
		n := e.Name()
		if strings.HasSuffix(n, suffix) && !strings.HasSuffix(n, ".canonical.json") {
			out = append(out, n)
		}
	}
	sort.Strings(out)
	return out
}

func TestValidate(t *testing.T) {
	t.Run("SV-REP-01 every valid fixture is accepted and its canonical form and hash match byte for byte [REQ-08]", func(t *testing.T) {
		names := listFixtures(t, "valid", ".json")
		if len(names) < 8 {
			t.Fatalf("only %d valid fixtures", len(names))
		}
		for _, n := range names {
			raw := fixtures.Read(t, "reports/valid/"+n)
			var want struct {
				Canonical string `json:"canonical"`
				SHA256    string `json:"sha256"`
			}
			fixtures.JSON(t, "reports/valid/"+strings.TrimSuffix(n, ".json")+".canonical.json", &want)
			r, fault := Validate(raw, fixtureNow)
			if fault != nil {
				t.Errorf("%s: refused: %+v", n, *fault)
				continue
			}
			got := Canonical(r)
			if string(got) != want.Canonical {
				t.Errorf("%s canonical:\n got %s\nwant %s", n, got, want.Canonical)
			}
			sum := sha256.Sum256(got)
			if hex.EncodeToString(sum[:]) != want.SHA256 {
				t.Errorf("%s: sha256 %x, want %s", n, sum, want.SHA256)
			}
			if h := r.Hash(); hex.EncodeToString(h) != want.SHA256 {
				t.Errorf("%s: Hash() %x", n, h)
			}
		}
	})

	t.Run("SV-REP-02 every invalid fixture is refused with exactly its status, code, field and reason [REQ-08]", func(t *testing.T) {
		names := listFixtures(t, "invalid", ".json")
		if len(names) < 26 {
			t.Fatalf("only %d invalid fixtures", len(names))
		}
		for _, n := range names {
			var c struct {
				Report json.RawMessage `json:"report"`
				Expect struct {
					Status int    `json:"status"`
					Error  string `json:"error"`
					Field  string `json:"field"`
					Reason string `json:"reason"`
				} `json:"expect"`
			}
			fixtures.JSON(t, "reports/invalid/"+n, &c)
			_, fault := Validate(c.Report, fixtureNow)
			if fault == nil {
				t.Errorf("%s: accepted", n)
				continue
			}
			if fault.Status != c.Expect.Status || fault.Code != c.Expect.Error || fault.Field != c.Expect.Field || fault.Reason != c.Expect.Reason {
				t.Errorf("%s: got %d %s %q %s, want %d %s %q %s", n, fault.Status, fault.Code, fault.Field, fault.Reason,
					c.Expect.Status, c.Expect.Error, c.Expect.Field, c.Expect.Reason)
			}
		}
	})

	t.Run("SV-REP-03 the reviewable parts of a report follow the part names of api.md [REQ-10]", func(t *testing.T) {
		r, fault := Validate(fixtures.Read(t, "reports/valid/full.json"), fixtureNow)
		if fault != nil {
			t.Fatal(*fault)
		}
		got := strings.Join(r.Parts(), ",")
		if got != "position,access,detail:0,note" {
			t.Fatalf("parts %s", got)
		}
		r, _ = Validate(fixtures.Read(t, "reports/valid/not-found-gone.json"), fixtureNow)
		if got := strings.Join(r.Parts(), ","); !strings.Contains(got, "gone") {
			t.Fatalf("not-found-gone parts %s", got)
		}
		r, _ = Validate(fixtures.Read(t, "reports/valid/minimal.json"), fixtureNow)
		if len(r.Parts()) != 0 {
			t.Fatalf("minimal parts %v", r.Parts())
		}
	})

	t.Run("SV-REP-05 every presence the phone can derive (presence-cases.json) passes the server's consistency check [REQ-08] [REQ-14]", func(t *testing.T) {
		var cases []struct {
			Name   string         `json:"name"`
			Expect map[string]any `json:"expect"`
		}
		fixtures.JSON(t, "reports/presence-cases.json", &cases)
		if len(cases) < 5 {
			t.Fatalf("only %d presence cases", len(cases))
		}
		var base map[string]any
		fixtures.JSON(t, "reports/valid/minimal.json", &base)
		for _, c := range cases {
			base["presence"] = c.Expect
			raw, _ := json.Marshal(base)
			if _, fault := Validate(raw, fixtureNow); fault != nil {
				t.Errorf("%s: presence %v refused: %+v", c.Name, c.Expect, *fault)
			}
		}
	})

	t.Run("SV-REP-04 flags are set for a web address, an email address and a phone number in free text [REQ-10]", func(t *testing.T) {
		cases := []struct {
			text string
			want int
		}{
			{"Moss on the lower half.", 0},
			{"see https://example.org/x", FlagURL},
			{"see www.example.org", FlagURL},
			{"mail a.person@example.org please", FlagEmail},
			{"ring +44 (0)20 7946-0000", FlagPhone},
			{"built 1897, restored 2001", 0},
			{"call 0123456", FlagPhone},
		}
		for _, c := range cases {
			if got := TextFlags(c.text); got != c.want {
				t.Errorf("%q: flags %d, want %d", c.text, got, c.want)
			}
		}
	})
}
