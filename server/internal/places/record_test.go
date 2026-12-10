package places_test

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"slices"
	"sort"
	"testing"
	"time"

	"interestingrocks/internal/places"
	"interestingrocks/internal/testutil/fixtures"
)

// proposalFixtures is core/fixtures/places/proposals.json, the one file of proposal records both the app's tests
// (CU-PLACE-01) and these read: each case is the base with its change applied to the top level (a key replaces the
// base's, null removes it), or the whole record where one is given.
type proposalFixtures struct {
	NowMs     int64                      `json:"nowMs"`
	Agreement int64                      `json:"agreementVersion"`
	Base      map[string]json.RawMessage `json:"base"`
	Valid     []proposalCase             `json:"valid"`
	Invalid   []proposalCase             `json:"invalid"`
}

type proposalCase struct {
	Name      string                     `json:"name"`
	Change    map[string]json.RawMessage `json:"change"`
	Record    json.RawMessage            `json:"record"`
	PlaceID   string                     `json:"placeId"`
	Canonical string                     `json:"canonical"`
	SHA256    string                     `json:"sha256"`
	Status    int                        `json:"status"`
	Error     string                     `json:"error"`
	Field     string                     `json:"field"`
	Reason    string                     `json:"reason"`
}

func (fx *proposalFixtures) build(c proposalCase) []byte {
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
	var fx proposalFixtures
	fixtures.JSON(t, "places/proposals.json", &fx)
	now := time.UnixMilli(fx.NowMs).UTC()
	if len(fx.Valid) < 5 || len(fx.Invalid) < 50 {
		t.Fatalf("the fixtures hold %d valid and %d invalid cases", len(fx.Valid), len(fx.Invalid))
	}

	t.Run("SV-PLACE-03 every valid record of core/fixtures/places/proposals.json is accepted with its canonical form, SHA-256 and ir- place id [REQ-23]", func(t *testing.T) {
		for _, c := range fx.Valid {
			r, f := places.ValidateRecord(fx.build(c), now, fx.Agreement)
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
			if r.PlaceID() != c.PlaceID {
				t.Errorf("%s: place id %s, want %s", c.Name, r.PlaceID(), c.PlaceID)
			}
		}
	})

	t.Run("SV-PLACE-03 every invalid record is refused with exactly its status, error, field and reason: layer closed, name, note, box, method and accuracy, fix only with map, outdated agreement [REQ-23]", func(t *testing.T) {
		for _, c := range fx.Invalid {
			r, f := places.ValidateRecord(fx.build(c), now, fx.Agreement)
			if f == nil {
				t.Errorf("%s: accepted as %s", c.Name, r.Canonical)
				continue
			}
			if f.Status != c.Status || f.Code != c.Error || f.Field != c.Field || f.Reason != c.Reason {
				t.Errorf("%s: got %d %s %q %s, want %d %s %q %s", c.Name, f.Status, f.Code, f.Field, f.Reason, c.Status, c.Error, c.Field, c.Reason)
			}
		}
	})

	t.Run("SV-PLACE-03 the open and closed layers are those of core/fixtures/places/open-layers.json, in its order [REQ-23]", func(t *testing.T) {
		var ol struct {
			Open   []string          `json:"open"`
			Closed map[string]string `json:"closed"`
		}
		fixtures.JSON(t, "places/open-layers.json", &ol)
		if !slices.Equal(places.OpenLayers, ol.Open) {
			t.Errorf("open %v, want %v", places.OpenLayers, ol.Open)
		}
		var closed []string
		for k := range ol.Closed {
			closed = append(closed, k)
		}
		sort.Strings(closed)
		got := slices.Clone(places.ClosedLayers)
		sort.Strings(got)
		if !slices.Equal(got, closed) {
			t.Errorf("closed %v, want %v", got, closed)
		}
		for _, l := range append(slices.Clone(ol.Open), closed...) {
			if !places.IsLayer(l) {
				t.Errorf("%s is not a layer the reviewer may accept into", l)
			}
		}
		if places.IsLayer("castles") || places.IsOpen("listed") || !places.IsOpen("plaques") {
			t.Error("IsLayer or IsOpen is wrong")
		}
	})

	t.Run("SV-PLACE-15 an older agreement is still taken, down to the oldest the server names, and none newer than the one in force: a phone on an older app keeps the rules it showed [REQ-23]", func(t *testing.T) {
		with := func(v int) []byte {
			return fx.build(proposalCase{Change: map[string]json.RawMessage{"agreement": json.RawMessage(fmt.Sprintf(`{"version":%d,"atMs":1796727000000}`, v))}})
		}
		for _, c := range []struct {
			oldest, inForce int64
			v               int
			ok              bool
		}{{1, 2, 1, true}, {1, 2, 2, true}, {1, 2, 3, false}, {1, 2, 0, false}, {2, 2, 1, false}, {2, 2, 2, true}, {1, 1, 2, false}} {
			r, f := places.ValidateRecordFrom(with(c.v), now, c.oldest, c.inForce)
			switch {
			case c.ok && (f != nil || r.Agreement != int64(c.v)):
				t.Errorf("version %d with %d to %d: refused %+v", c.v, c.oldest, c.inForce, f)
			case !c.ok && (f == nil || f.Status != 422 || f.Code != "agreement_outdated" || f.Field != "agreement.version" || f.Reason != "bad_value"):
				t.Errorf("version %d with %d to %d: got %+v, want 422 agreement_outdated", c.v, c.oldest, c.inForce, f)
			}
		}
		// The one-number form is the strict one the shared fixtures are written for.
		if _, f := places.ValidateRecord(with(1), now, 2); f == nil || f.Code != "agreement_outdated" {
			t.Errorf("ValidateRecord took an older agreement: %+v", f)
		}
	})

	t.Run("SV-PLACE-04 a name folds to lower case letters and digits only [REQ-23]", func(t *testing.T) {
		for in, want := range map[string]string{
			"Harbour Wall Plaque": "harbourwallplaque", "harbour-wall plaque!": "harbourwallplaque", "Café Róise’s 1782": "caféróises1782",
		} {
			if got := places.Fold(in); got != want {
				t.Errorf("Fold(%q) = %q, want %q", in, got, want)
			}
		}
	})
}
