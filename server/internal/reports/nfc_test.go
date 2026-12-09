package reports

import (
	"encoding/json"
	"os"
	"testing"
)

func TestNFC(t *testing.T) {
	t.Run("SV-NFC-01 NFC matches the reference normaliser on every canonical decomposition and the reordering cases [REQ-08]", func(t *testing.T) {
		raw, err := os.ReadFile("testdata/nfc-vectors.json")
		if err != nil {
			t.Fatal(err)
		}
		var v struct {
			Unicode string `json:"unicode"`
			Vectors []struct {
				In  string `json:"in"`
				NFC string `json:"nfc"`
			} `json:"vectors"`
		}
		if err := json.Unmarshal(raw, &v); err != nil {
			t.Fatal(err)
		}
		if v.Unicode != unicodeVersion {
			t.Fatalf("vectors are Unicode %s, tables %s: run python3 nfc_gen.py", v.Unicode, unicodeVersion)
		}
		if len(v.Vectors) < 4000 {
			t.Fatalf("only %d vectors", len(v.Vectors))
		}
		bad := 0
		for _, c := range v.Vectors {
			if got := NFC(c.In); got != c.NFC {
				bad++
				if bad < 10 {
					t.Errorf("NFC(%+q) = %+q, want %+q", c.In, got, c.NFC)
				}
			}
		}
		if bad > 0 {
			t.Fatalf("%d of %d vectors differ", bad, len(v.Vectors))
		}
	})

	t.Run("SV-NFC-02 ASCII and already composed text come back unchanged [REQ-08]", func(t *testing.T) {
		for _, s := range []string{"", "plain text", "Café Rouge", "Ŵ", "日本語", "line\nfeed"} {
			if got := NFC(s); got != s {
				t.Errorf("NFC(%q) = %q", s, got)
			}
		}
	})
}
