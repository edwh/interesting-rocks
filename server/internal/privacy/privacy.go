// Package privacy is "download my data" and "delete my account" (api.md sections 11 and 12, design server.md
// section 10, REQ-14): the export of everything held about an account, the deletion requests with their emailed
// link and code, and the deletion itself in one transaction.
//
// It has no HTTP in it: the api package decodes, calls and encodes; mail is sent by the caller.
package privacy

import (
	"bufio"
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sort"
	"sync"
	"time"

	"interestingrocks/internal/auth"
	"interestingrocks/internal/store"
	"interestingrocks/internal/tokens"
	"interestingrocks/internal/webtext"
)

// Sizes and times of a deletion request (design 5.3).
const (
	IDBytes     = 12 // the row id: 16 characters
	LinkBytes   = 32 // the emailed link: 43 characters
	CodeDigits  = 6
	TTL         = 30 * time.Minute
	MaxAttempts = 5 // wrong codes before the request is dead
)

// Errors the API maps to its codes.
var (
	ErrNoAccount   = errors.New("privacy: no such account")
	ErrCodeInvalid = errors.New("privacy: the deletion code is wrong, expired or used up")
	ErrLinkInvalid = errors.New("privacy: the deletion link is unknown, expired or used")
)

// ExportFormat names the export's shape.
const ExportFormat = "interesting-rocks-export-1"

// NotesKey is the catalogue key of the sentence the export carries in "notes" (left out while the catalogue has
// no such key: the server writes no words of its own).
const NotesKey = "page.export.notes"

func init() {
	store.RegisterQuery("privacy.account", accountSQL)
	store.RegisterQuery("privacy.devices", devicesSQL)
	store.RegisterQuery("privacy.sync", syncSQL)
	store.RegisterQuery("privacy.reports", reportsSQL)
	store.RegisterQuery("privacy.parts", partsSQL)
	store.RegisterQuery("privacy.suggestions", suggestionsSQL)
	store.RegisterQuery("privacy.newest_request", newestRequestSQL)
}

// ---- recompute hooks ----

// Hook recomputes whatever depends on the reports of some places (the community status). It runs after the
// deletion has committed.
type Hook func(ctx context.Context, db *store.DB, now time.Time, placeIDs []string) error

var (
	hooksMu sync.Mutex
	hooks   = map[string]Hook{}
)

// OnPlacesChanged registers a hook, by a unique name, to be told the places whose reports a deletion removed.
// The package that owns the community status registers its recompute here from an init() function.
func OnPlacesChanged(name string, h Hook) {
	hooksMu.Lock()
	defer hooksMu.Unlock()
	if _, dup := hooks[name]; dup {
		panic("privacy: hook registered twice: " + name)
	}
	hooks[name] = h
}

// setHooks replaces the hooks and returns the old set (for tests).
func setHooks(h map[string]Hook) map[string]Hook {
	hooksMu.Lock()
	defer hooksMu.Unlock()
	old := hooks
	if h == nil {
		h = map[string]Hook{}
	}
	hooks = h
	return old
}

func runHooks(ctx context.Context, db *store.DB, now time.Time, ids []string) []error {
	if len(ids) == 0 {
		return nil
	}
	hooksMu.Lock()
	names := make([]string, 0, len(hooks))
	for n := range hooks {
		names = append(names, n)
	}
	sort.Strings(names)
	list := make([]Hook, 0, len(names))
	for _, n := range names {
		list = append(list, hooks[n])
	}
	hooksMu.Unlock()
	var errs []error
	for i, h := range list {
		if err := h(ctx, db, now, ids); err != nil {
			errs = append(errs, fmt.Errorf("recompute %s: %w", names[i], err))
		}
	}
	return errs
}

// ---- deletion ----

// Removed counts what a deletion removed (E21's "removed").
type Removed struct {
	Reports     int64 `json:"reports"`
	SyncRows    int64 `json:"syncRows"`
	Devices     int64 `json:"devices"`
	Suggestions int64 `json:"suggestions"`
}

// Result is the outcome of a deletion. RecomputeErrors are failures of the hooks after the commit: the account is
// deleted all the same, and the next sweep of the community status catches up.
type Result struct {
	Removed         Removed
	PlaceIDs        []string
	RecomputeErrors []error
}

func affected(r sql.Result, err error) (int64, error) {
	if err != nil {
		return 0, err
	}
	return r.RowsAffected()
}

// DeleteAccountTx deletes an account inside the caller's transaction (design 10.2, D-SRV-24), in this order: a
// muted account's address is blocked by its HMAC; corrections lose the number of the person's reports; their
// devices, logins (by account or address), deletion requests, browser sessions, sync rows and reports (the parts
// follow) are deleted; suggestions are deleted unless accepted or done, which stay with no account and no
// permission to contact; decisions they made as a reviewer stay without their name; the user row goes. It returns
// the counts and the places whose reports went, for the recompute after the commit.
func DeleteAccountTx(ctx context.Context, tx *sql.Tx, secret []byte, userID int64, now time.Time) (Removed, []string, error) {
	var rm Removed
	var email string
	var muted sql.NullInt64
	err := tx.QueryRowContext(ctx, "SELECT email, muted_at FROM users WHERE id = ?", userID).Scan(&email, &muted)
	if errors.Is(err, sql.ErrNoRows) {
		return rm, nil, ErrNoAccount
	}
	if err != nil {
		return rm, nil, err
	}
	if muted.Valid {
		if err := auth.BlockEmailTx(tx, secret, email, now); err != nil {
			return rm, nil, err
		}
	}
	rows, err := tx.QueryContext(ctx, "SELECT DISTINCT place_id FROM reports WHERE user_id = ? ORDER BY place_id", userID)
	if err != nil {
		return rm, nil, err
	}
	var places []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			rows.Close()
			return rm, nil, err
		}
		places = append(places, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return rm, nil, err
	}
	if _, err := tx.ExecContext(ctx, "UPDATE corrections SET report_seq = NULL WHERE report_seq IN (SELECT seq FROM reports WHERE user_id = ?)", userID); err != nil {
		return rm, nil, err
	}
	if rm.Devices, err = affected(tx.ExecContext(ctx, "DELETE FROM devices WHERE user_id = ?", userID)); err != nil {
		return rm, nil, err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM logins WHERE user_id = ?", userID); err != nil {
		return rm, nil, err
	}
	if err := auth.ForgetEmailTx(tx, email); err != nil {
		return rm, nil, err
	}
	for _, q := range []string{"DELETE FROM deletions WHERE user_id = ?", "DELETE FROM web_sessions WHERE user_id = ?"} {
		if _, err := tx.ExecContext(ctx, q, userID); err != nil {
			return rm, nil, err
		}
	}
	if rm.SyncRows, err = affected(tx.ExecContext(ctx, "DELETE FROM sync_items WHERE user_id = ?", userID)); err != nil {
		return rm, nil, err
	}
	if rm.Reports, err = affected(tx.ExecContext(ctx, "DELETE FROM reports WHERE user_id = ?", userID)); err != nil {
		return rm, nil, err
	}
	if rm.Suggestions, err = affected(tx.ExecContext(ctx, "DELETE FROM suggestions WHERE user_id = ? AND status NOT IN ('accepted', 'done')", userID)); err != nil {
		return rm, nil, err
	}
	if _, err := tx.ExecContext(ctx, "UPDATE suggestions SET user_id = NULL, contact_ok = 0, updated_at = ? WHERE user_id = ?", now.Unix(), userID); err != nil {
		return rm, nil, err
	}
	if _, err := tx.ExecContext(ctx, "UPDATE report_parts SET decided_by = NULL WHERE decided_by = ?", userID); err != nil {
		return rm, nil, err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM users WHERE id = ?", userID); err != nil {
		return rm, nil, err
	}
	return rm, places, nil
}

// DeleteAccount deletes an account in one transaction, then runs the recompute hooks for its places.
func DeleteAccount(ctx context.Context, db *store.DB, secret []byte, userID int64, now time.Time) (Result, error) {
	var res Result
	err := db.Tx(ctx, func(tx *sql.Tx) error {
		var err error
		res.Removed, res.PlaceIDs, err = DeleteAccountTx(ctx, tx, secret, userID, now)
		return err
	})
	if err != nil {
		if errors.Is(err, ErrNoAccount) {
			return Result{}, err
		}
		return Result{}, fmt.Errorf("delete account: %w", err)
	}
	res.RecomputeErrors = runHooks(ctx, db, now, res.PlaceIDs)
	return res, nil
}

// Request is a new deletion request: the link and the code go in the mail and nowhere else.
type Request struct {
	ID, Link, Code string
	ExpiresAt      time.Time
}

func codeMAC(secret []byte, id, code string) []byte { return tokens.MAC(secret, "deletion", id, code) }

// NewRequestTx makes a deletion request for an account inside the caller's transaction (who also logs the mail):
// every older unused request of the account is marked used, so only the newest is valid.
func NewRequestTx(ctx context.Context, tx *sql.Tx, secret []byte, userID int64, now time.Time) (Request, error) {
	if _, err := tx.ExecContext(ctx, "UPDATE deletions SET used_at = ? WHERE user_id = ? AND used_at IS NULL", now.Unix(), userID); err != nil {
		return Request{}, err
	}
	req := Request{ID: tokens.New(IDBytes), Link: tokens.New(LinkBytes), Code: tokens.Digits(CodeDigits), ExpiresAt: now.Add(TTL)}
	if _, err := tx.ExecContext(ctx,
		"INSERT INTO deletions(id, user_id, link_hash, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
		req.ID, userID, tokens.Hash(req.Link, LinkBytes), codeMAC(secret, req.ID, req.Code), now.Unix(), req.ExpiresAt.Unix()); err != nil {
		return Request{}, err
	}
	return req, nil
}

const newestRequestSQL = "SELECT id, code_hash, attempts FROM deletions WHERE user_id = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC, rowid DESC LIMIT 1"

// ConfirmCode is E21: the code from the mail, typed in the app of the signed-in account. A wrong code counts
// against the request (five kill it); the right one deletes the account in the same transaction.
func ConfirmCode(ctx context.Context, db *store.DB, secret []byte, userID int64, code string, now time.Time) (Result, error) {
	var res Result
	wrong := false
	err := db.Tx(ctx, func(tx *sql.Tx) error {
		var id string
		var hash []byte
		var attempts int
		err := tx.QueryRowContext(ctx, newestRequestSQL, userID, now.Unix()).Scan(&id, &hash, &attempts)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrCodeInvalid
		}
		if err != nil {
			return err
		}
		if subtle.ConstantTimeCompare(hash, codeMAC(secret, id, code)) != 1 {
			wrong = true
			attempts++
			var used any
			if attempts >= MaxAttempts {
				used = now.Unix()
			}
			_, err := tx.ExecContext(ctx, "UPDATE deletions SET attempts = ?, used_at = COALESCE(?, used_at) WHERE id = ?", attempts, used, id)
			return err // committed: the wrong try is counted
		}
		if _, err := tx.ExecContext(ctx, "UPDATE deletions SET used_at = ? WHERE id = ?", now.Unix(), id); err != nil {
			return err
		}
		res.Removed, res.PlaceIDs, err = DeleteAccountTx(ctx, tx, secret, userID, now)
		return err
	})
	switch {
	case err == nil && wrong:
		return Result{}, ErrCodeInvalid
	case errors.Is(err, ErrCodeInvalid), errors.Is(err, ErrNoAccount):
		return Result{}, err
	case err != nil:
		return Result{}, fmt.Errorf("confirm deletion: %w", err)
	}
	res.RecomputeErrors = runHooks(ctx, db, now, res.PlaceIDs)
	return res, nil
}

// ConfirmLink is the web page's confirmation: the emailed link alone deletes the account it was made for, once,
// within 30 minutes, and only while it is the account's newest request.
func ConfirmLink(ctx context.Context, db *store.DB, secret []byte, link string, now time.Time) (Result, error) {
	hash, ok := tokens.HashOf(link, LinkBytes)
	if !ok {
		return Result{}, ErrLinkInvalid
	}
	var res Result
	err := db.Tx(ctx, func(tx *sql.Tx) error {
		var id string
		var userID int64
		err := tx.QueryRowContext(ctx, "SELECT id, user_id FROM deletions WHERE link_hash = ? AND used_at IS NULL AND expires_at > ?", hash, now.Unix()).Scan(&id, &userID)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrLinkInvalid
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE deletions SET used_at = ? WHERE id = ?", now.Unix(), id); err != nil {
			return err
		}
		res.Removed, res.PlaceIDs, err = DeleteAccountTx(ctx, tx, secret, userID, now)
		if errors.Is(err, ErrNoAccount) {
			return ErrLinkInvalid
		}
		return err
	})
	switch {
	case errors.Is(err, ErrLinkInvalid):
		return Result{}, err
	case err != nil:
		return Result{}, fmt.Errorf("confirm deletion: %w", err)
	}
	res.RecomputeErrors = runHooks(ctx, db, now, res.PlaceIDs)
	return res, nil
}

// ---- export ----

const (
	accountSQL     = "SELECT email, created_at FROM users WHERE id = ?"
	devicesSQL     = "SELECT id, label, platform, app_version, created_at, last_seen_day FROM devices WHERE user_id = ? ORDER BY created_at, id"
	syncSQL        = "SELECT kind, place_id, present, day, at_ms, device_id, name, layer, lat5, lon5 FROM sync_items WHERE user_id = ? ORDER BY kind, place_id"
	reportsSQL     = "SELECT seq, status, created_at, withdrawn_at, body FROM reports WHERE user_id = ? ORDER BY seq"
	partsSQL       = "SELECT p.report_seq, p.part, p.review FROM report_parts p JOIN reports r ON r.seq = p.report_seq WHERE r.user_id = ? ORDER BY p.report_seq, p.part"
	suggestionsSQL = `SELECT id, name, url, covers, layer, size, format, licence, why, i_run_it, contact_ok, status, created_at
		FROM suggestions WHERE user_id = ? ORDER BY seq`
)

func day(unix int64) string { return time.Unix(unix, 0).UTC().Format("2006-01-02") }

func epochDay(d int64) string { return time.Unix(d*86400, 0).UTC().Format("2006-01-02") }

// jw writes JSON piece by piece and keeps the first error.
type jw struct {
	w   *bufio.Writer
	err error
}

func (j *jw) raw(s string) {
	if j.err == nil {
		_, j.err = j.w.WriteString(s)
	}
}

func (j *jw) val(v any) {
	if j.err != nil {
		return
	}
	b, err := json.Marshal(v)
	if err != nil {
		j.err = err
		return
	}
	_, j.err = j.w.Write(b)
}

// field writes ,"key":value (or "key":value first).
func (j *jw) field(first bool, key string, v any) {
	if !first {
		j.raw(",")
	}
	j.val(key)
	j.raw(":")
	j.val(v)
}

type exportDevice struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Platform    string `json:"platform"`
	AppVersion  string `json:"appVersion"`
	CreatedDay  string `json:"createdDay"`
	LastSeenDay string `json:"lastSeenDay"`
}

type exportSync struct {
	PlaceID string      `json:"placeId"`
	Present bool        `json:"present"`
	Day     *string     `json:"day,omitempty"`
	Name    *string     `json:"name,omitempty"`
	Layer   *string     `json:"layer,omitempty"`
	Pos     *[2]float64 `json:"pos,omitempty"`
	At      int64       `json:"at"`
	Device  string      `json:"device"`
}

type exportPart struct {
	Part   string `json:"part"`
	Review string `json:"review"`
}

type exportReport struct {
	Status       string          `json:"status"`
	CreatedDay   string          `json:"createdDay"`
	WithdrawnDay string          `json:"withdrawnDay,omitempty"`
	Parts        []exportPart    `json:"parts"`
	Report       json.RawMessage `json:"report"`
}

type exportSuggestion struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	URL        string `json:"url,omitempty"`
	Covers     string `json:"covers"`
	Layer      string `json:"layer,omitempty"`
	Size       string `json:"size,omitempty"`
	Format     string `json:"format"`
	Licence    string `json:"licence"`
	Why        string `json:"why,omitempty"`
	IRunIt     bool   `json:"iRunIt"`
	ContactOK  bool   `json:"contactOk"`
	Status     string `json:"status"`
	CreatedDay string `json:"createdDay"`
}

// WriteExport writes everything held about an account as one JSON document (api.md section 11), reading in one
// read transaction so the parts agree. Rows are streamed: memory does not grow with the account. ErrNoAccount
// comes before anything is written; an error after that leaves the document unfinished (the caller must not let
// it pass as complete).
func WriteExport(ctx context.Context, r *sql.DB, userID int64, now time.Time, out io.Writer) error {
	tx, err := r.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return fmt.Errorf("export: %w", err)
	}
	defer tx.Rollback()

	var email string
	var created int64
	err = tx.QueryRowContext(ctx, accountSQL, userID).Scan(&email, &created)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNoAccount
	}
	if err != nil {
		return fmt.Errorf("export: %w", err)
	}

	j := &jw{w: bufio.NewWriterSize(out, 32<<10)}
	j.raw("{")
	j.field(true, "format", ExportFormat)
	j.field(false, "exportedDay", day(now.Unix()))
	j.field(false, "account", map[string]string{"email": email, "createdDay": day(created)})

	// devices
	j.raw(`,"devices":[`)
	if err := eachRow(ctx, tx, devicesSQL, userID, func(rows *sql.Rows, first bool) error {
		var d exportDevice
		var createdAt, seen int64
		if err := rows.Scan(&d.ID, &d.Label, &d.Platform, &d.AppVersion, &createdAt, &seen); err != nil {
			return err
		}
		d.CreatedDay, d.LastSeenDay = day(createdAt), epochDay(seen)
		if !first {
			j.raw(",")
		}
		j.val(d)
		return j.err
	}); err != nil {
		return fmt.Errorf("export devices: %w", err)
	}
	j.raw("]")

	// visited, then wishlist: one pass over the rows for each list, keeping that kind
	for _, kind := range []string{"visited", "wishlist"} {
		j.raw(`,"` + kind + `":[`)
		n := 0
		if err := eachRow(ctx, tx, syncSQL, userID, func(rows *sql.Rows, _ bool) error {
			var k string
			var s exportSync
			var present int
			var visitDay, name, layer sql.NullString
			var lat5, lon5 sql.NullInt64
			if err := rows.Scan(&k, &s.PlaceID, &present, &visitDay, &s.At, &s.Device, &name, &layer, &lat5, &lon5); err != nil {
				return err
			}
			if k != kind {
				return nil
			}
			s.Present = present == 1
			if visitDay.Valid {
				s.Day = &visitDay.String
			}
			if name.Valid {
				s.Name = &name.String
			}
			if layer.Valid {
				s.Layer = &layer.String
			}
			if lat5.Valid && lon5.Valid {
				s.Pos = &[2]float64{float64(lat5.Int64) / 1e5, float64(lon5.Int64) / 1e5}
			}
			if n > 0 {
				j.raw(",")
			}
			n++
			j.val(s)
			return j.err
		}); err != nil {
			return fmt.Errorf("export %s: %w", kind, err)
		}
		j.raw("]")
	}

	// reports, each with its parts (one ordered pass over each query, merged by report number)
	parts, err := tx.QueryContext(ctx, partsSQL, userID)
	if err != nil {
		return fmt.Errorf("export parts: %w", err)
	}
	defer parts.Close()
	var pendingSeq int64 = -1
	var pendingPart exportPart
	havePart := false
	nextPart := func() error {
		havePart = false
		if parts.Next() {
			if err := parts.Scan(&pendingSeq, &pendingPart.Part, &pendingPart.Review); err != nil {
				return err
			}
			havePart = true
			return nil
		}
		return parts.Err()
	}
	if err := nextPart(); err != nil {
		return fmt.Errorf("export parts: %w", err)
	}
	j.raw(`,"reports":[`)
	if err := eachRow(ctx, tx, reportsSQL, userID, func(rows *sql.Rows, first bool) error {
		var seq, createdAt int64
		var withdrawn sql.NullInt64
		var rep exportReport
		var body string
		if err := rows.Scan(&seq, &rep.Status, &createdAt, &withdrawn, &body); err != nil {
			return err
		}
		rep.CreatedDay = day(createdAt)
		if withdrawn.Valid {
			rep.WithdrawnDay = day(withdrawn.Int64)
		}
		if json.Valid([]byte(body)) {
			rep.Report = json.RawMessage(body)
		} else {
			b, _ := json.Marshal(body)
			rep.Report = b
		}
		rep.Parts = []exportPart{}
		for havePart && pendingSeq <= seq {
			if pendingSeq == seq {
				rep.Parts = append(rep.Parts, pendingPart)
			}
			if err := nextPart(); err != nil {
				return err
			}
		}
		if !first {
			j.raw(",")
		}
		j.val(rep)
		return j.err
	}); err != nil {
		return fmt.Errorf("export reports: %w", err)
	}
	j.raw("]")

	// suggestions
	j.raw(`,"suggestions":[`)
	if err := eachRow(ctx, tx, suggestionsSQL, userID, func(rows *sql.Rows, first bool) error {
		var s exportSuggestion
		var url, layer, size, why sql.NullString
		var iRun, contact int
		var createdAt int64
		if err := rows.Scan(&s.ID, &s.Name, &url, &s.Covers, &layer, &size, &s.Format, &s.Licence, &why, &iRun, &contact, &s.Status, &createdAt); err != nil {
			return err
		}
		s.URL, s.Layer, s.Size, s.Why = url.String, layer.String, size.String, why.String
		s.IRunIt, s.ContactOK, s.CreatedDay = iRun == 1, contact == 1, day(createdAt)
		if !first {
			j.raw(",")
		}
		j.val(s)
		return j.err
	}); err != nil {
		return fmt.Errorf("export suggestions: %w", err)
	}
	j.raw("]")

	if notes, ok := webtext.Lookup(NotesKey); ok {
		j.field(false, "notes", notes)
	}
	j.raw("}\n")
	if j.err != nil {
		return fmt.Errorf("export: %w", j.err)
	}
	if err := j.w.Flush(); err != nil {
		return fmt.Errorf("export: %w", err)
	}
	return nil
}

// eachRow runs a query with one argument and calls f for each row; first is true for the first row.
func eachRow(ctx context.Context, tx *sql.Tx, query string, arg any, f func(rows *sql.Rows, first bool) error) error {
	rows, err := tx.QueryContext(ctx, query, arg)
	if err != nil {
		return err
	}
	defer rows.Close()
	first := true
	for rows.Next() {
		if err := f(rows, first); err != nil {
			return err
		}
		first = false
	}
	return rows.Err()
}
