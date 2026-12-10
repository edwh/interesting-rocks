// Package export writes the corrections file that scripts/layers/apply-corrections.mjs reads (design server.md
// 8.3, D-SRV-21): accepted corrections only, each exported once, grouped per place, with no email, handle, report
// id, user id or time other than the export's own.
package export

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"time"

	"interestingrocks/internal/places"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/store"
	"interestingrocks/internal/webtext"
)

// Format of the file. A file with new places or places removed (new-places.md 5.1) is VersionPlaces; one with
// neither is exactly what it was before them, Version.
const (
	AppName       = "Interesting Rocks"
	Version       = 2
	VersionPlaces = 3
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
	// ErrNothing: no correction is waiting.
	ErrNothing = errors.New("export: no new corrections")
	// ErrRefused: a move ends outside the UK and Ireland box or is longer than 50 km; nothing is marked.
	ErrRefused = errors.New("export: refused")
	// ErrNoBatch: --redo names a batch that does not exist.
	ErrNoBatch = errors.New("export: no such batch")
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
}

// File is the whole file.
type File struct {
	App      string         `json:"app"`
	Site     string         `json:"site"`
	Exported string         `json:"exported"`
	Version  int            `json:"version"`
	Changes  []Change       `json:"changes"`
	Places   []AddedPlace   `json:"places,omitempty"`
	Removed  []RemovedPlace `json:"removed,omitempty"`
}

// AddedPlace is an accepted new place (new-places.md 5.1): the reviewer's values, the day of acceptance, and the
// published description only when written. Nothing of its sender.
type AddedPlace struct {
	ID    string     `json:"id"`
	Layer string     `json:"layer"`
	Name  string     `json:"name"`
	LL    [2]float64 `json:"ll"`
	About string     `json:"about,omitempty"`
	Added string     `json:"added"`
}

// RemovedPlace is an added place taken off the map after it was exported.
type RemovedPlace struct {
	ID    string `json:"id"`
	Layer string `json:"layer"`
}

// Summary is what the command prints.
type Summary struct {
	Rows, Places, Moves, Gone, Access, Notes int
	LargestMoveM                             int64
	PlacesAdded, PlacesRemoved               int
}

func (s Summary) String() string {
	line := fmt.Sprintf("changes %d, places %d, moves %d, gone %d, access %d, notes published %d, largest move %d m",
		s.Rows, s.Places, s.Moves, s.Gone, s.Access, s.Notes, s.LargestMoveM)
	if s.PlacesAdded > 0 || s.PlacesRemoved > 0 {
		line += fmt.Sprintf(", places added %d, places removed %d", s.PlacesAdded, s.PlacesRemoved)
	}
	return line
}

// addPlaces puts the new and removed places into the file and the summary, and makes it VersionPlaces when there
// is either.
func addPlaces(f *File, sum *Summary, added, removed []places.Item) {
	for _, it := range added {
		name, layer := it.Shown()
		p := AddedPlace{ID: it.PlaceID(), Layer: layer, Name: name, LL: it.At()}
		if it.About != nil {
			p.About = *it.About
		}
		if it.DecidedAt != nil {
			p.Added = places.DayOf(*it.DecidedAt)
		}
		f.Places = append(f.Places, p)
	}
	for _, it := range removed {
		_, layer := it.Shown()
		f.Removed = append(f.Removed, RemovedPlace{ID: it.PlaceID(), Layer: layer})
	}
	sum.PlacesAdded, sum.PlacesRemoved = len(added), len(removed)
	if len(added) > 0 || len(removed) > 0 {
		f.Version = VersionPlaces
	}
}

type movePayload struct {
	From   [2]float64 `json:"from"`
	To     [2]float64 `json:"to"`
	MovedM int64      `json:"movedM"`
}

var setKey = map[string]string{"name": "name", "kind": "kind", "year": "year", "artist": "artist", "description": "about"}

// Build applies the mapping of design 8.3 to corrections rows. Rows are grouped by (layer, place id) and read in
// decided_at order, ties by id; changes are sorted by layer then id.
func Build(rows []Row, exported time.Time, site string) (File, Summary, error) {
	f := File{App: AppName, Site: site, Exported: exported.UTC().Format("2006-01-02T15:04:05.000Z"), Version: Version, Changes: []Change{}}
	var sum Summary
	groups := map[[2]string][]Row{}
	for _, r := range rows {
		k := [2]string{r.Layer, r.PlaceID}
		groups[k] = append(groups[k], r)
	}
	keys := make([][2]string, 0, len(groups))
	for k := range groups {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i][0] != keys[j][0] {
			return keys[i][0] < keys[j][0]
		}
		return keys[i][1] < keys[j][1]
	})
	for _, k := range keys {
		g := groups[k]
		sort.SliceStable(g, func(i, j int) bool {
			if g[i].DecidedAt != g[j].DecidedAt {
				return g[i].DecidedAt < g[j].DecidedAt
			}
			return g[i].ID < g[j].ID
		})
		c := Change{ID: k[1], Layer: k[0], Name: g[len(g)-1].PlaceName, N: len(g)}
		var goneState any // nil, a day string, or false
		goneSeen := false
		lastRule := ""       // "gone" or "access": the latest of the two
		lastAccess := Row{}  // the latest access row
		accessValue := ""    // its value
		var published []Note // note rows in order
		for _, r := range g {
			if r.PlaceSrc != "" {
				c.Src = r.PlaceSrc
			}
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
		// A name change on a place whose id is its name's slug would change the id: left out (design 8.4).
		if _, ok := c.Set["name"]; ok && reports.NameChangesID(c.ID, c.Name) {
			delete(c.Set, "name")
		}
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

// Options of a run of the command.
type Options struct {
	Out    string // the file to write; "" for <dir>/corrections-<UTC yyyymmdd-hhmmss>.json
	Dir    string // EXPORT_DIR
	Site   string
	DryRun bool  // print the file, mark nothing
	Redo   int64 // rewrite this batch (0: a new export)
}

const rowSelect = `SELECT id, place_id, layer, place_name, COALESCE(place_src, ''), kind, payload, day, decided_at FROM corrections`

func init() {
	store.RegisterQuery("export.open", openSQL)
	store.RegisterQuery("export.batch", batchSQL)
}

const (
	openSQL  = rowSelect + ` WHERE exported_in IS NULL ORDER BY decided_at, id`
	batchSQL = rowSelect + ` WHERE exported_in = ? ORDER BY decided_at, id`
)

func readRows(ctx context.Context, q interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, query string, args ...any) ([]Row, error) {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Row
	for rows.Next() {
		var r Row
		if err := rows.Scan(&r.ID, &r.PlaceID, &r.Layer, &r.PlaceName, &r.PlaceSrc, &r.Kind, &r.Payload, &r.Day, &r.DecidedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// Result says what a run did.
type Result struct {
	Path    string
	Batch   int64
	Summary Summary
}

func writeFile(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		os.Remove(tmp)
		return err
	}
	if err := os.Chmod(tmp, 0o600); err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, path)
}

// Run exports the corrections not yet exported in one transaction: read, build, write the file, record the batch
// and mark the rows. If the file cannot be written nothing is marked. With DryRun the file goes to stdout and
// nothing is written or marked. With Redo the batch's file is written again from its rows.
func Run(ctx context.Context, db *store.DB, now time.Time, o Options, stdout io.Writer) (Result, error) {
	path := o.Out
	if path == "" {
		path = filepath.Join(o.Dir, "corrections-"+now.UTC().Format("20060102-150405")+".json")
	}
	if o.Redo > 0 {
		var n int
		if err := db.R.QueryRowContext(ctx, `SELECT count(*) FROM export_batches WHERE id = ?`, o.Redo).Scan(&n); err != nil {
			return Result{}, err
		}
		if n == 0 {
			return Result{}, ErrNoBatch
		}
		rows, err := readRows(ctx, db.R, batchSQL, o.Redo)
		if err != nil {
			return Result{}, err
		}
		f, sum, err := Build(rows, now, o.Site)
		if err != nil {
			return Result{}, err
		}
		added, removed, err := places.InBatch(ctx, db.R, o.Redo)
		if err != nil {
			return Result{}, err
		}
		addPlaces(&f, &sum, added, removed)
		if o.DryRun {
			_, err = stdout.Write(Encode(f))
			return Result{Batch: o.Redo, Summary: sum}, err
		}
		return Result{Path: path, Batch: o.Redo, Summary: sum}, writeFile(path, Encode(f))
	}
	var res Result
	written := false
	err := db.Tx(ctx, func(tx *sql.Tx) error {
		rows, err := readRows(ctx, tx, openSQL)
		if err != nil {
			return err
		}
		added, removed, err := places.ForExport(ctx, tx)
		if err != nil {
			return err
		}
		if len(rows) == 0 && len(added) == 0 && len(removed) == 0 {
			return ErrNothing
		}
		f, sum, err := Build(rows, now, o.Site)
		if err != nil {
			return err
		}
		addPlaces(&f, &sum, added, removed)
		res.Summary = sum
		data := Encode(f)
		if o.DryRun {
			_, err := stdout.Write(data)
			if err == nil {
				err = errDryRun
			}
			return err
		}
		if err := writeFile(path, data); err != nil {
			return fmt.Errorf("write %s: %w", path, err)
		}
		written = true
		r, err := tx.ExecContext(ctx, `INSERT INTO export_batches(created_at, changes, file) VALUES (?, ?, ?)`, now.Unix(), len(f.Changes), filepath.Base(path))
		if err != nil {
			return err
		}
		res.Batch, _ = r.LastInsertId()
		for _, r := range rows {
			if _, err := tx.ExecContext(ctx, `UPDATE corrections SET exported_in = ? WHERE id = ? AND exported_in IS NULL`, res.Batch, r.ID); err != nil {
				return err
			}
		}
		if err := places.MarkExported(ctx, tx, res.Batch, added, removed); err != nil {
			return err
		}
		res.Path = path
		return nil
	})
	if errors.Is(err, errDryRun) {
		return res, nil
	}
	if err != nil && written {
		os.Remove(path) // nothing was marked, so the file must not stand as an export
	}
	if err != nil {
		return Result{}, err
	}
	return res, nil
}

var errDryRun = errors.New("dry run")
