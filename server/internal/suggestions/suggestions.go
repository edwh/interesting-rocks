// Package suggestions is "Suggest a data source" (api.md section 10, REQ-11): the rules of a suggestion, and its
// store (create idempotently on the client's id, list the caller's own).
//
// The suggested address is kept as text and never fetched: this package imports nothing that can reach the
// network, and a test checks that.
package suggestions

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"interestingrocks/internal/reports"
	"interestingrocks/internal/store"
)

// Limits of api.md 10.1 and design 9.
const (
	PerDay      = 5  // suggestions an account may make in any 24 hours
	MaxUnclosed = 20 // suggestions an account may have that are new or seen
	ListMax     = 50 // the most E18 returns
)

// Formats and Licences are the accepted values of the format and licence fields.
var (
	Formats  = []string{"csv", "geojson", "api", "web_page", "other", "unknown"}
	Licences = []string{"ogl", "cc0", "cc_by", "cc_by_sa", "odbl", "public_domain", "unknown", "other"}
)

// Errors the API maps to its codes.
var (
	// ErrIDConflict is 409 id_conflict: the id is the caller's, with different content.
	ErrIDConflict = errors.New("suggestions: the id already exists with different content")
)

// LimitError is a refusal by one of the limits; RetryAfterS is for Retry-After.
type LimitError struct {
	RetryAfterS int
	Unclosed    bool // the 20-unclosed limit (otherwise the 5-a-day one)
}

func (e *LimitError) Error() string {
	return fmt.Sprintf("suggestions: limit reached, retry after %d s", e.RetryAfterS)
}

func init() {
	store.RegisterQuery("suggestions.list", listSQL)
	store.RegisterQuery("suggestions.by_id", byIDSQL)
	store.RegisterQuery("suggestions.count_day", countDaySQL)
	store.RegisterQuery("suggestions.count_open", countOpenSQL)
}

// Input is the request body as decoded; a nil field was absent.
type Input struct {
	ID        *string `json:"id"`
	Name      *string `json:"name"`
	URL       *string `json:"url"`
	Covers    *string `json:"covers"`
	Layer     *string `json:"layer"`
	Size      *string `json:"size"`
	Format    *string `json:"format"`
	Licence   *string `json:"licence"`
	Why       *string `json:"why"`
	IRunIt    *bool   `json:"iRunIt"`
	ContactOK *bool   `json:"contactOk"`
}

// Suggestion is a checked suggestion: strings trimmed, optional ones "" when absent.
type Suggestion struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	URL       string `json:"url"`
	Covers    string `json:"covers"`
	Layer     string `json:"layer"`
	Size      string `json:"size"`
	Format    string `json:"format"`
	Licence   string `json:"licence"`
	Why       string `json:"why"`
	IRunIt    bool   `json:"iRunIt"`
	ContactOK bool   `json:"contactOk"`
}

// FieldError says which field broke which rule. Missing is true for an absent required field (400 bad_request);
// otherwise it is 422 invalid with Reason.
type FieldError struct {
	Field, Reason, Message string
	Missing                bool
}

func (e *FieldError) Error() string { return e.Field + ": " + e.Message }

var (
	uuid7RE = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	layerRE = regexp.MustCompile(`^[a-z0-9-]{1,32}$`)
	// idFloor is the earliest time a UUIDv7 id may carry (api.md 8.0, "as for reports").
	idFloor = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
)

// CheckUUIDv7 checks a client id: lower-case canonical UUID version 7 whose embedded time is at or after
// 2026-01-01 and at most one day after now. It returns a reason, or "".
func CheckUUIDv7(id string, now time.Time) string {
	if !uuid7RE.MatchString(id) {
		return "bad_id"
	}
	hexTime := strings.ReplaceAll(id[:13], "-", "")
	b, _ := hex.DecodeString(hexTime)
	var ms int64
	for _, c := range b {
		ms = ms<<8 | int64(c)
	}
	t := time.UnixMilli(ms)
	if t.Before(idFloor) || t.After(now.Add(24*time.Hour)) {
		return "id_time"
	}
	return ""
}

// text checks one string field: trimmed, at most max code points, no control characters. min 1 makes it
// required to be non-blank.
func text(field string, v *string, required bool, max int) (string, *FieldError) {
	if v == nil {
		if required {
			return "", &FieldError{Field: field, Missing: true, Message: field + " is required."}
		}
		return "", nil
	}
	s := strings.TrimSpace(*v)
	if s == "" && required {
		return "", &FieldError{Field: field, Reason: "empty", Message: field + " must not be empty."}
	}
	if utf8.RuneCountInString(s) > max {
		return "", &FieldError{Field: field, Reason: "too_long", Message: fmt.Sprintf("%s may be at most %d characters.", field, max)}
	}
	if !utf8.ValidString(s) {
		return "", &FieldError{Field: field, Reason: "control_char", Message: field + " is not valid text."}
	}
	if reports.HasControl(s, false) { // controls, direction changers, invisibles and line separators
		return "", &FieldError{Field: field, Reason: "control_char", Message: field + " must not contain control characters."}
	}
	return s, nil
}

func oneOf(field string, v *string, allowed []string) (string, *FieldError) {
	if v == nil {
		return "", &FieldError{Field: field, Missing: true, Message: field + " is required."}
	}
	for _, a := range allowed {
		if *v == a {
			return a, nil
		}
	}
	return "", &FieldError{Field: field, Reason: "bad_value", Message: field + " must be one of " + strings.Join(allowed, ", ") + "."}
}

// checkURL applies the url rule: http or https, at most 300 characters, a host, no userinfo.
func checkURL(s string) *FieldError {
	bad := func(reason, msg string) *FieldError { return &FieldError{Field: "url", Reason: reason, Message: msg} }
	if len(s) > 300 {
		return bad("too_long", "url may be at most 300 characters.")
	}
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.Hostname() == "" || u.Opaque != "" {
		return bad("bad_url", "url must be an http or https address.")
	}
	if u.User != nil {
		return bad("bad_url", "url must not hold a user name or password.")
	}
	return nil
}

// Validate checks a suggestion against the rules of api.md 10.1 at the server time now.
func Validate(in Input, now time.Time) (Suggestion, *FieldError) {
	var s Suggestion
	var fe *FieldError
	if in.ID == nil {
		return s, &FieldError{Field: "id", Missing: true, Message: "id is required."}
	}
	if r := CheckUUIDv7(*in.ID, now); r != "" {
		return s, &FieldError{Field: "id", Reason: r, Message: "id must be a lower-case UUID version 7 made recently."}
	}
	s.ID = *in.ID
	if s.Name, fe = text("name", in.Name, true, 120); fe != nil {
		return s, fe
	}
	if s.URL, fe = text("url", in.URL, false, 300); fe != nil {
		return s, fe
	}
	if s.URL != "" {
		if fe = checkURL(s.URL); fe != nil {
			return s, fe
		}
	}
	if s.Covers, fe = text("covers", in.Covers, true, 200); fe != nil {
		return s, fe
	}
	if in.Layer != nil && *in.Layer != "" {
		if *in.Layer != "new" && !layerRE.MatchString(*in.Layer) {
			return s, &FieldError{Field: "layer", Reason: "bad_value", Message: "layer must be a layer key or new."}
		}
		s.Layer = *in.Layer
	}
	if s.Size, fe = text("size", in.Size, false, 60); fe != nil {
		return s, fe
	}
	if s.Format, fe = oneOf("format", in.Format, Formats); fe != nil {
		return s, fe
	}
	if s.Licence, fe = oneOf("licence", in.Licence, Licences); fe != nil {
		return s, fe
	}
	if s.Why, fe = text("why", in.Why, false, 500); fe != nil {
		return s, fe
	}
	s.IRunIt = in.IRunIt != nil && *in.IRunIt
	s.ContactOK = in.ContactOK != nil && *in.ContactOK
	return s, nil
}

// Hash is the SHA-256 of the canonical form (the struct's JSON: fixed key order, normalised values).
func (s Suggestion) Hash() []byte {
	b, _ := json.Marshal(s)
	h := sha256.Sum256(b)
	return h[:]
}

// Summary is what E17 answers and E18 lists.
type Summary struct {
	ID         string `json:"id"`
	Name       string `json:"name,omitempty"`
	Status     string `json:"status"`
	CreatedDay string `json:"createdDay"`
}

// Result is the outcome of Create: Created is false for a replay of the same content.
type Result struct {
	Created    bool
	Suggestion Summary
}

const (
	byIDSQL      = "SELECT body_hash, status, created_at FROM suggestions WHERE user_id = ? AND id = ?"
	countDaySQL  = "SELECT count(*), COALESCE(min(created_at), 0) FROM suggestions WHERE user_id = ? AND created_at > ?"
	countOpenSQL = "SELECT count(*) FROM suggestions WHERE user_id = ? AND status IN ('new', 'seen')"
	listSQL      = "SELECT id, name, status, created_at FROM suggestions WHERE user_id = ? ORDER BY seq DESC LIMIT ?"
)

func day(unix int64) string { return time.Unix(unix, 0).UTC().Format("2006-01-02") }

// Create stores a checked suggestion for an account, in one transaction: a replay of the same id and content is
// answered from the stored row (Created false) even at a limit; the same id with other content is ErrIDConflict;
// otherwise the limits (5 in 24 hours, 20 unclosed) are counted from the table and the row is inserted.
func Create(ctx context.Context, db *store.DB, now time.Time, userID int64, s Suggestion) (Result, error) {
	hash := s.Hash()
	var res Result
	err := db.Tx(ctx, func(tx *sql.Tx) error {
		var stored []byte
		var status string
		var created int64
		err := tx.QueryRowContext(ctx, byIDSQL, userID, s.ID).Scan(&stored, &status, &created)
		switch {
		case err == nil:
			if string(stored) != string(hash) {
				return ErrIDConflict
			}
			res = Result{Suggestion: Summary{ID: s.ID, Status: status, CreatedDay: day(created)}}
			return nil
		case !errors.Is(err, sql.ErrNoRows):
			return err
		}
		var n int
		var oldest int64
		if err := tx.QueryRowContext(ctx, countDaySQL, userID, now.Add(-24*time.Hour).Unix()).Scan(&n, &oldest); err != nil {
			return err
		}
		if n >= PerDay {
			return &LimitError{RetryAfterS: max(1, int(oldest+86400-now.Unix()))}
		}
		if err := tx.QueryRowContext(ctx, countOpenSQL, userID).Scan(&n); err != nil {
			return err
		}
		if n >= MaxUnclosed {
			// Only the owner's decision frees a place; asking again in an hour is the polite retry.
			return &LimitError{RetryAfterS: 3600, Unclosed: true}
		}
		var urlArg, layerArg, sizeArg, whyArg any
		if s.URL != "" {
			urlArg = s.URL
		}
		if s.Layer != "" {
			layerArg = s.Layer
		}
		if s.Size != "" {
			sizeArg = s.Size
		}
		if s.Why != "" {
			whyArg = s.Why
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO suggestions(id, user_id, name, url, covers, layer, size, format, licence, why,
			i_run_it, contact_ok, body_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`,
			s.ID, userID, s.Name, urlArg, s.Covers, layerArg, sizeArg, s.Format, s.Licence, whyArg,
			b2i(s.IRunIt), b2i(s.ContactOK), hash, now.Unix(), now.Unix()); err != nil {
			return err
		}
		res = Result{Created: true, Suggestion: Summary{ID: s.ID, Status: "new", CreatedDay: day(now.Unix())}}
		return nil
	})
	if err != nil {
		var lim *LimitError
		if errors.Is(err, ErrIDConflict) || errors.As(err, &lim) {
			return Result{}, err
		}
		return Result{}, fmt.Errorf("create suggestion: %w", err)
	}
	return res, nil
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}

// List returns an account's own suggestions, newest first, at most ListMax. A failed read is an error, never an
// empty list.
func List(ctx context.Context, r *sql.DB, userID int64) ([]Summary, error) {
	rows, err := r.QueryContext(ctx, listSQL, userID, ListMax)
	if err != nil {
		return nil, fmt.Errorf("list suggestions: %w", err)
	}
	defer rows.Close()
	out := []Summary{}
	for rows.Next() {
		var s Summary
		var created int64
		if err := rows.Scan(&s.ID, &s.Name, &s.Status, &created); err != nil {
			return nil, fmt.Errorf("list suggestions: %w", err)
		}
		s.CreatedDay = day(created)
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list suggestions: %w", err)
	}
	return out, nil
}
