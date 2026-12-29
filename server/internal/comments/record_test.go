package comments_test

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"slices"
	"testing"
	"time"

	"interestingrocks/internal/comments"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/testutil/fixtures"
)

// recordFixtures is core/fixtures/comments/records.json, the one file of comment records both the app's tests
// (CU-COMMENT-01) and these read: each case is the base with its change applied to the top level (a key replaces the
// base's, null removes it), or the whole record where one is given.
type recordFixtures struct {
	NowMs     int64                      `json:"nowMs"`
	Agreement int64                      `json:"agreementVersion"`
	Oldest    int64                      `json:"agreementOldest"`
	Base      map[string]json.RawMessage `json:"base"`
	Valid     []recordCase               `json:"valid"`
	Invalid   []recordCase               `json:"invalid"`
}

type recordCase struct {
	Name      string                     `json:"name"`
	Change    map[string]json.RawMessage `json:"change"`
	Record    json.RawMessage            `json:"record"`
	Canonical string                     `json:"canonical"`
	SHA256    string                     `json:"sha256"`
	Flags     []string                   `json:"flags"`
	Status    int                        `json:"status"`
	Error     string                     `json:"error"`
	Field     string                     `json:"field"`
	Reason    string                     `json:"reason"`
}

func (fx *recordFixtures) build(c recordCase) []byte {
	if c.Record != nil {
		return c.Record
	}
	m := map[string]json.RawMessage{}
	for k, v := range fx.Base {
		m[k] = v
	}
	for k, v := range c.Change {
		if string(v) == "null" {
			delete(m, k)
		} else {
			m[k] = v
		}
	}
	b, _ := json.Marshal(m)
	return b
}

func TestRecord(t *testing.T) {
	var fx recordFixtures
	fixtures.JSON(t, "comments/records.json", &fx)
	now := time.UnixMilli(fx.NowMs).UTC()
	if len(fx.Valid) < 9 || len(fx.Invalid) < 73 {
		t.Fatalf("the fixtures hold %d valid and %d invalid cases", len(fx.Valid), len(fx.Invalid))
	}

	t.Run("SV-COMMENT-03 every valid record of core/fixtures/comments/records.json is accepted with its canonical form, SHA-256 and text flags [REQ-22]", func(t *testing.T) {
		for _, c := range fx.Valid {
			r, f := comments.ValidateRecord(fx.build(c), now, fx.Oldest, fx.Agreement)
			if f != nil {
				t.Errorf("%s: refused %+v", c.Name, *f)
				continue
			}
			if got := string(r.Canonical); got != c.Canonical {
				t.Errorf("%s: canonical\n got %s\nwant %s", c.Name, got, c.Canonical)
			}
			sum := sha256.Sum256([]byte(c.Canonical))
			if hex.EncodeToString(r.Hash[:]) != c.SHA256 || hex.EncodeToString(sum[:]) != c.SHA256 {
				t.Errorf("%s: hash %x, want %s", c.Name, r.Hash, c.SHA256)
			}
			if got := reports.FlagNames(r.Flags); !slices.Equal(got, c.Flags) {
				t.Errorf("%s: flags %v, want %v", c.Name, got, c.Flags)
			}
		}
	})

	t.Run("SV-COMMENT-03 every invalid record is refused with exactly its status, error, field and reason: text length, a letter or digit, control and direction characters, line feeds, place, day, credit, licence, outdated agreement [REQ-22]", func(t *testing.T) {
		for _, c := range fx.Invalid {
			r, f := comments.ValidateRecord(fx.build(c), now, fx.Oldest, fx.Agreement)
			if f == nil {
				t.Errorf("%s: accepted as %s", c.Name, r.Canonical)
				continue
			}
			if f.Status != c.Status || f.Code != c.Error || f.Field != c.Field || f.Reason != c.Reason {
				t.Errorf("%s: got %d %s %q %s, want %d %s %q %s", c.Name, f.Status, f.Code, f.Field, f.Reason, c.Status, c.Error, c.Field, c.Reason)
			}
		}
	})

	t.Run("SV-COMMENT-03 the text's rule is a report's note's: the joiners stay, the other invisible and direction characters go [REQ-22]", func(t *testing.T) {
		with := func(c rune) string { return string([]rune{'a', c, 'b'}) }
		for text, want := range map[string]string{
			"Ok": "", "A": "bad_length", "!!": "bad_format", string([]rune{0x663, 0x664}): "", with(0x200d): "", with(0x200c): "",
			with(0x2066): "control_char", with(0xad): "", with(0xfeff): "control_char", with(0x200b): "control_char", with(0x0d): "control_char",
			"1\n2\n3\n4\n5\n6\n7\n8\n9": "", "1\n2\n3\n4\n5\n6\n7\n8\n9\n0": "too_many_lines",
		} {
			if got := comments.TextFault(text); got != want {
				t.Errorf("TextFault(%q) = %q, want %q", text, got, want)
			}
		}
	})
}
