package photo_test

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/photo"
	"interestingrocks/internal/testutil/fixtures"
)

// fixtureNow is the instant every shared fixture is judged at (core/fixtures/reports/README.md).
var fixtureNow = time.UnixMilli(1796731200000).UTC()

func decodeNumbers(t *testing.T, b []byte) any {
	t.Helper()
	d := json.NewDecoder(bytes.NewReader(b))
	d.UseNumber()
	var v any
	if err := d.Decode(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

func setPath(t *testing.T, root any, path string, val any, drop bool) {
	t.Helper()
	keys := strings.Split(path, ".")
	cur := root
	for i, k := range keys {
		last := i == len(keys)-1
		switch c := cur.(type) {
		case map[string]any:
			if last {
				if drop {
					delete(c, k)
				} else {
					c[k] = val
				}
				return
			}
			cur = c[k]
		case []any:
			n, err := strconv.Atoi(k)
			if err != nil || n >= len(c) {
				t.Fatalf("bad path %s", path)
			}
			if last {
				c[n] = val
				return
			}
			cur = c[n]
		default:
			t.Fatalf("bad path %s", path)
		}
	}
}

func TestRecord(t *testing.T) {
	t.Run("SV-PHOTO-22 the upload record is checked by the rules of the shared fixtures, valid and invalid [REQ-22]", func(t *testing.T) {
		dir := filepath.Join(fixtures.Root(t), "photos", "records", "valid")
		ents, err := os.ReadDir(dir)
		if err != nil || len(ents) == 0 {
			t.Fatalf("no valid records: %v", err)
		}
		for _, e := range ents {
			var fx struct {
				Record json.RawMessage `json:"record"`
				Expect struct {
					Place struct {
						ID, Layer, Name string
						Pos             [2]float64
					} `json:"place"`
					Report *string `json:"report"`
					Pos    *struct {
						Lat, Lon  float64
						AccuracyM *int64 `json:"accuracyM"`
						From      string `json:"from"`
					} `json:"pos"`
					Credit string `json:"credit"`
				} `json:"expect"`
			}
			fixtures.JSON(t, "photos/records/valid/"+e.Name(), &fx)
			r, f := photo.ValidateRecord(fx.Record, fixtureNow, 1)
			if f != nil {
				t.Errorf("%s refused: %+v", e.Name(), *f)
				continue
			}
			x := fx.Expect
			if r.Place.ID != x.Place.ID || r.Place.Layer != x.Place.Layer || r.Place.Name != x.Place.Name || r.Place.Pos != x.Place.Pos {
				t.Errorf("%s place %+v, want %+v", e.Name(), r.Place, x.Place)
			}
			if (r.Report == nil) != (x.Report == nil) || (r.Report != nil && *r.Report != *x.Report) {
				t.Errorf("%s report %v", e.Name(), r.Report)
			}
			if r.Credit != x.Credit {
				t.Errorf("%s credit %q, want %q", e.Name(), r.Credit, x.Credit)
			}
			if (r.Pos == nil) != (x.Pos == nil) {
				t.Errorf("%s pos %+v", e.Name(), r.Pos)
			} else if r.Pos != nil {
				p := *r.Pos
				if p.Lat != x.Pos.Lat || p.Lon != x.Pos.Lon || p.From != x.Pos.From || (p.AccuracyM == nil) != (x.Pos.AccuracyM == nil) ||
					(p.AccuracyM != nil && *p.AccuracyM != *x.Pos.AccuracyM) {
					t.Errorf("%s pos %+v, want %+v", e.Name(), p, *x.Pos)
				}
			}
			var raw struct {
				SHA256 string `json:"sha256"`
				Bytes  int64  `json:"bytes"`
			}
			_ = json.Unmarshal(fx.Record, &raw)
			if hex.EncodeToString(r.SHA256[:]) != raw.SHA256 || r.Bytes != raw.Bytes || r.Licence != "CC-BY-SA-4.0" || r.Agreement != 1 {
				t.Errorf("%s sha256, bytes, licence or agreement not kept", e.Name())
			}
		}

		var inv struct {
			Base  json.RawMessage `json:"base"`
			Cases []struct {
				Name    string                     `json:"name"`
				Set     map[string]json.RawMessage `json:"set"`
				Drop    []string                   `json:"drop"`
				Replace json.RawMessage            `json:"replace"`
				Expect  struct {
					Status int    `json:"status"`
					Error  string `json:"error"`
					Field  string `json:"field"`
					Reason string `json:"reason"`
				} `json:"expect"`
			} `json:"cases"`
		}
		fixtures.JSON(t, "photos/records/invalid.json", &inv)
		if len(inv.Cases) < 40 {
			t.Fatalf("only %d invalid cases", len(inv.Cases))
		}
		if _, f := photo.ValidateRecord(inv.Base, fixtureNow, 1); f != nil {
			t.Fatalf("the base record is refused: %+v", *f)
		}
		for _, c := range inv.Cases {
			raw := []byte(c.Replace)
			if c.Replace == nil {
				rec := decodeNumbers(t, inv.Base)
				for p, v := range c.Set {
					setPath(t, rec, p, decodeNumbers(t, v), false)
				}
				for _, p := range c.Drop {
					setPath(t, rec, p, nil, true)
				}
				raw, _ = json.Marshal(rec)
			}
			_, f := photo.ValidateRecord(raw, fixtureNow, 1)
			if f == nil {
				t.Errorf("%s: accepted", c.Name)
				continue
			}
			x := c.Expect
			if f.Status != x.Status || f.Code != x.Error || f.Field != x.Field || f.Reason != x.Reason {
				t.Errorf("%s: %d %s %s %s, want %d %s %s %s", c.Name, f.Status, f.Code, f.Field, f.Reason, x.Status, x.Error, x.Field, x.Reason)
			}
		}

		// The agreement in force is the server's setting: version 2 records pass once it is 2, and 1 no longer does.
		rec := decodeNumbers(t, inv.Base)
		setPath(t, rec, "agreement.version", json.Number("2"), false)
		raw, _ := json.Marshal(rec)
		if _, f := photo.ValidateRecord(raw, fixtureNow, 2); f != nil {
			t.Errorf("version 2 under setting 2: %+v", *f)
		}
		if _, f := photo.ValidateRecord(inv.Base, fixtureNow, 2); f == nil || f.Code != "agreement_outdated" {
			t.Errorf("version 1 under setting 2: %+v", f)
		}
		if _, f := photo.ValidateRecord([]byte(`{"v":1} {}`), fixtureNow, 1); f == nil || f.Status != 400 {
			t.Errorf("trailing data: %+v", f)
		}
	})
}
