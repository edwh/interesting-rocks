package photo_test

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"interestingrocks/internal/photo"
	"interestingrocks/internal/testutil/fixtures"
)

// recordFixtures is core/fixtures/photos/records.json, the one file of photo records both the app's tests
// (CU-PHOTO-01) and these read: each case is the base with its change applied to the top level (a key replaces the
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
	Name       string                     `json:"name"`
	Change     map[string]json.RawMessage `json:"change"`
	Record     json.RawMessage            `json:"record"`
	Normalised json.RawMessage            `json:"normalised"`
	Status     int                        `json:"status"`
	Error      string                     `json:"error"`
	Field      string                     `json:"field"`
	Reason     string                     `json:"reason"`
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

// asSent is a validated record in the shape of the fixtures' normalised record.
func asSent(r *photo.Record) any {
	m := map[string]any{
		"v": 1, "id": r.ID, "takenDay": r.TakenDay, "source": r.Source, "credit": r.Credit, "licence": r.Licence,
		"place":     map[string]any{"id": r.Place.ID, "layer": r.Place.Layer, "name": r.Place.Name, "pos": []float64{r.Place.Pos[0], r.Place.Pos[1]}},
		"agreement": map[string]any{"version": r.Agreement, "atMs": r.AgreedAtMs},
		"sha256":    hex.EncodeToString(r.SHA256[:]), "bytes": r.Bytes,
	}
	if r.Report != nil {
		m["report"] = *r.Report
	}
	if r.Pos != nil {
		p := map[string]any{"lat": r.Pos.Lat, "lon": r.Pos.Lon, "from": r.Pos.From}
		if r.Pos.AccuracyM != nil {
			p["accuracyM"] = *r.Pos.AccuracyM
		}
		m["pos"] = p
	}
	b, _ := json.Marshal(m)
	var v any
	_ = json.Unmarshal(b, &v)
	return v
}

func TestRecord(t *testing.T) {
	t.Run("SV-PHOTO-22 the upload record is checked by the shared fixtures records.json: every valid case is accepted as normalised, every invalid one answered with its status, error, field and reason [REQ-22]", func(t *testing.T) {
		var fx recordFixtures
		fixtures.JSON(t, "photos/records.json", &fx)
		if len(fx.Valid) < 6 || len(fx.Invalid) < 40 {
			t.Fatalf("only %d valid and %d invalid cases", len(fx.Valid), len(fx.Invalid))
		}
		now := time.UnixMilli(fx.NowMs).UTC()
		for _, c := range fx.Valid {
			r, f := photo.ValidateRecord(fx.build(c), now, fx.Oldest, fx.Agreement)
			if f != nil {
				t.Errorf("%s refused: %d %s %s %s", c.Name, f.Status, f.Code, f.Field, f.Reason)
				continue
			}
			var want any
			_ = json.Unmarshal(c.Normalised, &want)
			if got := asSent(r); !reflect.DeepEqual(got, want) {
				g, _ := json.Marshal(got)
				t.Errorf("%s normalised to\n%s\nwant\n%s", c.Name, g, c.Normalised)
			}
		}
		for _, c := range fx.Invalid {
			_, f := photo.ValidateRecord(fx.build(c), now, fx.Oldest, fx.Agreement)
			if f == nil {
				t.Errorf("%s: accepted", c.Name)
				continue
			}
			if f.Status != c.Status || f.Code != c.Error || f.Field != c.Field || f.Reason != c.Reason {
				t.Errorf("%s: %d %s %s %s, want %d %s %s %s", c.Name, f.Status, f.Code, f.Field, f.Reason, c.Status, c.Error, c.Field, c.Reason)
			}
		}
	})

	t.Run("SV-PHOTO-22 the agreement in force is the server's setting, a credit may hold the typographic apostrophe, and trailing data is refused [REQ-22]", func(t *testing.T) {
		var fx recordFixtures
		fixtures.JSON(t, "photos/records.json", &fx)
		now := time.UnixMilli(fx.NowMs).UTC()
		base := fx.build(recordCase{})
		two := fx.build(recordCase{Change: map[string]json.RawMessage{"agreement": json.RawMessage(`{"version": 2, "atMs": 1796727000000}`)}})
		if _, f := photo.ValidateRecord(two, now, 2, 2); f != nil {
			t.Errorf("version 2 under setting 2: %+v", *f)
		}
		if _, f := photo.ValidateRecord(base, now, 2, 2); f == nil || f.Code != "agreement_outdated" {
			t.Errorf("version 1 under settings 2 to 2: %+v", f)
		}
		// iPhones type U+2019 for an apostrophe: the server takes it, whatever the shared file holds.
		for _, name := range []string{"Siobhán O’Neill", "O’Brien", "Jo O'Neill"} {
			if !photo.CreditOK(name) {
				t.Errorf("%q refused", name)
			}
			b, _ := json.Marshal(name)
			if _, f := photo.ValidateRecord(fx.build(recordCase{Change: map[string]json.RawMessage{"credit": b}}), now, 1, 2); f != nil {
				t.Errorf("%q: %+v", name, *f)
			}
		}
		for _, name := range []string{"O‘Brien", "Jo “Rocks”", "Jo`s"} {
			if photo.CreditOK(name) {
				t.Errorf("%q accepted: only ' and ’ are apostrophes", name)
			}
		}
		if _, f := photo.ValidateRecord(append(bytes.Clone(base), []byte(" {}")...), now, 1, 2); f == nil || f.Status != 400 {
			t.Errorf("trailing data: %+v", f)
		}
	})
}
