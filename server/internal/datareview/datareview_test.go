package datareview

import (
	"errors"
	"fmt"
	"strings"
	"testing"
)

func item(extra string) string {
	return `{"key":"plaques/osm-n1","version":"v1","layer":"plaques","kind":"changed"` + extra + `}`
}

func list(items ...string) string {
	return `{"run":"2026-12-29-2146","items":[` + strings.Join(items, ",") + `]}`
}

func TestParse(t *testing.T) {
	t.Run("SV-RDATA-10 a good list is read whole; an empty one is allowed [REQ-10]", func(t *testing.T) {
		l, err := Parse(strings.NewReader(list(item(`,"name":"A","ll":[51,-1],"llNow":[51.1,-1],"distanceM":5,"url":"https://example.org/a","suggested":"yes","group":"g"`),
			`{"key":"layer:milestones","version":"x","layer":"milestones","kind":"layer"}`)))
		if err != nil || len(l.Items) != 2 || l.Run != "2026-12-29-2146" {
			t.Fatalf("%+v %v", l, err)
		}
		if _, err := Parse(strings.NewReader(list())); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("SV-RDATA-11 a bad item refuses the whole list and says which item and why, never with a Milestone Society id [REQ-10]", func(t *testing.T) {
		for name, tc := range map[string]struct{ js, want string }{
			"url http":   {list(item(`,"url":"http://example.org"`)), "url"},
			"url script": {list(item(`,"url":"javascript:alert(1)"`)), "url"},
			"url quote":  {list(item(`,"url":"https://example.org/\"x"`)), "url"},
			"kind":       {list(item(``), `{"key":"a/b","version":"v","layer":"a","kind":"eaten"}`), "kind"},
			"layer key":  {list(`{"key":"plaques/x","version":"v","layer":"plaques","kind":"layer"}`), "layer"},
			"duplicate":  {list(item(``), item(``)), "twice"},
			"long name":  {list(item(`,"name":"` + strings.Repeat("a", 201) + `"`)), "200"},
			"control":    {list(item(`,"why":"a\u0007b"`)), "control"},
			"suggested":  {list(item(`,"suggested":"maybe"`)), "suggested"},
			"ll":         {list(item(`,"ll":[91,0]`)), "ll"},
			"llNow only": {list(item(`,"llNow":[50,0]`)), "llNow"},
			"version":    {list(`{"key":"a/b","version":"v 1","layer":"a","kind":"changed"}`), "version"},
			"key":        {list(`{"key":"../x","version":"v","layer":"a","kind":"changed"}`), "key"},
			"distance":   {list(item(`,"distanceM":-1`)), "distance"},
		} {
			_, err := Parse(strings.NewReader(tc.js))
			var ie *ItemError
			if !errors.As(err, &ie) || !strings.Contains(err.Error(), tc.want) || ie.N < 1 {
				t.Errorf("%s: %v", name, err)
			}
		}
		_, err := Parse(strings.NewReader(list(`{"key":"milestones/mss-123","version":"v","layer":"milestones","kind":"changed","url":"ftp://x"}`)))
		if err == nil || strings.Contains(err.Error(), "mss-") || !strings.Contains(err.Error(), "item 1") {
			t.Fatalf("mss: %v", err)
		}
	})

	t.Run("SV-RDATA-12 bad JSON, unknown fields, a missing run, too many items or bytes are refused [REQ-10]", func(t *testing.T) {
		many := make([]string, MaxItems+1)
		for i := range many {
			many[i] = fmt.Sprintf(`{"key":"a/%d","version":"v","layer":"a","kind":"changed"}`, i)
		}
		for name, js := range map[string]string{
			"not json": "{", "unknown": list(item(`,"colour":"red"`)), "no run": `{"items":[]}`, "no items": `{"run":"r"}`,
			"two": list() + list(), "many": list(many...), "big": list(item(`,"why":"` + strings.Repeat("a", MaxBytes) + `"`)),
		} {
			if _, err := Parse(strings.NewReader(js)); err == nil {
				t.Errorf("%s: accepted", name)
			}
		}
		if _, err := Parse(strings.NewReader(list(many[:MaxItems]...))); err != nil {
			t.Fatalf("%d items: %v", MaxItems, err)
		}
	})

	t.Run("SV-RDATA-13 a group's digest names the set of keys and versions whatever their order [REQ-10]", func(t *testing.T) {
		a := []Held{{Item: Item{Key: "a", Version: "1"}}, {Item: Item{Key: "b", Version: "1"}}}
		b := []Held{a[1], a[0]}
		c := []Held{a[0], {Item: Item{Key: "b", Version: "2"}}}
		if Digest(a) != Digest(b) || Digest(a) == Digest(c) || len(Digest(a)) != 32 {
			t.Fatal("digest")
		}
	})
}
