// Package export gives the accepted corrections that belong on the map, as the file scripts/layers/apply-corrections.mjs
// reads (design server.md 8.3, D-SRV-21, decision I-97): every one of them each time, grouped per place, with no email,
// handle, report id, user id or time other than the export's own; and records which are live once the data that holds
// them has been published and read back.
package export

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"interestingrocks/internal/reports"
	"interestingrocks/internal/store"
	"interestingrocks/internal/webtext"
)

// Format of the file. It holds the corrections only: the places people add are published by places-current and
// places-published (new-places.md 5.1, decision I-92), not by this file. Files of version 3, written before, also held
// "places" and "removed"; apply-corrections.mjs still reads them.
const (
	AppName = "Interesting Rocks"
	Version = 2
)

// restrictedNote is the dated note a restricted access adds (design 8.3). The words are the catalogue's when it
// has them.
func restrictedNote() string {
	if s, ok := webtext.Lookup("page.export.restricted_note"); ok {
		return s
	}
	return "No public access when reported."
}

// Errors of the command.
var (
	// ErrRefused: a move ends outside the UK and Ireland box or is longer than 50 km; the list is refused whole.
	ErrRefused = errors.New("export: refused")
)

// Row is one corrections row.
type Row struct {
	ID        int64
	PlaceID   string
	Layer     string
	PlaceName string
	PlaceSrc  string
	Kind      string
	Payload   string
	Day       string
	DecidedAt int64
}

// Note is a dated note of the file.
type Note struct {
	D    string `json:"d"`
	Text string `json:"text"`
}

// Change is one place's entry; the field order is the file's key order.
type Change struct {
	ID     string            `json:"id"`
	Layer  string            `json:"layer"`
	Name   string            `json:"name"`
	Src    string            `json:"src,omitempty"`
	From   *[2]float64       `json:"from,omitempty"`
	To     *[2]float64       `json:"to,omitempty"`
	Moved  string            `json:"moved,omitempty"`
	Gone   any               `json:"gone,omitempty"`
	Access string            `json:"access,omitempty"`
	Set    map[string]string `json:"set,omitempty"`
	Notes  []Note            `json:"notes,omitempty"`
	N      int               `json:"n"`
	// Decided is the day of the group's latest decision: the date apply-corrections.mjs writes on the correction, the same
	// each time the list is asked for.
	Decided string `json:"decided,omitempty"`
	// Rows are the corrections whose value this change carries, by number, with the key that carries each. One that a later
	// decision replaced with another value is not among them: the map does not say what it said.
	Rows []RowRef `json:"rows,omitempty"`
}

// RowRef is one correction in effect: its number, and "to", "gone", "access", "note" or "set.<field>".
type RowRef struct {
	ID int64  `json:"id"`
	As string `json:"as"`
}

// File is the whole file.
type File struct {
	App      string   `json:"app"`
	Site     string   `json:"site"`
	Exported string   `json:"exported"`
	Version  int      `json:"version"`
	Changes  []Change `json:"changes"`
}

// Summary is what the command prints.
type Summary struct {
	Rows, Places, Moves, Gone, Access, Notes int
	LargestMoveM                             int64
}

func (s Summary) String() string {
	line := fmt.Sprintf("changes %d, places %d, moves %d, gone %d, access %d, notes published %d, largest move %d m",
		s.Rows, s.Places, s.Moves, s.Gone, s.Access, s.Notes, s.LargestMoveM)
	return line
}

type movePayload struct {
	From   [2]float64 `json:"from"`
	To     [2]float64 `json:"to"`
	MovedM int64      `json:"movedM"`
}

var setKey = map[string]string{"name": "name", "kind": "kind", "year": "year", "artist": "artist", "description": "about"}

// Build applies the mapping of design 8.3 to corrections rows. Rows are grouped by (layer, place id, source id) and
// read in decided_at order, ties by id; changes are sorted by layer, id, then source id. A source id is the sender's
// own, so rows that name different ones are never one change: one row's source cannot carry other people's
// corrections to another record (security review F34, F243). The name is the rows' own when they agree, and all of
// their names, in order, when they do not, so that apply-corrections.mjs warns that the name differs.
func Build(rows []Row, exported time.Time, site string) (File, Summary, error) {
	f := File{App: AppName, Site: site, Exported: exported.UTC().Format("2006-01-02T15:04:05.000Z"), Version: Version, Changes: []Change{}}
	var sum Summary
	groups := map[[3]string][]Row{}
	for _, r := range rows {
		k := [3]string{r.Layer, r.PlaceID, r.PlaceSrc}
		groups[k] = append(groups[k], r)
	}
	keys := make([][3]string, 0, len(groups))
	for k := range groups {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		for n := range 3 {
			if keys[i][n] != keys[j][n] {
				return keys[i][n] < keys[j][n]
			}
		}
		return false
	})
	for _, k := range keys {
		g := groups[k]
		sort.SliceStable(g, func(i, j int) bool {
			if g[i].DecidedAt != g[j].DecidedAt {
				return g[i].DecidedAt < g[j].DecidedAt
			}
			return g[i].ID < g[j].ID
		})
		c := Change{ID: k[1], Layer: k[0], Name: groupName(g), Src: k[2], N: len(g)}
		var goneState any // nil, a day string, or false
		goneSeen := false
		lastRule := ""       // "gone" or "access": the latest of the two
		lastAccess := Row{}  // the latest access row
		accessValue := ""    // its value
		var published []Note // note rows in order
		for _, r := range g {
			switch r.Kind {
			case "move":
				var p movePayload
				if err := json.Unmarshal([]byte(r.Payload), &p); err != nil {
					return File{}, Summary{}, fmt.Errorf("correction %d: %w", r.ID, err)
				}
				moved := reports.DistanceM(p.From, p.To)
				if !reports.InBox(p.To[0], p.To[1]) || math.IsNaN(moved) || moved > reports.MaxMoveM {
					return File{}, Summary{}, fmt.Errorf("%w: correction %d moves %s/%s to %v", ErrRefused, r.ID, r.Layer, r.PlaceID, p.To)
				}
				if c.From == nil {
					from := p.From
					c.From = &from
				}
				to := p.To
				c.To = &to
				c.Moved = r.Day
				sum.Moves++
				if m := int64(math.Round(moved)); m > sum.LargestMoveM {
					sum.LargestMoveM = m
				}
			case "gone":
				goneState, goneSeen, lastRule = r.Day, true, "gone"
				sum.Gone++
			case "access":
				var p struct {
					Value string `json:"value"`
				}
				if err := json.Unmarshal([]byte(r.Payload), &p); err != nil {
					return File{}, Summary{}, fmt.Errorf("correction %d: %w", r.ID, err)
				}
				if goneSeen {
					goneState = false
				}
				lastRule, lastAccess, accessValue = "access", r, p.Value
				sum.Access++
			case "set":
				var p struct{ Field, Text string }
				if err := json.Unmarshal([]byte(r.Payload), &p); err != nil {
					return File{}, Summary{}, fmt.Errorf("correction %d: %w", r.ID, err)
				}
				key, ok := setKey[p.Field]
				if !ok {
					continue
				}
				if c.Set == nil {
					c.Set = map[string]string{}
				}
				c.Set[key] = p.Text
			case "note":
				var p struct{ Text string }
				if err := json.Unmarshal([]byte(r.Payload), &p); err != nil {
					return File{}, Summary{}, fmt.Errorf("correction %d: %w", r.ID, err)
				}
				published = append(published, Note{D: r.Day, Text: p.Text})
				sum.Notes++
			}
		}
		// A name change on a place whose id is its name's slug would change the id (design 8.4). Whether it is so is
		// decided by apply-corrections.mjs from the built record's name, never here from the name a sender typed
		// (security review F269): the change is carried, and that script leaves it out and says so.
		if len(c.Set) == 0 {
			c.Set = nil
		}
		c.Gone = goneState
		c.Notes = published
		if lastRule == "access" {
			switch accessValue {
			case "open", "limited":
				c.Access = accessValue
			case "restricted":
				c.Access = "limited"
				c.Notes = append(c.Notes, Note{D: lastAccess.Day, Text: restrictedNote()})
			}
		}
		c.Decided = time.Unix(g[len(g)-1].DecidedAt, 0).UTC().Format("2006-01-02")
		c.Rows = inEffect(g, c, lastRule, accessValue)
		sum.Rows += len(g)
		sum.Places++
		f.Changes = append(f.Changes, c)
	}
	return f, sum, nil
}

// Encode writes the file as indented JSON with a final line feed, characters as UTF-8.
func Encode(f File) []byte {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", " ")
	if err := enc.Encode(f); err != nil {
		panic(err)
	}
	return b.Bytes()
}

// inEffect lists the rows of a group whose value the change carries.
func inEffect(g []Row, c Change, lastRule, accessValue string) []RowRef {
	var out []RowRef
	for _, r := range g {
		as := ""
		switch r.Kind {
		case "move":
			var p movePayload
			if json.Unmarshal([]byte(r.Payload), &p) == nil && c.To != nil && p.To == *c.To {
				as = "to"
			}
		case "gone":
			if lastRule == "gone" {
				as = "gone"
			}
		case "access":
			var p struct {
				Value string `json:"value"`
			}
			if json.Unmarshal([]byte(r.Payload), &p) == nil && lastRule == "access" && p.Value == accessValue {
				as = "access"
			}
		case "set":
			var p struct{ Field, Text string }
			if json.Unmarshal([]byte(r.Payload), &p) == nil && setKey[p.Field] != "" && c.Set[setKey[p.Field]] == p.Text {
				as = "set." + setKey[p.Field]
			}
		case "note":
			as = "note"
		}
		if as != "" {
			out = append(out, RowRef{ID: r.ID, As: as})
		}
	}
	return out
}

const (
	currentSQL = `SELECT id, place_id, layer, place_name, COALESCE(place_src, ''), kind, payload, day, decided_at FROM corrections ORDER BY decided_at, id`
	liveSQL    = `UPDATE corrections SET exported_in = ? WHERE id = ? AND exported_in IS NULL`
	notLiveSQL = `SELECT count(*) FROM corrections WHERE id = ? AND exported_in IS NULL`
)

func init() {
	store.RegisterQuery("export.current", currentSQL)
	store.RegisterQuery("export.live", liveSQL)
	store.RegisterQuery("export.not_live", notLiveSQL)
}

// Current is every accepted correction that belongs on the map now, live already or not (corrections-current). It changes
// nothing: the caller replaces its whole list with it, so one that was undone comes off, and a run that fails loses nothing.
func Current(ctx context.Context, db *store.DB, now time.Time, site string) (File, Summary, error) {
	rows, err := db.R.QueryContext(ctx, currentSQL)
	if err != nil {
		return File{}, Summary{}, err
	}
	defer rows.Close()
	var all []Row
	for rows.Next() {
		var r Row
		if err := rows.Scan(&r.ID, &r.PlaceID, &r.Layer, &r.PlaceName, &r.PlaceSrc, &r.Kind, &r.Payload, &r.Day, &r.DecidedAt); err != nil {
			return File{}, Summary{}, err
		}
		all = append(all, r)
	}
	if err := rows.Err(); err != nil {
		return File{}, Summary{}, err
	}
	return Build(all, now, site)
}

// PublishedMax bounds the list corrections-published reads.
const PublishedMax = 100000

// Published records, in one transaction, that the data now live holds the corrections ids (corrections-published): it is what
// lets the app thank the person who sent each. It returns how many are newly live. One undone since the list was made is
// passed over, since its row is gone; the same list twice changes nothing the second time.
func Published(ctx context.Context, db *store.DB, now time.Time, ids []int64) (n int, err error) {
	if len(ids) > PublishedMax {
		return 0, fmt.Errorf("the list has %d ids, more than %d", len(ids), PublishedMax)
	}
	err = db.Tx(ctx, func(tx *sql.Tx) error {
		n = 0
		fresh := make([]int64, 0, len(ids))
		seen := map[int64]bool{}
		for _, id := range ids {
			var c int
			if e := tx.QueryRowContext(ctx, notLiveSQL, id).Scan(&c); e != nil {
				return e
			}
			if c == 1 && !seen[id] {
				seen[id] = true
				fresh = append(fresh, id)
			}
		}
		if len(fresh) == 0 {
			return nil
		}
		r, e := tx.ExecContext(ctx, `INSERT INTO export_batches(created_at, changes, file) VALUES (?, ?, 'corrections-published')`, now.Unix(), len(fresh))
		if e != nil {
			return e
		}
		batch, e := r.LastInsertId()
		if e != nil {
			return e
		}
		for _, id := range fresh {
			if _, e := tx.ExecContext(ctx, liveSQL, batch, id); e != nil {
				return e
			}
		}
		n = len(fresh)
		return nil
	})
	if err != nil {
		return 0, err
	}
	return n, nil
}

// groupName is the name of a change: the rows' own when they agree, else each of their names once, in order, with " | "
// between them.
func groupName(g []Row) string {
	var names []string
	seen := map[string]bool{}
	for _, r := range g {
		if !seen[r.PlaceName] {
			seen[r.PlaceName] = true
			names = append(names, r.PlaceName)
		}
	}
	return strings.Join(names, " | ")
}
