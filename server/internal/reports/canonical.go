package reports

import (
	"encoding/json"
	"sort"
	"strconv"
	"strings"
)

// Canonical is the stored text of a validated report (fixtures/reports/README.md): known fields only, keys sorted
// by code point at every level, no spaces, numbers in the shortest form that reads back the same, strings written
// as UTF-8 with JSON.stringify's escapes. Its SHA-256 is the content hash.
func Canonical(r *Report) []byte {
	var b strings.Builder
	writeValue(&b, r.tree())
	return []byte(b.String())
}

// CanonicalJSON writes any tree of maps, lists, strings, booleans, float64 and int64 numbers in the canonical form of
// Canonical (keys sorted by code point, no spaces, the shortest numbers): the proposal record of a new place uses it
// (docs/app/design/new-places.md 4.2, "canonical form and hash as reports").
func CanonicalJSON(v any) []byte {
	var b strings.Builder
	writeValue(&b, v)
	return []byte(b.String())
}

// tree is the report as nested maps and lists, with float64 and int64 numbers.
func (r *Report) tree() map[string]any {
	place := map[string]any{"id": r.Place.ID, "layer": r.Place.Layer, "name": r.Place.Name, "pos": []any{r.Place.Pos[0], r.Place.Pos[1]}}
	if r.Place.Src != nil {
		place["src"] = *r.Place.Src
	}
	if r.Place.Wikidata != nil {
		place["wikidata"] = *r.Place.Wikidata
	}
	if r.Place.DataVersion != nil {
		place["dataVersion"] = *r.Place.DataVersion
	}
	m := map[string]any{
		"v": int64(1), "id": r.ID, "place": place, "day": r.Day, "outcome": r.Outcome,
		"client": map[string]any{"app": r.ClientApp, "platform": r.ClientPlat},
	}
	if r.Origin != nil {
		m["origin"] = *r.Origin
	}
	if p := r.Presence; p != nil {
		pm := map[string]any{"band": p.Band}
		if p.DistanceM != nil {
			pm["distanceM"] = *p.DistanceM
		}
		if p.AccuracyM != nil {
			pm["accuracyM"] = *p.AccuracyM
		}
		m["presence"] = pm
	}
	if f := r.Fix; f != nil {
		m["fix"] = map[string]any{"lat": f.Lat, "lon": f.Lon, "accuracyM": f.AccuracyM}
	}
	if r.Condition != nil {
		m["condition"] = *r.Condition
	}
	if r.Needs != nil {
		l := make([]any, len(r.Needs))
		for i, n := range r.Needs {
			l[i] = n
		}
		m["needs"] = l
	}
	if r.Gone {
		m["gone"] = true
	}
	if r.Access != nil {
		m["access"] = *r.Access
	}
	if p := r.Position; p != nil {
		pm := map[string]any{"lat": p.Lat, "lon": p.Lon, "method": p.Method}
		if p.AccuracyM != nil {
			pm["accuracyM"] = *p.AccuracyM
		}
		m["position"] = pm
	}
	if r.Details != nil {
		l := make([]any, len(r.Details))
		for i, d := range r.Details {
			l[i] = map[string]any{"field": d.Field, "text": d.Text}
		}
		m["details"] = l
	}
	if r.Note != nil {
		m["note"] = *r.Note
	}
	return m
}

func writeValue(b *strings.Builder, v any) {
	switch x := v.(type) {
	case nil:
		b.WriteString("null")
	case bool:
		if x {
			b.WriteString("true")
		} else {
			b.WriteString("false")
		}
	case string:
		writeString(b, x)
	case int64:
		b.WriteString(strconv.FormatInt(x, 10))
	case json.Number:
		// A number read back from a stored canonical text is already in its canonical form.
		b.WriteString(string(x))
	case int:
		b.WriteString(strconv.Itoa(x))
	case float64:
		if x == 0 {
			b.WriteString("0")
		} else {
			b.WriteString(strconv.FormatFloat(x, 'f', -1, 64))
		}
	case []any:
		b.WriteByte('[')
		for i, e := range x {
			if i > 0 {
				b.WriteByte(',')
			}
			writeValue(b, e)
		}
		b.WriteByte(']')
	case map[string]any:
		keys := make([]string, 0, len(x))
		for k := range x {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		b.WriteByte('{')
		for i, k := range keys {
			if i > 0 {
				b.WriteByte(',')
			}
			writeString(b, k)
			b.WriteByte(':')
			writeValue(b, x[k])
		}
		b.WriteByte('}')
	default:
		panic("reports: canonical form of an unexpected type")
	}
}

// writeString writes s as JSON.stringify does: only ", \ and control characters are escaped.
func writeString(b *strings.Builder, s string) {
	b.WriteByte('"')
	for _, r := range s {
		switch r {
		case '"':
			b.WriteString(`\"`)
		case '\\':
			b.WriteString(`\\`)
		case '\n':
			b.WriteString(`\n`)
		case '\r':
			b.WriteString(`\r`)
		case '\t':
			b.WriteString(`\t`)
		case '\b':
			b.WriteString(`\b`)
		case '\f':
			b.WriteString(`\f`)
		default:
			if r < 0x20 {
				b.WriteString(`\u00`)
				b.WriteByte("0123456789abcdef"[r>>4])
				b.WriteByte("0123456789abcdef"[r&0xf])
			} else {
				b.WriteRune(r)
			}
		}
	}
	b.WriteByte('"')
}

// Stored is a stored canonical report read back (no validation: the time windows of Validate do not apply to old
// reports).
type Stored struct {
	V     int    `json:"v"`
	ID    string `json:"id"`
	Place struct {
		ID          string     `json:"id"`
		Layer       string     `json:"layer"`
		Name        string     `json:"name"`
		Pos         [2]float64 `json:"pos"`
		Src         *string    `json:"src,omitempty"`
		Wikidata    *string    `json:"wikidata,omitempty"`
		DataVersion *string    `json:"dataVersion,omitempty"`
	} `json:"place"`
	Day      string `json:"day"`
	Outcome  string `json:"outcome"`
	Presence *struct {
		Band      string `json:"band"`
		DistanceM *int64 `json:"distanceM,omitempty"`
		AccuracyM *int64 `json:"accuracyM,omitempty"`
	} `json:"presence,omitempty"`
	Fix       *StoredFix `json:"fix,omitempty"`
	Condition *string    `json:"condition,omitempty"`
	Needs     []string   `json:"needs,omitempty"`
	Gone      bool       `json:"gone,omitempty"`
	Access    *string    `json:"access,omitempty"`
	Position  *struct {
		Lat       float64 `json:"lat"`
		Lon       float64 `json:"lon"`
		Method    string  `json:"method"`
		AccuracyM *int64  `json:"accuracyM,omitempty"`
	} `json:"position,omitempty"`
	Details []struct {
		Field string `json:"field"`
		Text  string `json:"text"`
	} `json:"details,omitempty"`
	Note *string `json:"note,omitempty"`
}

// StoredFix is the fix of a stored report (api.md 8.0.4).
type StoredFix struct {
	Lat       float64 `json:"lat"`
	Lon       float64 `json:"lon"`
	AccuracyM int64   `json:"accuracyM"`
}

// WithoutFix is a stored canonical body with its fix taken out (api.md 8.0.4: withdrawing a report removes it), still in
// canonical form; changed is false when it had none.
func WithoutFix(body string) (out string, changed bool, err error) {
	dec := json.NewDecoder(strings.NewReader(body))
	dec.UseNumber()
	var m map[string]any
	if err := dec.Decode(&m); err != nil {
		return body, false, err
	}
	if _, ok := m["fix"]; !ok {
		return body, false, nil
	}
	delete(m, "fix")
	var b strings.Builder
	writeValue(&b, m)
	return b.String(), true, nil
}

// ParseStored reads a stored canonical body.
func ParseStored(body string) (Stored, error) {
	var s Stored
	err := json.Unmarshal([]byte(body), &s)
	return s, err
}
