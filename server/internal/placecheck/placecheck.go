// Package placecheck looks up the place a phone named, so the review pages can show the place as our own data has it
// and warn the reviewer when what the phone sent differs (decision I-80; security review F41, F92, F94, F243, F249).
//
// Everything a phone sends about a place (its id, layer, name, source id and pin) is its own claim, checked for shape
// only. Photos, comments and corrections are published or applied by the id, so the reviewer must judge them by the
// place the id names, not by the name the phone put beside it. With the places database configured (PLACE_PAGES_DB)
// the id is looked up and our name, layer and pin are shown; without it the page says the name is as the phone sent
// it. Nothing is refused here: a phone with older data sends older names, so a difference is a warning only.
package placecheck

import (
	"context"
	"errors"
	"math"
	"strings"
	"unicode"

	"interestingrocks/internal/placepages"
	"interestingrocks/internal/reports"
)

// PosWarnM is how far the phone's pin may be from ours before the reviewer is warned.
const PosWarnM = 30

// Finder reads a place by id: *placepages.Source, or a test's own.
type Finder interface {
	Find(ctx context.Context, id string) (placepages.Place, error)
}

// Sent is what a phone said about a place.
type Sent struct {
	ID, Layer, Name, Src string
	Pos                  [2]float64
	HasPos               bool
}

// The warnings of a Result, as codes (the JSON carries them; the pages turn them into sentences).
const (
	WarnUnknown = "unknown" // our data has no place with this id
	WarnName    = "name"    // the phone's name for it differs from ours
	WarnLayer   = "layer"   // the phone's layer differs from ours
	WarnPos     = "pos"     // the phone's pin is more than PosWarnM from ours
	WarnSrc     = "src"     // the phone's source id differs from ours
)

// Result is a place as the reviewer is shown it.
type Result struct {
	// Checked is true when our data was asked; false without a places database (or when it could not be read), and
	// then Name, Layer and Pos are the phone's.
	Checked bool `json:"checked"`
	// Known is true when our data has the id (or an old id that now names another place).
	Known bool `json:"known"`
	// Name, Layer, Src and Pos: ours when Known, else as the phone sent them.
	Name   string     `json:"name"`
	Layer  string     `json:"layer"`
	Src    string     `json:"src,omitempty"`
	Pos    [2]float64 `json:"pos"`
	HasPos bool       `json:"-"`
	// Warnings are the codes above, in that order; none when nothing is wrong.
	Warnings []string `json:"warnings"`
	// OffM is how far the phone's pin is from ours, with WarnPos.
	OffM int64 `json:"offM,omitempty"`
	// Sent is what the phone said, for the warnings.
	Sent Sent `json:"-"`
	// Place is our own record, when Known: what the map says now, for the review pages.
	Place *placepages.Place `json:"-"`
}

// Has says whether the result carries a warning.
func (r Result) Has(code string) bool {
	for _, w := range r.Warnings {
		if w == code {
			return true
		}
	}
	return false
}

// Checker answers for one request, asking the database once per id.
type Checker struct {
	ctx   context.Context
	f     Finder
	cache map[string]found
}

type found struct {
	p   placepages.Place
	err error
}

// New makes a checker; f nil means there is no places database.
func New(ctx context.Context, f Finder) *Checker {
	return &Checker{ctx: ctx, f: f, cache: map[string]found{}}
}

func (c *Checker) find(id string) (placepages.Place, error) {
	if r, ok := c.cache[id]; ok {
		return r.p, r.err
	}
	p, err := c.f.Find(c.ctx, id)
	var moved *placepages.Moved
	if errors.As(err, &moved) {
		p, err = c.f.Find(c.ctx, moved.To)
	}
	c.cache[id] = found{p, err}
	return p, err
}

// Layer is a layer of our own data by its key; its key alone when there is no data to ask or it has no such layer.
func (c *Checker) Layer(key string) placepages.Layer {
	if c != nil {
		if f, ok := c.f.(interface {
			LayerOf(ctx context.Context, key string) (placepages.Layer, bool)
		}); ok {
			if l, ok := f.LayerOf(c.ctx, key); ok {
				return l
			}
		}
	}
	return placepages.Layer{Key: key, Name: key}
}

// Check is the place a phone named, as the reviewer is to see it. A nil checker has no database.
func (c *Checker) Check(s Sent) Result {
	r := Result{Name: s.Name, Layer: s.Layer, Src: s.Src, Pos: s.Pos, HasPos: s.HasPos, Warnings: []string{}, Sent: s}
	if c == nil || c.f == nil {
		return r
	}
	p, err := c.find(s.ID)
	switch {
	case err == nil:
	case errors.Is(err, placepages.ErrNotFound):
		r.Checked = true
		r.Warnings = append(r.Warnings, WarnUnknown)
		return r
	default:
		return r // no data to ask just now: as without a database
	}
	r.Checked, r.Known, r.Place = true, true, &p
	r.Name, r.Layer, r.Src = p.Name, p.Layer.Key, p.Src
	r.Pos, r.HasPos = [2]float64{float64(p.Lat5) / 1e5, float64(p.Lon5) / 1e5}, true
	if s.Name != "" && Fold(s.Name) != Fold(p.Name) {
		r.Warnings = append(r.Warnings, WarnName)
	}
	if s.Layer != "" && s.Layer != p.Layer.Key {
		r.Warnings = append(r.Warnings, WarnLayer)
	}
	if s.HasPos {
		if d := reports.DistanceM(s.Pos, r.Pos); d > PosWarnM {
			r.Warnings = append(r.Warnings, WarnPos)
			r.OffM = int64(math.Round(d))
		}
	}
	if s.Src != "" && p.Src != "" && s.Src != p.Src {
		r.Warnings = append(r.Warnings, WarnSrc)
	}
	return r
}

// Fold is a name for comparing: lower case, letters and digits only.
func Fold(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}
