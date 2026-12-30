package webtext

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// repoCatalogue reads core/text/en-GB.json by walking up from the test's folder.
func repoCatalogue(t *testing.T) map[string]string {
	t.Helper()
	dir, _ := os.Getwd()
	for i := 0; i < 8; i++ {
		b, err := os.ReadFile(filepath.Join(dir, "core", "text", "en-GB.json"))
		if err == nil {
			var m map[string]string
			if err := json.Unmarshal(b, &m); err != nil {
				t.Fatal(err)
			}
			return m
		}
		dir = filepath.Dir(dir)
	}
	t.Fatal("core/text/en-GB.json not found above the test folder")
	return nil
}

func TestWebText(t *testing.T) {
	t.Run("SV-TEXT-01 the embedded copy holds exactly the mail and page keys of the catalogue, and the reasons and the words of a place's facts and credits it shares with the app, unchanged [REQ-07]", func(t *testing.T) {
		// the same list as SERVER_PREFIXES in scripts/app/gen-server-text.mjs
		prefixes := []string{"mail.", "page.", "photo.reason.", "place_mine.reason.", "comment.reason.",
			"log.cond.good", "log.cond.fair", "log.cond.poor", "log.cond.very_poor", "log.needs.repair", "log.needs.clean", "log.needs.vegetation", "log.needs.safety", "log.needs.path", "log.needs.signage",
			"card.fact.", "card.src.", "card.data", "card.society.", "filters.access_", "log.access.open", "log.access.limited", "log.access.restricted"}
		cat := repoCatalogue(t)
		want := map[string]string{}
		for k, v := range cat {
			if slices.ContainsFunc(prefixes, func(p string) bool { return strings.HasPrefix(k, p) }) {
				want[k] = v
			}
		}
		if len(want) == 0 {
			t.Fatal("the catalogue has no mail or page keys")
		}
		for k, v := range want {
			if got, ok := Lookup(k); !ok || got != v {
				t.Errorf("%s: copy has %q (present %v), catalogue has %q: run node scripts/app/gen-server-text.mjs", k, got, ok, v)
			}
		}
		for _, k := range Keys() {
			if _, ok := want[k]; !ok {
				t.Errorf("%s is in the copy but not in the catalogue: run node scripts/app/gen-server-text.mjs", k)
			}
		}
	})

	t.Run("SV-TEXT-02 Format fills {name} placeholders and leaves other text alone [REQ-07]", func(t *testing.T) {
		got := Format("mail.signin.body", "link", "https://rocks.example/signin?t=abc")
		if !strings.Contains(got, "https://rocks.example/signin?t=abc") || strings.Contains(got, "{link}") {
			t.Fatalf("link not filled in:\n%s", got)
		}
		if f := fill("a {x} b {x} c {y}", map[string]string{"x": "1"}); f != "a 1 b 1 c {y}" {
			t.Fatalf("fill gave %q", f)
		}
	})

	t.Run("SV-TEXT-04 a value that holds another placeholder's name is inserted as written, on every run (SD-7) [REQ-10]", func(t *testing.T) {
		// Values are filled in one pass over the template: a value is never scanned again, whatever the order
		// the names come in. Before the fix the map order decided whether {field} inside the text was replaced.
		want := "Artist: X {field} Y {text} {nope} Z"
		for i := 0; i < 200; i++ {
			got := Fill("{field}: {text}", map[string]string{"field": "Artist", "text": "X {field} Y {text} {nope} Z"})
			if got != want {
				t.Fatalf("run %d: %q, want %q", i, got, want)
			}
		}
		if got := Fill("{a}{b}", map[string]string{"a": "{b}", "b": "{a}"}); got != "{b}{a}" {
			t.Fatalf("swapped values: %q", got)
		}
		if got := Fill("{} {x y} {x}", map[string]string{"x": "1"}); got != "{} {x y} 1" {
			t.Fatalf("text that is not a placeholder: %q", got)
		}
	})

	t.Run("SV-TEXT-05 Plural takes the _one text for 1 and the _other text for any other count, with {n} and the other values filled in [REQ-10]", func(t *testing.T) {
		if got := Plural("mail.notice.items", 1); got != Get("mail.notice.items_one") {
			t.Fatalf("1: %q", got)
		}
		for n, want := range map[int]string{0: "0", 2: "2", 1234: "1234"} {
			got := Plural("mail.notice.items", n)
			if got != Format("mail.notice.items_other", "n", want) || strings.Contains(got, "{n}") || !strings.Contains(got, want) {
				t.Fatalf("%d: %q", n, got)
			}
		}
		if got := Plural("mail.notice.subject", 3, "n", "ignored"); !strings.Contains(got, "3") {
			t.Fatalf("a value named n must not replace the count: %q", got)
		}
	})

	t.Run("SV-TEXT-03 a key that is not in the copy is a loud failure, not an empty string [REQ-07]", func(t *testing.T) {
		defer func() {
			if recover() == nil {
				t.Fatal("Get of a missing key must panic")
			}
		}()
		Get("no.such.key")
	})
}
