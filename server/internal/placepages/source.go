// Package placepages makes the website's page for one place, /place/<id>, and the picture shown with a link to it on
// Facebook, WhatsApp and the like (docs/app/design/server.md section 17). It reads the app's own places database,
// opened read-only, and holds no net/http: package api asks it for a page or a picture and sends it.
package placepages

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite" // the database driver
)

var (
	// ErrNotFound: no place has this id.
	ErrNotFound = errors.New("placepages: no such place")
	// ErrUnavailable: the places database is not there, or is not one this server can read.
	ErrUnavailable = errors.New("placepages: the places database cannot be read")
)

// Moved says the place now has another id (the database's id_aliases).
type Moved struct{ To string }

func (m *Moved) Error() string { return "placepages: the place is now " + m.To }

// idRE is the shape of a place's id, the same as core/src/places/id.ts.
var idRE = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,79}$`)

// IsID says whether id has the shape of a place's id.
func IsID(id string) bool { return idRE.MatchString(id) }

// Layer is what a place's page needs of its layer.
type Layer struct {
	Key, Name, Icon, Color, Ink, Attribution string
	Kinds                                    map[string]string // grade -> kind, for layers whose records leave the kind out
}

// Place is one record of the places database.
type Place struct {
	ID, Name, Kind, Grade, Where          string
	Group, Artist, Author, Year           string
	About, Note, URL, Grid, Wikidata, Src string
	Tier, Access, Lat5, Lon5, Count       int
	Approx                                bool
	Layer                                 Layer
	// Near is a town or village within 2 km, from the nearest record that names one, when the place itself does not.
	Near string
	// Total is how many places the database holds.
	Total int
}

// recheck is how often the file is looked at again: new data is put in place by moving a new file over the old one.
const recheck = 10 * time.Second

type stamp struct {
	mod  time.Time
	size int64
}

// Source reads the places database at one path and follows the file when it is replaced.
type Source struct {
	path string
	now  func() time.Time

	mu      sync.RWMutex // held for reading during a lookup, for writing while the file is changed over
	db      *sql.DB
	stamp   stamp
	checked time.Time
	layers  map[int]Layer
	total   int
	grid    grid
}

// grid is how the database numbers the squares places are filed under (its meta table).
type grid struct{ lat0, lon0, dLat, dLon, stride int }

// NewSource reads the database at path. Nothing is opened until the first lookup.
func NewSource(path string, now func() time.Time) *Source { return &Source{path: path, now: now} }

// Close closes the database.
func (s *Source) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return nil
	}
	err := s.db.Close()
	s.db = nil
	return err
}

// refresh opens the file the first time, and again when it has been replaced. A file that has gone away, or one that
// cannot be read, leaves the open one in use.
func (s *Source) refresh(ctx context.Context) error {
	now := s.now()
	s.mu.RLock()
	due := s.db == nil || now.Sub(s.checked) >= recheck || now.Before(s.checked)
	s.mu.RUnlock()
	if !due {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	keep := func(err error) error {
		s.checked = now
		if s.db != nil {
			return nil
		}
		return fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	fi, err := os.Stat(s.path)
	if err != nil {
		return keep(err)
	}
	st := stamp{fi.ModTime(), fi.Size()}
	if s.db != nil && st == s.stamp {
		s.checked = now
		return nil
	}
	next := &Source{path: s.path}
	if err := next.open(ctx); err != nil {
		return keep(err)
	}
	if s.db != nil {
		s.db.Close()
	}
	s.db, s.stamp, s.checked, s.layers, s.total, s.grid = next.db, st, now, next.layers, next.total, next.grid
	return nil
}

// dsn opens the file read-only and as one that never changes under the reader, which needs no lock and no file
// beside it; a small page cache for each of the two connections.
func dsn(path string) string {
	q := url.Values{"mode": {"ro"}, "immutable": {"1"}, "_pragma": {"query_only(1)", "cache_size(-2000)"}}
	return "file:" + (&url.URL{Path: path}).EscapedPath() + "?" + q.Encode()
}

func (s *Source) open(ctx context.Context) error {
	db, err := sql.Open("sqlite", dsn(s.path))
	if err != nil {
		return err
	}
	db.SetMaxOpenConns(2)
	db.SetMaxIdleConns(2)
	s.db = db
	if err := s.readHead(ctx); err != nil {
		db.Close()
		s.db = nil
		return err
	}
	return nil
}

func (s *Source) readHead(ctx context.Context) error {
	meta := map[string]string{}
	rows, err := s.db.QueryContext(ctx, `SELECT key, value FROM meta`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return err
		}
		meta[k] = v
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if v := meta["schema_version"]; v != "1" {
		return fmt.Errorf("the places database has schema version %q, not 1", v)
	}
	num := func(k string) int { n, _ := strconv.Atoi(meta[k]); return n }
	s.total = num("place_count")
	s.grid = grid{num("grid_origin_lat5"), num("grid_origin_lon5"), num("grid_lat_e5"), num("grid_lon_e5"), num("grid_stride")}

	s.layers = map[int]Layer{}
	lr, err := s.db.QueryContext(ctx, `SELECT idx, key, name, icon, color, ink, attribution, coalesce(kinds, '') FROM layers`)
	if err != nil {
		return err
	}
	defer lr.Close()
	for lr.Next() {
		var idx int
		var l Layer
		var kinds string
		if err := lr.Scan(&idx, &l.Key, &l.Name, &l.Icon, &l.Color, &l.Ink, &l.Attribution, &kinds); err != nil {
			return err
		}
		if kinds != "" {
			_ = json.Unmarshal([]byte(kinds), &l.Kinds) // a layer without readable kinds shows none
		}
		s.layers[idx] = l
	}
	return lr.Err()
}

// LayerOf is a layer by its key, false when the database has none or cannot be read.
func (s *Source) LayerOf(ctx context.Context, key string) (Layer, bool) {
	if s.refresh(ctx) != nil {
		return Layer{}, false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, l := range s.layers {
		if l.Key == key {
			return l, true
		}
	}
	return Layer{}, false
}

// Find reads one place. ErrNotFound: no place has the id. *Moved: it has another id now. ErrUnavailable: there is no
// database to ask.
func (s *Source) Find(ctx context.Context, id string) (Place, error) {
	if !IsID(id) {
		return Place{}, ErrNotFound
	}
	if err := s.refresh(ctx); err != nil {
		return Place{}, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.db == nil {
		return Place{}, ErrUnavailable
	}
	p := Place{Total: s.total}
	var layer, cell int
	err := s.db.QueryRowContext(ctx, `SELECT p.id, p.layer, p.tier, p.access, coalesce(p.approx, 0), p.lat5, p.lon5, p.cell, p.name,
		coalesce(p.kind, ''), coalesce(p.grade, ''), coalesce(p.place, ''),
		coalesce(d.group_name, ''), coalesce(d.artist, ''), coalesce(d.author, ''), coalesce(d.year, ''), coalesce(d.about, ''),
		coalesce(d.note, ''), coalesce(d.url, ''), coalesce(d.grid, ''), coalesce(d.wikidata, ''), coalesce(d.src, ''), coalesce(d.item_count, 0)
		FROM places p LEFT JOIN place_detail d ON d.n = p.n WHERE p.id = ?`, id).Scan(
		&p.ID, &layer, &p.Tier, &p.Access, &p.Approx, &p.Lat5, &p.Lon5, &cell, &p.Name, &p.Kind, &p.Grade, &p.Where,
		&p.Group, &p.Artist, &p.Author, &p.Year, &p.About, &p.Note, &p.URL, &p.Grid, &p.Wikidata, &p.Src, &p.Count)
	if errors.Is(err, sql.ErrNoRows) {
		return Place{}, s.moved(ctx, id)
	}
	if err != nil {
		return Place{}, err
	}
	p.Layer = s.layers[layer]
	p.tidy()
	if p.Where == "" {
		if p.Near, err = s.near(ctx, p.Lat5, p.Lon5, cell); err != nil {
			return Place{}, err
		}
	}
	return p, nil
}

// OldIDs are the ids the database's id_aliases lead from to id: what a phone with older data may still call the place.
// None when there is no database to ask.
func (s *Source) OldIDs(ctx context.Context, id string) ([]string, error) {
	if err := s.refresh(ctx); err != nil {
		return nil, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.db == nil {
		return nil, ErrUnavailable
	}
	rows, err := s.db.QueryContext(ctx, `SELECT old_id FROM id_aliases WHERE id = ? ORDER BY old_id LIMIT 100`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var old string
		if err := rows.Scan(&old); err != nil {
			return nil, err
		}
		if IsID(old) {
			out = append(out, old)
		}
	}
	return out, rows.Err()
}

func (s *Source) moved(ctx context.Context, id string) error {
	var to string
	err := s.db.QueryRowContext(ctx, `SELECT a.id FROM id_aliases a JOIN places p ON p.id = a.id WHERE a.old_id = ?`, id).Scan(&to)
	switch {
	case errors.Is(err, sql.ErrNoRows), err == nil && !IsID(to):
		return ErrNotFound
	case err != nil:
		return err
	}
	return &Moved{To: to}
}

// nearM is how far a town or village named by another record may be.
const nearM = 2000

// townRE is a place text that names a town or village and its county: "Chipping, Lancashire".
var townRE = regexp.MustCompile(`^\p{Lu}[\p{L}'’ -]{1,30}, \p{Lu}[\p{L}'’ -]{2,30}$`)

// streetRE finds the texts that name a street or a building instead ("Park Place, Exeter").
var streetRE = regexp.MustCompile(`(?i)\b(street|st|road|rd|lane|avenue|drive|close|terrace|square|circus|place|court|crescent|row|walk|way|quay|pier|station|railway|hall|house|hotel|inn|pub|farm|lodge|school|college|university|hospital|church|chapel|abbey|cemetery|theatre|museum|library|gallery|centre|park|gardens?|sands|beach|airport|works|side)\b`)

// near finds the nearest record within nearM that names a town or village.
func (s *Source) near(ctx context.Context, lat5, lon5, cell int) (string, error) {
	g := s.grid
	if g.dLat <= 0 || g.dLon <= 0 || g.stride <= 0 {
		return "", nil
	}
	perLat := 1.11195 // metres in a hundred-thousandth of a degree of latitude
	perLon := perLat * math.Cos(float64(lat5)/1e5*math.Pi/180)
	up := int(math.Ceil(nearM / (perLat * float64(g.dLat))))
	across := int(math.Ceil(nearM / (perLon * float64(g.dLon))))
	best, name := math.Inf(1), ""
	for y := -up; y <= up; y++ {
		mid := cell + y*g.stride
		if err := func() error {
			rows, err := s.db.QueryContext(ctx, `SELECT lat5, lon5, place FROM places WHERE cell BETWEEN ? AND ? AND place IS NOT NULL`, mid-across, mid+across)
			if err != nil {
				return err
			}
			defer rows.Close()
			for rows.Next() {
				var la, lo int
				var text string
				if err := rows.Scan(&la, &lo, &text); err != nil {
					return err
				}
				if d := math.Hypot(float64(la-lat5)*perLat, float64(lo-lon5)*perLon); d < best && d <= nearM && townRE.MatchString(text) && !streetRE.MatchString(text) {
					best, name = d, text
				}
			}
			return rows.Err()
		}(); err != nil {
			return "", err
		}
	}
	return once(name), nil
}

// once says a place text whose two halves are the same only once: "Edinburgh, Edinburgh".
func once(text string) string {
	if a, b, ok := strings.Cut(text, ", "); ok && strings.EqualFold(a, b) {
		return a
	}
	return text
}
