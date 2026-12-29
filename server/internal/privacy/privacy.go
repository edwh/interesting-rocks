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
	"interestingrocks/internal/comments"
	"interestingrocks/internal/hiding"
	proposals "interestingrocks/internal/places"
	"interestingrocks/internal/status"
	"interestingrocks/internal/store"
	"interestingrocks/internal/tokens"
	"interestingrocks/internal/visits"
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
	store.RegisterQuery("privacy.photo_count", photoCountSQL)
	store.RegisterQuery("privacy.photos", photosSQL)
	store.RegisterQuery("privacy.photo_keys", deletedPhotoKeysSQL)
	store.RegisterQuery("privacy.newest_request", openRequestsSQL)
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
	// Photos is not in E21's answer, which photos leave unchanged: the photo rows deleted.
	Photos int64 `json:"-"`
	// Places and PlacesReleased are not in E21's answer either: the proposals deleted and those released
	// (new-places.md 4.6, decision I-45).
	Places         int64 `json:"-"`
	PlacesReleased int64 `json:"-"`
	// Comments is not in E21's answer either: the comment rows deleted (comments.md 4.7, decision I-51).
	Comments int64 `json:"-"`
}

// deletedPhotoKeysSQL are the keys of an account's photos that keep files (pending and accepted).
const deletedPhotoKeysSQL = "SELECT key FROM photos WHERE user_id = ? AND state IN ('pending','accepted') ORDER BY seq"

// Result is the outcome of a deletion. RecomputeErrors are failures of the hooks after the commit: the account is
// deleted all the same, and the next sweep of the community status catches up.
type Result struct {
	Removed         Removed
	PlaceIDs        []string
	PhotoKeys       []string // the photos whose files the caller deletes after the commit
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
// photos and the reports of photos their devices made are deleted (the keys returned name the files to delete after
// the commit); their devices, logins (by account or address), deletion requests, browser sessions, sync rows and reports (the parts
// follow) are deleted; suggestions are deleted unless accepted or done, which stay with no account and no
// permission to contact; decisions they made as a reviewer stay without their name; the user row goes. It returns
// the counts and the places whose reports went, for the recompute after the commit.
func DeleteAccountTx(ctx context.Context, tx *sql.Tx, secret []byte, userID int64, now time.Time) (rm Removed, places, keys []string, err error) {
	var email string
	var muted sql.NullInt64
	err = tx.QueryRowContext(ctx, "SELECT email, muted_at FROM users WHERE id = ?", userID).Scan(&email, &muted)
	if errors.Is(err, sql.ErrNoRows) {
		return rm, nil, nil, ErrNoAccount
	}
	if err != nil {
		return rm, nil, nil, err
	}
	if muted.Valid {
		if err := auth.BlockEmailTx(tx, secret, email, now); err != nil {
			return rm, nil, nil, err
		}
	}
	rows, err := tx.QueryContext(ctx, "SELECT DISTINCT place_id FROM reports WHERE user_id = ? ORDER BY place_id", userID)
	if err != nil {
		return rm, nil, nil, err
	}
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			rows.Close()
			return rm, nil, nil, err
		}
		places = append(places, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return rm, nil, nil, err
	}
	if err := status.MarkDueTx(ctx, tx, places...); err != nil {
		return rm, nil, nil, err
	}
	if _, err := tx.ExecContext(ctx, "UPDATE corrections SET report_seq = NULL WHERE report_seq IN (SELECT seq FROM reports WHERE user_id = ?)", userID); err != nil {
		return rm, nil, nil, err
	}
	// Photos (photos.md 6.7 and 10, decision I-43): every row of the account, accepted ones too, and the reports of
	// photos its devices made. The files of the rows that kept them are deleted by the caller after the commit.
	krows, err := tx.QueryContext(ctx, deletedPhotoKeysSQL, userID)
	if err != nil {
		return rm, nil, nil, err
	}
	for krows.Next() {
		var k string
		if err := krows.Scan(&k); err != nil {
			krows.Close()
			return rm, nil, nil, err
		}
		keys = append(keys, k)
	}
	krows.Close()
	if err := krows.Err(); err != nil {
		return rm, nil, nil, err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM photo_flags WHERE device_id IN (SELECT id FROM devices WHERE user_id = ?)", userID); err != nil {
		return rm, nil, nil, err
	}
	if rm.Photos, err = affected(tx.ExecContext(ctx, "DELETE FROM photos WHERE user_id = ?", userID)); err != nil {
		return rm, nil, nil, err
	}
	// New places (new-places.md 4.6, step 3b of server.md 10.2, decision I-45): a proposal never exported and not
	// accepted is deleted; any other is released, the place kept with nothing linking it to the person.
	if rm.Places, rm.PlacesReleased, err = proposals.DeleteAccountTx(ctx, tx, userID); err != nil {
		return rm, nil, nil, err
	}
	// Comments (comments.md 4.7, step 3c of server.md 10.2, decision I-51): every comment of the account, accepted
	// ones too, and the reports of comments its devices made, before the devices go.
	if rm.Comments, err = comments.DeleteAccountTx(ctx, tx, userID); err != nil {
		return rm, nil, nil, err
	}
	// Its devices' reports of photos and comments are gone: the hidden mark of every item is worked out again, so
	// nothing stays hidden by reports that no longer exist (package hiding; finding S3 of the review of 10 December).
	if _, err := hiding.Everything(ctx, tx); err != nil {
		return rm, nil, nil, err
	}
	if rm.Devices, err = affected(tx.ExecContext(ctx, "DELETE FROM devices WHERE user_id = ?", userID)); err != nil {
		return rm, nil, nil, err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM logins WHERE user_id = ?", userID); err != nil {
		return rm, nil, nil, err
	}
	if err := auth.ForgetEmailTx(tx, email); err != nil {
		return rm, nil, nil, err
	}
	for _, q := range []string{"DELETE FROM deletions WHERE user_id = ?", "DELETE FROM web_sessions WHERE user_id = ?"} {
		if _, err := tx.ExecContext(ctx, q, userID); err != nil {
			return rm, nil, nil, err
		}
	}
	if rm.SyncRows, err = affected(tx.ExecContext(ctx, "DELETE FROM sync_items WHERE user_id = ?", userID)); err != nil {
		return rm, nil, nil, err
	}
	if rm.Reports, err = affected(tx.ExecContext(ctx, "DELETE FROM reports WHERE user_id = ?", userID)); err != nil {
		return rm, nil, nil, err
	}
	if rm.Suggestions, err = affected(tx.ExecContext(ctx, "DELETE FROM suggestions WHERE user_id = ? AND status NOT IN ('accepted', 'done')", userID)); err != nil {
		return rm, nil, nil, err
	}
	if _, err := tx.ExecContext(ctx, "UPDATE suggestions SET user_id = NULL, contact_ok = 0, updated_at = ? WHERE user_id = ?", now.Unix(), userID); err != nil {
		return rm, nil, nil, err
	}
	if _, err := tx.ExecContext(ctx, "UPDATE report_parts SET decided_by = NULL WHERE decided_by = ?", userID); err != nil {
		return rm, nil, nil, err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM users WHERE id = ?", userID); err != nil {
		return rm, nil, nil, err
	}
	return rm, places, keys, nil
}

// DeleteAccount deletes an account in one transaction, then runs the recompute hooks for its places.
func DeleteAccount(ctx context.Context, db *store.DB, secret []byte, userID int64, now time.Time) (Result, error) {
	var res Result
	err := db.Tx(ctx, func(tx *sql.Tx) error {
		var err error
		res.Removed, res.PlaceIDs, res.PhotoKeys, err = DeleteAccountTx(ctx, tx, secret, userID, now)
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

// MaxRequests is how many deletion requests of an account are open at once.
const MaxRequests = 3

// NewRequestTx makes a deletion request for an account inside the caller's transaction (who also logs the mail). The
// requests before it stay good, up to MaxRequests: anyone can type an address in the public form, and that must not cancel
// the link and the code the owner has already been sent (I-81).
func NewRequestTx(ctx context.Context, tx *sql.Tx, secret []byte, userID int64, now time.Time) (Request, error) {
	if _, err := tx.ExecContext(ctx, `UPDATE deletions SET used_at = ? WHERE user_id = ? AND used_at IS NULL AND id NOT IN
		(SELECT id FROM deletions WHERE user_id = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
		now.Unix(), userID, userID, now.Unix(), MaxRequests-1); err != nil {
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

const openRequestsSQL = "SELECT id, code_hash FROM deletions WHERE user_id = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC, rowid DESC"

// requestOfCode is the open request a code belongs to, "" for none of them. ErrCodeInvalid when none is open.
func requestOfCode(ctx context.Context, tx *sql.Tx, secret []byte, userID int64, code string, now time.Time) (string, error) {
	rows, err := tx.QueryContext(ctx, openRequestsSQL, userID, now.Unix())
	if err != nil {
		return "", err
	}
	defer rows.Close()
	n, match := 0, ""
	for rows.Next() {
		var id string
		var hash []byte
		if err := rows.Scan(&id, &hash); err != nil {
			return "", err
		}
		n++
		if subtle.ConstantTimeCompare(hash, codeMAC(secret, id, code)) == 1 {
			match = id
		}
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	if n == 0 {
		return "", ErrCodeInvalid
	}
	return match, nil
}

// ConfirmCode is E21: the code from the mail, typed in the app of the signed-in account. A wrong code counts
// against every open request (five kill it); the right one deletes the account in the same transaction.
func ConfirmCode(ctx context.Context, db *store.DB, secret []byte, userID int64, code string, now time.Time) (Result, error) {
	var res Result
	wrong := false
	err := db.Tx(ctx, func(tx *sql.Tx) error {
		id, err := requestOfCode(ctx, tx, secret, userID, code, now)
		if err != nil {
			return err
		}
		if id == "" {
			wrong = true
			_, err := tx.ExecContext(ctx, `UPDATE deletions SET attempts = attempts + 1, used_at = CASE WHEN attempts + 1 >= ? THEN ? END
				WHERE user_id = ? AND used_at IS NULL AND expires_at > ?`, MaxAttempts, now.Unix(), userID, now.Unix())
			return err // committed: the wrong try is counted
		}
		if _, err := tx.ExecContext(ctx, "UPDATE deletions SET used_at = ? WHERE id = ?", now.Unix(), id); err != nil {
			return err
		}
		res.Removed, res.PlaceIDs, res.PhotoKeys, err = DeleteAccountTx(ctx, tx, secret, userID, now)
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
// within 30 minutes, and only while it is one of the account's MaxRequests newest.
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
		res.Removed, res.PlaceIDs, res.PhotoKeys, err = DeleteAccountTx(ctx, tx, secret, userID, now)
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

// ExportOptions are what the export needs from the server's settings.
type ExportOptions struct {
	// Photos is PHOTOS_ENABLED: the export then always has "photos", empty or not. With photos off it has the key
	// only when the account holds photos (rows left from a time photos were on), so an export with photos off is
	// exactly what it was before photos, and nothing held is ever left out.
	Photos bool
	// Places is PLACES_ENABLED, by the same rule for "places" (new-places.md 4.6): every own proposal as E40 gives it.
	Places bool
	// Comments is COMMENTS_ENABLED, by the same rule for "comments" (comments.md 4.7).
	Comments bool
	// PublicURL is PUBLIC_URL, for the address of an accepted photo.
	PublicURL string
}

const (
	photoCountSQL = "SELECT count(*) FROM photos WHERE user_id = ?"
	photosSQL     = `SELECT id, key, place_id, layer, place_name, report_id, taken_day, source, pos_lat5, pos_lon5, pos_acc_m, pos_from,
		credit, licence, agreement, agreed_at, state, reason, width, height, created_at, decided_at FROM photos WHERE user_id = ? ORDER BY seq`
)

// The reports of photos and of comments made from the account's devices (the devices signed in to it now, as
// account deletion counts them), oldest first.
const (
	photoReportsSQL = `SELECT p.key, f.reason, f.note, f.created_at, f.state FROM photo_flags f JOIN photos p ON p.seq = f.photo_seq
		WHERE f.device_id IN (SELECT id FROM devices WHERE user_id = ?) ORDER BY f.seq`
	commentReportsSQL = `SELECT c.key, f.reason, f.note, f.created_at, f.state FROM comment_flags f JOIN comments c ON c.seq = f.comment_seq
		WHERE f.device_id IN (SELECT id FROM devices WHERE user_id = ?) ORDER BY f.seq`
)

// exportItemReport is one report of a photo or a comment: the item by its public key, the reason, the words typed
// (null for none), the day it was made, and its state (open, kept, taken_down).
type exportItemReport struct {
	Key    string  `json:"key"`
	Reason string  `json:"reason"`
	Note   *string `json:"note"`
	Day    string  `json:"day"`
	State  string  `json:"state"`
}

type exportPos struct {
	Lat       float64 `json:"lat"`
	Lon       float64 `json:"lon"`
	AccuracyM *int64  `json:"accuracyM,omitempty"`
	From      string  `json:"from"`
}

type exportAgreement struct {
	Version int64  `json:"version"`
	At      string `json:"at"` // when the person agreed, UTC, to the second
}

type exportPhoto struct {
	ID         string          `json:"id"`
	Key        string          `json:"key"`
	PlaceID    string          `json:"placeId"`
	Layer      string          `json:"layer"`
	PlaceName  string          `json:"placeName"`
	Report     *string         `json:"report"`
	TakenDay   string          `json:"takenDay"`
	Source     string          `json:"source"`
	State      string          `json:"state"`
	Reason     *string         `json:"reason"`
	Pos        *exportPos      `json:"pos"`
	Credit     string          `json:"credit"`
	Licence    string          `json:"licence"`
	Agreement  exportAgreement `json:"agreement"`
	W          int             `json:"w"`
	H          int             `json:"h"`
	CreatedDay string          `json:"createdDay"`
	DecidedDay *string         `json:"decidedDay"`
	URL        string          `json:"url,omitempty"` // the public address, only while accepted
}

func scanExportPhoto(rows *sql.Rows, publicURL string) (exportPhoto, error) {
	var p exportPhoto
	var report, from, reason sql.NullString
	var lat, lon, acc, decided sql.NullInt64
	var agreedAt, created int64
	if err := rows.Scan(&p.ID, &p.Key, &p.PlaceID, &p.Layer, &p.PlaceName, &report, &p.TakenDay, &p.Source, &lat, &lon, &acc, &from,
		&p.Credit, &p.Licence, &p.Agreement.Version, &agreedAt, &p.State, &reason, &p.W, &p.H, &created, &decided); err != nil {
		return p, err
	}
	if report.Valid {
		p.Report = &report.String
	}
	if reason.Valid {
		p.Reason = &reason.String
	}
	if lat.Valid && lon.Valid && from.Valid {
		p.Pos = &exportPos{Lat: float64(lat.Int64) / 1e5, Lon: float64(lon.Int64) / 1e5, From: from.String}
		if acc.Valid {
			a := acc.Int64
			p.Pos.AccuracyM = &a
		}
	}
	p.Agreement.At = time.Unix(agreedAt, 0).UTC().Format(time.RFC3339)
	p.CreatedDay = day(created)
	if decided.Valid {
		d := day(decided.Int64)
		p.DecidedDay = &d
	}
	if p.State == "accepted" && publicURL != "" {
		p.URL = publicURL + "/photos/" + p.Key + "-d.jpg"
	}
	return p, nil
}

// WriteExport writes everything held about an account as one JSON document (api.md section 11), reading in one
// read transaction so the parts agree. Rows are streamed: memory does not grow with the account. ErrNoAccount
// comes before anything is written; an error after that leaves the document unfinished (the caller must not let
// it pass as complete).
func WriteExport(ctx context.Context, r *sql.DB, userID int64, now time.Time, opts ExportOptions, out io.Writer) error {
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

	// photos: while photos are on, or whenever the account holds any (photos.md 6.7)
	var held int
	if err := tx.QueryRowContext(ctx, photoCountSQL, userID).Scan(&held); err != nil {
		return fmt.Errorf("export photos: %w", err)
	}
	if opts.Photos || held > 0 {
		j.raw(`,"photos":[`)
		if err := eachRow(ctx, tx, photosSQL, userID, func(rows *sql.Rows, first bool) error {
			p, err := scanExportPhoto(rows, opts.PublicURL)
			if err != nil {
				return err
			}
			if !first {
				j.raw(",")
			}
			j.val(p)
			return j.err
		}); err != nil {
			return fmt.Errorf("export photos: %w", err)
		}
		j.raw("]")
	}

	// places: while places are on, or whenever the account holds any (new-places.md 4.6); at most 500 rows
	own, err := proposals.AllOwn(ctx, tx, userID)
	if err != nil {
		return fmt.Errorf("export places: %w", err)
	}
	if opts.Places || len(own) > 0 {
		j.raw(`,"places":[`)
		for i, it := range own {
			if i > 0 {
				j.raw(",")
			}
			j.val(it.Own())
		}
		j.raw("]")
	}

	// comments: while comments are on, or whenever the account holds any (comments.md 4.7); at most a few hundred
	cs, err := comments.AllOwn(ctx, tx, userID)
	if err != nil {
		return fmt.Errorf("export comments: %w", err)
	}
	if opts.Comments || len(cs) > 0 {
		j.raw(`,"comments":[`)
		for i, it := range cs {
			if i > 0 {
				j.raw(",")
			}
			j.val(it.Export())
		}
		j.raw("]")
	}

	// sharedVisits: only when the account shares any (server.md section 18)
	shared, err := visits.AllOwn(ctx, tx, userID, opts.PublicURL)
	if err != nil {
		return fmt.Errorf("export shared visits: %w", err)
	}
	if len(shared) > 0 {
		j.field(false, "sharedVisits", shared)
	}

	// reports of photos and of comments made from the account's devices (finding P7 of the review of 10 December
	// 2026): deletion treats them as the account's, so the download lists them; each key while its feature is on, or
	// whenever the account holds such reports
	for _, rk := range []struct {
		key, query string
		on         bool
	}{{"photoReports", photoReportsSQL, opts.Photos}, {"commentReports", commentReportsSQL, opts.Comments}} {
		var list []exportItemReport
		if err := eachRow(ctx, tx, rk.query, userID, func(rows *sql.Rows, _ bool) error {
			var r exportItemReport
			var note sql.NullString
			var created int64
			if err := rows.Scan(&r.Key, &r.Reason, &note, &created, &r.State); err != nil {
				return err
			}
			if note.Valid && note.String != "" {
				r.Note = &note.String
			}
			r.Day = day(created)
			list = append(list, r)
			return nil
		}); err != nil {
			return fmt.Errorf("export %s: %w", rk.key, err)
		}
		if rk.on || len(list) > 0 {
			if list == nil {
				list = []exportItemReport{}
			}
			j.field(false, rk.key, list)
		}
	}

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
