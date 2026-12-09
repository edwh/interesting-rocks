package reports

import (
	"encoding/json"
	"fmt"
	"testing"

	"interestingrocks/internal/testutil/fixtures"
)

// The characters that change how text is drawn or hide in it, and are not C0 or C1 controls: the bidi controls
// (U+202E and its kin) that reverse the rest of a line, zero-width invisibles, and the line and paragraph
// separators that break a one-line value. They are built from code points, so that no invisible character is
// written in this file.
var invisibleCodePoints = []rune{
	0x202e, 0x202a, 0x202b, 0x202c, 0x202d, // overrides and embeddings
	0x2066, 0x2067, 0x2068, 0x2069, // isolates
	0x200e, 0x200f, 0x061c, // direction marks
	0x200b, 0x2060, 0xfeff, // zero-width space, word joiner, byte order mark
	0x2028, 0x2029, // line and paragraph separator
}

func TestValidate_InvisibleCharacters(t *testing.T) {
	var base map[string]any
	fixtures.JSON(t, "reports/valid/full.json", &base)
	set := func(field string, v string) []byte {
		var m map[string]any
		raw, _ := json.Marshal(base)
		_ = json.Unmarshal(raw, &m)
		switch field {
		case "place.name":
			m["place"].(map[string]any)["name"] = v
		case "place.src":
			m["place"].(map[string]any)["src"] = v
		case "note":
			m["note"] = v
		case "details.0.text":
			m["details"].([]any)[0].(map[string]any)["text"] = v
		}
		out, _ := json.Marshal(m)
		return out
	}
	for _, field := range []string{"place.name", "place.src", "note", "details.0.text"} {
		for _, cp := range invisibleCodePoints {
			text := "mark " + string(cp) + " evil"
			t.Run(fmt.Sprintf("SV-REP-20 %s refuses U+%04X [REQ-10]", field, cp), func(t *testing.T) {
				_, fault := Validate(set(field, text), fixtureNow)
				if fault == nil || fault.Field != field || fault.Reason != "control_char" {
					t.Fatalf("got %+v", fault)
				}
			})
		}
		t.Run("SV-REP-21 "+field+" still accepts ordinary text, accents, dashes and a joiner emoji [REQ-10]", func(t *testing.T) {
			ok := "Caf" + string(rune(0xe9)) + " " + string(rune(0x2014)) + " " + string(rune(0x1f468)) + string(rune(0x200d)) + string(rune(0x1f469)) + " stone"
			if _, fault := Validate(set(field, ok), fixtureNow); fault != nil {
				t.Fatalf("refused: %+v", *fault)
			}
		})
	}
}
