// Package datareview holds the data changes that the weekly source check (scripts/checker) keeps back for the owner,
// and his yes or no to each (decision I-93). The check replaces the whole list with Put and reads the answers with
// Answers, both through rocks-server review-data over ssh; the review page /review/data shows the list with Load and
// records an answer with Answer. An answer is for one version of one key: it counts only while that version is the
// one listed. It has no net/http in it, and nothing here logs a key or a place id.
package datareview

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"interestingrocks/internal/store"
)

// Bounds of a list.
const (
	MaxBytes    = 4 << 20 // the whole list as JSON
	MaxItems    = 5000
	maxShort    = 200  // id, name, now, layerName
	maxSentence = 1000 // why, suggestion
	maxGroup    = 200
	maxURL      = 2000
	// AnswerKept is how long an answer is kept after it was given; the check reads it well before.
	AnswerKept = 180 * 24 * time.Hour
)

const metaRun = "review_data_run"

// Kinds of item.
var Kinds = []string{"changed", "removed", "merged", "reidentified", "layer"}

var (
	keyRE     = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$`)
	versionRE = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	layerRE   = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,63}$`)
	runRE     = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_:.-]{0,63}$`)
)

func init() {
	store.RegisterQuery("datareview.load", loadSQL)
	store.RegisterQuery("datareview.answers", answersSQL)
	store.RegisterQuery("datareview.run", runSQL)
}

const (
	loadSQL = `SELECT h.item, a.version, a.answer, a.at FROM data_held h LEFT JOIN data_answers a ON a.key = h.key ORDER BY h.pos`
	// answersSQL is every answer kept: one for each key, the latest.
	answersSQL = `SELECT key, version, answer, at FROM data_answers ORDER BY key`
	runSQL     = `SELECT value FROM meta WHERE key = 'review_data_run'`
)

// Item is one change kept back. Everything but Key, Version, Kind and Layer is text from outside, to be escaped.
type Item struct {
	Key        string      `json:"key"`
	Version    string      `json:"version"`
	Layer      string      `json:"layer"`
	LayerName  string      `json:"layerName,omitempty"`
	Kind       string      `json:"kind"`
	ID         string      `json:"id,omitempty"`
	Name       string      `json:"name,omitempty"`
	Now        string      `json:"now,omitempty"`
	LL         *[2]float64 `json:"ll,omitempty"`
	LLNow      *[2]float64 `json:"llNow,omitempty"`
	DistanceM  *float64    `json:"distanceM,omitempty"`
	Why        string      `json:"why,omitempty"`
	Suggestion string      `json:"suggestion,omitempty"`
	Suggested  string      `json:"suggested,omitempty"`
	URL        string      `json:"url,omitempty"`
	Group      string      `json:"group,omitempty"`
}

// List is what the check puts.
type List struct {
	Run   string `json:"run"`
	Items []Item `json:"items"`
}

// ItemError names the item that was refused (its place in the list, from 1) and why. Key is left empty when it
// holds a place id that must stay out of logs.
type ItemError struct {
	N      int
	Key    string
	Reason string
}

func (e *ItemError) Error() string {
	if e.Key != "" {
		return fmt.Sprintf("item %d (%s): %s", e.N, e.Key, e.Reason)
	}
	return fmt.Sprintf("item %d: %s", e.N, e.Reason)
}

// ErrBad is a list that is not JSON of the right shape, or too big.
var ErrBad = errors.New("review data: bad list")

// Parse reads and checks a whole list. Any fault refuses the whole list, with an *ItemError for an item.
func Parse(r io.Reader) (List, error) {
	b, err := io.ReadAll(io.LimitReader(r, MaxBytes+1))
	if err != nil {
		return List{}, err
	}
	if len(b) > MaxBytes {
		return List{}, fmt.Errorf("%w: more than %d bytes", ErrBad, MaxBytes)
	}
	if !utf8.Valid(b) {
		return List{}, fmt.Errorf("%w: not UTF-8", ErrBad)
	}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	var l List
	if err := dec.Decode(&l); err != nil {
		return List{}, fmt.Errorf("%w: %v", ErrBad, err)
	}
	if dec.More() {
		return List{}, fmt.Errorf("%w: more after the list", ErrBad)
	}
	if !runRE.MatchString(l.Run) {
		return List{}, fmt.Errorf("%w: run must be a short name such as 2026-12-29-2146", ErrBad)
	}
	if l.Items == nil {
		return List{}, fmt.Errorf("%w: no items array (an empty list is [])", ErrBad)
	}
	if len(l.Items) > MaxItems {
		return List{}, fmt.Errorf("%w: more than %d items", ErrBad, MaxItems)
	}
	seen := make(map[string]bool, len(l.Items))
	for i := range l.Items {
		it := &l.Items[i]
		if reason := check(it); reason != "" {
			return List{}, &ItemError{N: i + 1, Key: Loggable(it.Key), Reason: reason}
		}
		if seen[it.Key] {
			return List{}, &ItemError{N: i + 1, Key: Loggable(it.Key), Reason: "the key is listed twice"}
		}
		seen[it.Key] = true
	}
	return l, nil
}

// Loggable is the key, or "" when it holds a Milestone Society place id ("mss-"), which stays out of every log.
func Loggable(key string) string {
	if strings.Contains(key, "mss-") || !keyRE.MatchString(key) {
		return ""
	}
	return key
}

func text(v string, most int) bool {
	if utf8.RuneCountInString(v) > most {
		return false
	}
	for _, r := range v {
		if unicode.IsControl(r) || r == '\u2028' || r == '\u2029' {
			return false
		}
	}
	return true
}

func goodLL(ll *[2]float64) bool {
	return ll == nil || (ll[0] >= -90 && ll[0] <= 90 && ll[1] >= -180 && ll[1] <= 180 && !math.IsNaN(ll[0]) && !math.IsNaN(ll[1]))
}

// GoodURL is true for an absolute https address with a host and nothing a browser would treat otherwise.
func GoodURL(v string) bool {
	if v == "" || len(v) > maxURL || !text(v, maxURL) || strings.ContainsAny(v, " \\<>\"'`") {
		return false
	}
	u, err := url.Parse(v)
	return err == nil && u.Scheme == "https" && u.Host != "" && u.User == nil && u.Opaque == ""
}

// check returns why an item is refused, or "".
func check(it *Item) string {
	switch {
	case !keyRE.MatchString(it.Key):
		return "key must be 1 to 200 letters, digits and . _ : / -"
	case !versionRE.MatchString(it.Version):
		return "version must be 1 to 64 letters, digits, _ or -"
	case !layerRE.MatchString(it.Layer):
		return "layer must be a layer id"
	case !contains(Kinds, it.Kind):
		return "kind must be one of " + strings.Join(Kinds, ", ")
	case (it.Kind == "layer") != strings.HasPrefix(it.Key, "layer:"):
		return `a whole layer has kind "layer" and a key that starts "layer:", and nothing else does`
	case !text(it.LayerName, maxShort) || !text(it.ID, maxShort) || !text(it.Name, maxShort) || !text(it.Now, maxShort):
		return fmt.Sprintf("layerName, id, name and now are at most %d characters, with no control characters", maxShort)
	case !text(it.Why, maxSentence) || !text(it.Suggestion, maxSentence):
		return fmt.Sprintf("why and suggestion are at most %d characters, with no control characters", maxSentence)
	case !text(it.Group, maxGroup):
		return fmt.Sprintf("group is at most %d characters, with no control characters", maxGroup)
	case it.Suggested != "" && it.Suggested != "yes" && it.Suggested != "no":
		return `suggested is "yes", "no" or absent`
	case it.URL != "" && !GoodURL(it.URL):
		return "url must be an https address"
	case !goodLL(it.LL) || !goodLL(it.LLNow):
		return "ll and llNow are [lat, lon] in range"
	case it.LLNow != nil && it.LL == nil:
		return "llNow needs ll"
	case it.DistanceM != nil && (math.IsNaN(*it.DistanceM) || *it.DistanceM < 0 || *it.DistanceM > 1e8):
		return "distanceM is a distance in metres"
	}
	return ""
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// Put replaces the whole list in one transaction. Answers are kept (they are read by key and version).
func Put(ctx context.Context, db *store.DB, l List) error {
	return db.Tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM data_held`); err != nil {
			return err
		}
		for i, it := range l.Items {
			b, err := json.Marshal(it)
			if err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO data_held(key, version, pos, item) VALUES (?, ?, ?, ?)`, it.Key, it.Version, i, string(b)); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, metaRun, l.Run)
		return err
	})
}

// AnswerRow is one answer as the check reads it.
type AnswerRow struct {
	Key     string `json:"key"`
	Version string `json:"version"`
	Answer  string `json:"answer"`
	At      string `json:"at"`
}

// Answers returns the latest answer for each key, oldest key first by name. It changes nothing.
func Answers(ctx context.Context, r *sql.DB) ([]AnswerRow, error) {
	rows, err := r.QueryContext(ctx, answersSQL)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AnswerRow{}
	for rows.Next() {
		var a AnswerRow
		var at int64
		if err := rows.Scan(&a.Key, &a.Version, &a.Answer, &at); err != nil {
			return nil, err
		}
		a.At = time.Unix(at, 0).UTC().Format(time.RFC3339)
		out = append(out, a)
	}
	return out, rows.Err()
}

// Held is an item with the answer that counts for it: Answer is "" when there is none for its version.
type Held struct {
	Item
	Answer string
	At     time.Time
}

// Load returns the list in its order, each item with its answer if that was for its version, and the run's name.
func Load(ctx context.Context, r *sql.DB) ([]Held, string, error) {
	tx, err := r.BeginTx(ctx, nil)
	if err != nil {
		return nil, "", err
	}
	defer tx.Rollback()
	var run string
	if err := tx.QueryRowContext(ctx, runSQL).Scan(&run); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, "", err
	}
	rows, err := tx.QueryContext(ctx, loadSQL)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	var out []Held
	for rows.Next() {
		var body string
		var ver, ans sql.NullString
		var at sql.NullInt64
		if err := rows.Scan(&body, &ver, &ans, &at); err != nil {
			return nil, "", err
		}
		var h Held
		if err := json.Unmarshal([]byte(body), &h.Item); err != nil {
			return nil, "", fmt.Errorf("review data: a stored item: %w", err)
		}
		if ver.Valid && ver.String == h.Version {
			h.Answer, h.At = ans.String, time.Unix(at.Int64, 0)
		}
		out = append(out, h)
	}
	return out, run, rows.Err()
}

// Open counts the items without an answer for their version.
func Open(items []Held) int {
	n := 0
	for _, h := range items {
		if h.Answer == "" {
			n++
		}
	}
	return n
}

// Digest names a set of (key, version) pairs, whatever their order: the group form carries the digest of what the
// card showed, and the server answers only when the same set is still the one it would show.
func Digest(items []Held) string {
	pairs := make([]string, len(items))
	for i, h := range items {
		pairs[i] = h.Key + "\x00" + h.Version
	}
	sort.Strings(pairs)
	sum := sha256.Sum256([]byte(strings.Join(pairs, "\n")))
	return hex.EncodeToString(sum[:16])
}

// GroupMembers are the items of a group in one part of the page: open (no answer for their version) or answered.
func GroupMembers(items []Held, group string, answered bool) []Held {
	var out []Held
	for _, h := range items {
		if h.Group == group && group != "" && (h.Answer != "") == answered {
			out = append(out, h)
		}
	}
	return out
}

// ErrStale is an answer to something no longer listed as the page showed it.
var ErrStale = errors.New("review data: the list has changed")

// Pair is one key and the version the page showed.
type Pair struct{ Key, Version string }

// Answer records one answer for each pair, in one transaction, only if every pair is still listed with that version;
// otherwise nothing is written and it returns ErrStale.
func Answer(ctx context.Context, db *store.DB, now time.Time, answer string, pairs []Pair) error {
	if answer != "yes" && answer != "no" {
		return ErrStale
	}
	if len(pairs) == 0 || len(pairs) > MaxItems {
		return ErrStale
	}
	return db.Tx(ctx, func(tx *sql.Tx) error {
		for _, p := range pairs {
			var n int
			if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM data_held WHERE key = ? AND version = ?`, p.Key, p.Version).Scan(&n); err != nil {
				return err
			}
			if n != 1 {
				return ErrStale
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO data_answers(key, version, answer, at) VALUES (?, ?, ?, ?)
				ON CONFLICT(key) DO UPDATE SET version = excluded.version, answer = excluded.answer, at = excluded.at`,
				p.Key, p.Version, answer, now.Unix()); err != nil {
				return err
			}
		}
		return nil
	})
}
