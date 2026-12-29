package api

import (
	"context"
	"database/sql"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"interestingrocks/internal/hiding"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/reports"
	"interestingrocks/internal/tokens"
)

// Photos from people, build step 2 of docs/app/design/photos.md (section 6.2): E29 upload, E30 and E31 own photos,
// E32 removal, E33 a place's photos, E35 the public files. The rules and the store are in package photo; this file
// decodes, calls and encodes. With PHOTOS_ENABLED empty none of these routes exists (404); PHOTO_DIR is then only read
// by the daily prune and by account deletion, to delete what is left from a time photos were on.
func init() {
	RegisterLimiter("photo_user", fixed(10, 1.0/60))
	RegisterFeature("photos", func(s *Server) []Route {
		if !s.Cfg.PhotosEnabled {
			return nil
		}
		p := &photoAPI{s: s, files: photo.Files(filepath.Join(s.Cfg.PhotoDir, "files")), tmp: filepath.Join(s.Cfg.PhotoDir, "tmp"),
			receiving: newSlots(photo.MaxReceiving, 5), slots: make(chan struct{}, s.Cfg.MaxPhotoUploads), busy: map[int64]bool{}}
		return []Route{
			{Pattern: "POST /v1/photos", Who: Account, Multipart: true, BodyCap: photo.MaxFileBytes + 64<<10, ReadTime: UploadReadTime,
				Limits: []Limit{{"photo_user", ByAccount}}, Handler: p.upload},
			{Pattern: "GET /v1/me/photos", Who: Account, Handler: p.listOwn},
			{Pattern: "GET /v1/me/photos/{id}/image", Who: Account, Handler: p.ownImage},
			{Pattern: "DELETE /v1/photos/{id}", Who: Account, Handler: p.remove},
			{Pattern: "GET /v1/places/{placeId}/photos", Who: Device, Handler: p.ofPlace},
			{Pattern: "GET /photos/{file}", Who: Anyone, Limits: []Limit{{"data_ip", ByIP}}, Handler: p.publicFile},
			{Pattern: "POST /v1/photos/{key}/flags", Stores: true, Who: Device, BodyCap: 4 << 10, Limits: []Limit{{"flag_device", ByDevice}, {"flag_ip", ByIP}}, Handler: p.flag},
		}
	})
	RegisterLimiter("flag_device", fixed(10, 10.0/3600))
	RegisterLimiter("flag_ip", fixed(20, 40.0/3600))
	RegisterHourly("muted-photos", func(ctx context.Context, s *Server) error {
		keys, err := photo.ExpireMuted(ctx, s.DB, s.Clock.Now())
		s.deletePhotoFiles("hourly", keys...)
		if len(keys) > 0 {
			s.log.Info("hourly", "job", "muted-photos", "expired", len(keys))
		}
		return err
	})
	// The prune runs whatever PHOTOS_ENABLED says (finding P6 of the review of 10 December 2026): rows, reports and
	// files left from a time photos were on are deleted as the privacy notice promises. On a server that never had
	// photos every part finds nothing; a missing PHOTO_DIR is read as empty and never made.
	RegisterPrune("photos", func(ctx context.Context, s *Server) error {
		return s.prunePhotos(ctx)
	})
}

// clearRemovedPhotoCredit clears the credit name of removed photos (E32 adds the photo's seq; the prune clears any an
// earlier version left).
const clearRemovedPhotoCredit = `UPDATE photos SET credit = '' WHERE state = 'removed' AND credit <> ''`

// prunePhotos is the daily photo step of the prune (photos.md 6.1 and 6.3, design server.md 3.4): photos pending for
// 90 days become expired and their files go; removed rows go 30 days after their removal, and a credit name an
// earlier version left on one is cleared; open reports of a photo no longer accepted are closed and the hidden mark
// of every hidden or reported photo is worked out again (package hiding); decided reports of photos go after 180
// days; then any file no pending or accepted row keeps (a delete that failed, a crash between a write and its row)
// and any upload left in PHOTO_DIR/tmp, each over an hour old. Each part runs whatever the others did.
func (s *Server) prunePhotos(ctx context.Context) error {
	now := s.Clock.Now()
	var errs []error
	expired, err := photo.ExpirePending(ctx, s.DB, now)
	if err != nil {
		errs = append(errs, err)
	}
	s.deletePhotoFiles("prune", expired...)
	removed, err := photo.PruneRemoved(ctx, s.DB, now)
	if err != nil {
		errs = append(errs, err)
	}
	if err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, clearRemovedPhotoCredit)
		return err
	}); err != nil {
		errs = append(errs, err)
	}
	closed, rehidden, err := hiding.Photos.Daily(ctx, s.DB, now)
	if err != nil {
		errs = append(errs, err)
	}
	flags, err := photo.PruneFlags(ctx, s.DB, now)
	if err != nil {
		errs = append(errs, err)
	}
	// File times are the file system's, so the sweeps measure age by the wall clock, not the injected one.
	var orphans, failed int
	if keep, err := photo.WithFiles(ctx, s.DB.R); err != nil {
		errs = append(errs, err)
	} else {
		orphans, failed = s.photoFiles().Sweep(keep, time.Now(), photo.OrphanMinAge)
	}
	tmp := photo.SweepTmp(filepath.Join(s.Cfg.PhotoDir, "tmp"), time.Now(), time.Hour)
	s.log.Info("pruned", "step", "photos", "expired", len(expired), "removed_rows", removed, "flags", flags,
		"flags_closed", closed, "hidden_changed", rehidden, "orphan_files", orphans, "orphan_failed", failed, "tmp_files", tmp)
	return errors.Join(errs...)
}

// UploadReadTime is how long an upload's body may take to arrive (E29): a photo of about 1 MB on a weak signal.
const UploadReadTime = 120 * time.Second

// UploadStallTime is how long an upload's body may go without a byte arriving (review 4, S5): the body is ended
// then, and its temporary file removed. Longer than the 11 s gap SV-PHOTO-02 allows between the record and the file.
const UploadStallTime = 15 * time.Second

// uploadStallTest, when not 0, replaces UploadStallTime (nanoseconds): the tests shorten it (export_test.go).
var uploadStallTest atomic.Int64

func stallTime() time.Duration {
	if d := uploadStallTest.Load(); d > 0 {
		return time.Duration(d)
	}
	return UploadStallTime
}

// stallBody is an upload's body that ends when no byte arrives for UploadStallTime: before each read it moves the
// connection's read deadline (http.ResponseController) to that long from now, never past end, the 120 s the whole
// body has. A read that hits the deadline fails with os.ErrDeadlineExceeded, and so does every later one. Where the
// writer cannot set a deadline (an in-memory test server) the body is read as it is.
//
// It also asks for a pace: past slowGrace, a body that has brought less than slowBytes a second on average is ended the
// same way, so that a byte now and then does not hold a place for the whole 120 s. And until the file's own bytes begin
// it lets through only what the parts' headers and the record can need: mime/multipart keeps a part's whole header in
// memory, and would take one of 8 MB (I-81).
type stallBody struct {
	io.ReadCloser
	rc    *http.ResponseController
	start time.Time
	end   time.Time
	n     int64
	allow int64 // bytes that may still be read; -1 for no limit
}

const (
	slowGrace  = 20 * time.Second
	slowBytes  = 2 << 10
	headerRoom = 16 << 10 // a part's header and the reader's look-ahead
	recordTime = 20 * time.Second
)

func (b *stallBody) Read(p []byte) (int, error) {
	if b.allow == 0 {
		return 0, &http.MaxBytesError{Limit: photo.MaxRecordBytes + 2*headerRoom}
	}
	if b.allow > 0 && int64(len(p)) > b.allow {
		p = p[:b.allow]
	}
	if e := time.Since(b.start); e > slowGrace && float64(b.n) < slowBytes*e.Seconds() {
		return 0, os.ErrDeadlineExceeded
	}
	d := time.Now().Add(stallTime())
	if d.After(b.end) {
		d = b.end
	}
	_ = b.rc.SetReadDeadline(d)
	n, err := b.ReadCloser.Read(p)
	b.n += int64(n)
	if b.allow > 0 {
		b.allow -= int64(n)
	}
	return n, err
}

// The answers of section 6.6 that wait.
const (
	busyRetryS = 30
	fullRetryS = 21600
	ofPlaceMax = 8
)

// photoUploadHook is for the tests (export_test.go): called once an upload holds its receiving slot.
var photoUploadHook atomic.Pointer[func()]

// An upload holds two kinds of slot, one after the other (review 4, S5), so a client that sends slowly or stops can
// never hold what making the copies needs: a receiving slot (photo.MaxReceiving in the server, and one upload per
// account) from before its file is read until its temporary file is gone, then, once the whole file is on disk, one of
// MAX_PHOTO_UPLOADS slots around the decode, the writing of the copies and the insert, waited for (until the request's
// deadline) rather than refused, since the file has arrived. Decoding itself is one at a time (package photo).
type photoAPI struct {
	s         *Server
	files     photo.Files
	tmp       string
	receiving *slots        // photo.MaxReceiving, a share of them for one client address
	slots     chan struct{} // MAX_PHOTO_UPLOADS
	mu        sync.Mutex
	busy      map[int64]bool // accounts with an upload in progress
	full      string         // the day the last "photos full" line was logged
}

// enter takes a receiving slot for an account: false when the server is receiving photo.MaxReceiving uploads, the client
// address has its share of them, or the account one.
func (p *photoAPI) enter(userID int64, client string) (release func(), ok bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.busy[userID] {
		return nil, false
	}
	leave, ok := p.receiving.take(client)
	if !ok {
		return nil, false
	}
	p.busy[userID] = true
	return func() {
		p.mu.Lock()
		delete(p.busy, userID)
		p.mu.Unlock()
		leave()
	}, true
}

// store waits for one of the MAX_PHOTO_UPLOADS slots of an upload whose file has arrived; the error is the context's
// when the request ends first.
func (p *photoAPI) store(ctx context.Context) (release func(), err error) {
	select {
	case p.slots <- struct{}{}:
		return func() { <-p.slots }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (p *photoAPI) url(key, size string) string {
	return p.s.Cfg.PublicURL + "/photos/" + key + "-" + size + ".jpg"
}

func day(unix int64) string { return time.Unix(unix, 0).UTC().Format("2006-01-02") }

// own is the E30 item: what the author sees of their own photo, in any state.
func (p *photoAPI) own(it photo.Item) map[string]any {
	m := map[string]any{
		"id": it.ID, "key": it.Key, "placeId": it.PlaceID, "report": it.Report, "takenDay": it.TakenDay, "state": it.OwnState(),
		"reason": it.Reason, "pos": nil, "credit": it.Credit, "createdDay": day(it.CreatedAt), "decidedDay": nil, "w": it.W, "h": it.H,
	}
	if it.Pos != nil {
		pos := map[string]any{"lat": it.Pos.Lat, "lon": it.Pos.Lon, "from": it.Pos.From}
		if it.Pos.AccuracyM != nil {
			pos["accuracyM"] = *it.Pos.AccuracyM
		}
		m["pos"] = pos
	}
	if it.DecidedAt != nil {
		m["decidedDay"] = day(*it.DecidedAt)
	}
	if s := it.OwnState(); s == "accepted" || s == "shown" {
		m["url"] = p.url(it.Key, "d")
	}
	return m
}

// publicAuthor is the public handle of a person whose photos (E33) and comments (E46) are shown: 12 base64url
// characters of HMAC(secret, "photo-author:" + user id), enough to hide one person's photos and comments on a phone
// (comments.md 3.4), unlinkable to the review handle. Both endpoints call this one function, so they never differ.
func (s *Server) publicAuthor(userID int64) string {
	return base64.RawURLEncoding.EncodeToString(tokens.MAC(s.Secret, "photo-author:"+strconv.FormatInt(userID, 10)))[:12]
}

func recordFault(f *reports.Fault) *Error {
	msg := "The photo record breaks a rule."
	switch {
	case f.Status == http.StatusBadRequest:
		msg = "The photo record is missing a field or a field has the wrong type."
	case f.Code == CodeAgreementOutdated:
		msg = "The photo agreement has changed: agree to the new one first."
	}
	return &Error{Status: f.Status, Code: f.Code, Message: msg, Field: f.Field, Reason: f.Reason}
}

func tooLarge() *Error {
	return Errf(http.StatusRequestEntityTooLarge, CodeTooLarge, "The request is too large.")
}

func isTooBig(err error) bool {
	var mbe *http.MaxBytesError
	return errors.As(err, &mbe) || errors.Is(err, photo.ErrTooLarge)
}

// upload is E29. In order: the record part (first, at most 4 KB) and its checks; a stored photo of the same id is
// answered at once, before the file is read (200, or 409 for another SHA-256); a receiving slot; the counted limits;
// the disk budget; then the file part is spooled to PHOTO_DIR/tmp while hashed and checked against the record; only
// then, holding a MAX_PHOTO_UPLOADS slot, it is made into its two copies, written under a new key, and the row is
// stored in one transaction. The whole body is read through stallBody: no byte for UploadStallTime ends it (400, as
// for any body that cannot be read). The temporary file is deleted whatever happens.
func (p *photoAPI) upload(w http.ResponseWriter, r *http.Request) {
	s := p.s
	ctx := r.Context()
	acc, _ := AccountFrom(ctx)
	rc := http.NewResponseController(w)
	began := time.Now()
	body := &stallBody{ReadCloser: r.Body, rc: rc, start: began, end: began.Add(recordTime), allow: headerRoom + photo.MaxRecordBytes}
	r.Body = body
	mr, err := r.MultipartReader()
	if err != nil {
		s.WriteError(w, r, BadRequest("", "The body is not multipart/form-data with a boundary."))
		return
	}
	part, err := mr.NextPart()
	if err != nil || part.FormName() != "record" {
		if isTooBig(err) {
			s.WriteError(w, r, tooLarge())
			return
		}
		s.WriteError(w, r, &Error{Status: http.StatusBadRequest, Code: CodeBadRequest, Message: "The part record must come first.", Field: "record", Reason: "missing"})
		return
	}
	raw, err := io.ReadAll(io.LimitReader(part, photo.MaxRecordBytes+1))
	if err != nil {
		if isTooBig(err) {
			s.WriteError(w, r, tooLarge())
			return
		}
		s.WriteError(w, r, BadRequest("record", "The record could not be read."))
		return
	}
	if len(raw) > photo.MaxRecordBytes {
		s.WriteError(w, r, &Error{Status: http.StatusRequestEntityTooLarge, Code: CodeTooLarge, Message: "The record is over 4 KB."})
		return
	}
	now := s.Clock.Now()
	rec, fault := photo.ValidateRecord(raw, now, int64(s.Cfg.PhotoAgreementMin), int64(s.Cfg.PhotoAgreement))
	if fault != nil {
		s.WriteError(w, r, recordFault(fault))
		return
	}

	switch old, err := photo.FindOwn(ctx, s.DB.R, acc.UserID, rec.ID); {
	case err == nil:
		if string(old.SHA256) != string(rec.SHA256[:]) {
			s.WriteError(w, r, Errf(http.StatusConflict, CodeIDConflict, "A photo with this id already exists with another file."))
			return
		}
		WriteJSON(w, http.StatusOK, map[string]any{"photo": p.own(old)})
		return
	case !errors.Is(err, photo.ErrNotFound):
		s.WriteError(w, r, err)
		return
	}

	release, ok := p.enter(acc.UserID, ClientKey(ctx))
	if !ok {
		s.WriteError(w, r, &Error{Status: http.StatusServiceUnavailable, Code: CodeBusy, Message: "Other photos are being sent. Try again shortly.", RetryAfterS: busyRetryS})
		return
	}
	defer release()
	if f := photoUploadHook.Load(); f != nil {
		(*f)()
	}

	if err := photo.CheckLimits(ctx, s.DB.R, now, acc.UserID, rec.Report); err != nil {
		var lim *photo.LimitError
		var daily *photo.DailyLimitError
		switch {
		case errors.As(err, &lim):
			s.WriteError(w, r, &Error{Status: http.StatusConflict, Code: CodePhotoLimit, Message: "The account holds as many photos as it may.", Reason: lim.Reason})
		case errors.As(err, &daily):
			s.WriteError(w, r, RateLimited(daily.RetryAfterS))
		default:
			s.WriteError(w, r, err)
		}
		return
	}
	if full, err := p.isFull(ctx, now, acc.UserID); err != nil || full {
		if err == nil {
			err = &Error{Status: http.StatusServiceUnavailable, Code: CodePhotosFull, Message: "There is no room for new photos just now.", RetryAfterS: fullRetryS}
		}
		s.WriteError(w, r, err)
		return
	}

	body.end, body.allow = began.Add(UploadReadTime), headerRoom
	part, err = mr.NextPart()
	body.allow = -1
	if err != nil || part.FormName() != "file" {
		if isTooBig(err) {
			s.WriteError(w, r, tooLarge())
			return
		}
		s.WriteError(w, r, &Error{Status: http.StatusBadRequest, Code: CodeBadRequest, Message: "The part file must follow the record.", Field: "file", Reason: "missing"})
		return
	}
	sp, err := photo.Spool(p.tmp, part)
	if err != nil {
		if isTooBig(err) {
			s.WriteError(w, r, &Error{Status: http.StatusRequestEntityTooLarge, Code: CodeTooLarge, Message: "The photo is over 8 MB."})
			return
		}
		if errors.Is(err, os.ErrDeadlineExceeded) {
			s.log.Info("photo upload ended", "req", RequestID(ctx), "why", "the body stalled or ran out of time")
		} else {
			var pe *os.PathError
			if errors.As(err, &pe) {
				s.WriteError(w, r, err) // the server's own folder: 500, logged
				return
			}
		}
		s.WriteError(w, r, BadRequest("file", "The file could not be read."))
		return
	}
	defer sp.Remove()
	// The file is in: the read deadline goes to the request's own, so the server's watch for a closed connection
	// (which starts once the body is read to its end) is not ended by the stall deadline while the copies are made.
	if dl, ok := ctx.Deadline(); ok {
		_ = rc.SetReadDeadline(dl)
	}
	if f := sp.Matches(rec); f != nil {
		s.WriteError(w, r, recordFault(f))
		return
	}
	done, err := p.store(ctx)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	defer done()
	f, err := os.Open(sp.Path)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	copies, err := photo.Make(ctx, f)
	f.Close()
	if err != nil {
		if errors.Is(err, photo.ErrNotJPEG) || errors.Is(err, photo.ErrPixels) || errors.Is(err, photo.ErrBadImage) {
			s.WriteError(w, r, &Error{Status: http.StatusUnprocessableEntity, Code: CodeBadImage, Message: "The file is not a JPEG this server can use."})
			return
		}
		s.WriteError(w, r, err)
		return
	}
	key := tokens.New(16)
	if err := p.files.Write(key, copies); err != nil {
		s.WriteError(w, r, err)
		return
	}
	it, created, err := photo.Insert(ctx, s.DB, now, acc.UserID, rec, key, copies)
	if err != nil || !created {
		p.deleteFiles(r, key)
	}
	switch {
	case errors.Is(err, photo.ErrIDConflict):
		s.WriteError(w, r, Errf(http.StatusConflict, CodeIDConflict, "A photo with this id already exists with another file."))
	case err != nil:
		s.WriteError(w, r, err)
	case !created:
		WriteJSON(w, http.StatusOK, map[string]any{"photo": p.own(it)})
	default:
		WriteJSON(w, http.StatusCreated, map[string]any{"photo": p.own(it)})
	}
}

// isFull is the disk budget of section 6.6: all copies plus the room of one more upload must stay under
// PHOTO_BUDGET_MB, and the file system must keep PHOTO_MIN_FREE_MB free. While it lasts one line a day is logged. For an
// account none of whose photos has been accepted it is also full once the photos still waiting take their part of the
// budget (photo.UncheckedPart); a muted one counts as such, and is answered as anyone is.
func (p *photoAPI) isFull(ctx context.Context, now time.Time, userID int64) (bool, error) {
	waiting, known, muted, err := photo.Standing(ctx, p.s.DB.R, userID)
	if err != nil {
		return false, err
	}
	used, err := photo.Used(ctx, p.s.DB.R)
	if err != nil {
		return false, err
	}
	budget := int64(p.s.Cfg.PhotoBudgetMB) << 20
	free, sized := photo.FreeBytes(string(p.files))
	floor := uint64(p.s.Cfg.PhotoMinFreeMB) << 20
	if (!known || muted) && waiting >= budget/photo.UncheckedPart {
		return true, nil
	}
	if used+photo.BudgetRoomMB<<20 < budget && (!sized || free >= floor) {
		return false, nil
	}
	p.mu.Lock()
	today := now.UTC().Format("2006-01-02")
	first := p.full != today
	p.full = today
	p.mu.Unlock()
	if first {
		p.s.log.Warn("photos full", "used_mb", used>>20, "budget_mb", p.s.Cfg.PhotoBudgetMB, "free_mb", free>>20, "min_free_mb", p.s.Cfg.PhotoMinFreeMB)
	}
	return true, nil
}

func (p *photoAPI) deleteFiles(r *http.Request, key string) {
	p.s.deletePhotoFiles(RequestID(r.Context()), key)
}

// listOwn is E30: the caller's own photos in every state, newest first.
func (p *photoAPI) listOwn(w http.ResponseWriter, r *http.Request) {
	s := p.s
	acc, _ := AccountFrom(r.Context())
	q := r.URL.Query()
	limit, err := intParam(q.Get("limit"), 50, 1, 100, "limit")
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	var before int64
	if c := q.Get("cursor"); c != "" {
		n, e := strconv.ParseInt(c, 10, 64)
		if e != nil || n < 1 {
			s.WriteError(w, r, BadRequest("cursor", "cursor is not one this server gave."))
			return
		}
		before = n
	}
	place := q.Get("place")
	if place != "" && !reports.PlaceIDRE.MatchString(place) {
		s.WriteError(w, r, BadRequest("place", "place is not a place id."))
		return
	}
	items, next, err := photo.ListOwn(r.Context(), s.DB, acc.UserID, place, before, limit)
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	out := make([]any, len(items))
	for i, it := range items {
		out[i] = p.own(it)
	}
	var nextV any
	if next != 0 {
		nextV = strconv.FormatInt(next, 10)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"photos": out, "next": nextV})
}

// serveCopy writes one copy file.
func (p *photoAPI) serveCopy(w http.ResponseWriter, r *http.Request, key, size string) {
	f, err := os.Open(p.files.Path(key, size))
	if err != nil {
		p.s.log.Error("photo file missing", "req", RequestID(r.Context()), "size", size)
		p.s.WriteError(w, r, NotFound())
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", "image/jpeg")
	http.ServeContent(w, r, "", time.Time{}, f)
}

// ownImage is E31: the author's own copy of a pending or accepted photo, never kept by a cache.
func (p *photoAPI) ownImage(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	size := r.URL.Query().Get("size")
	if size != "t" && size != "d" {
		p.s.WriteError(w, r, BadRequest("size", "size is t or d."))
		return
	}
	it, err := photo.FindOwn(r.Context(), p.s.DB.R, acc.UserID, r.PathValue("id"))
	if errors.Is(err, photo.ErrNotFound) || (err == nil && !photo.HasFiles(it.State)) {
		p.s.WriteError(w, r, NotFound())
		return
	}
	if err != nil {
		p.s.WriteError(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	p.serveCopy(w, r, it.Key, size)
}

// remove is E32: the author removes a photo in any state; idempotent; the files go after the commit.
func (p *photoAPI) remove(w http.ResponseWriter, r *http.Request) {
	acc, _ := AccountFrom(r.Context())
	it, hadFiles, err := photo.Remove(r.Context(), p.s.DB, p.s.Clock.Now(), acc.UserID, r.PathValue("id"))
	if errors.Is(err, photo.ErrNotFound) {
		p.s.WriteError(w, r, NotFound())
		return
	}
	if err != nil {
		p.s.WriteError(w, r, err)
		return
	}
	if hadFiles {
		p.deleteFiles(r, it.Key)
	}
	// A removed photo keeps no open report (package hiding) and not the name it was credited with (finding P9 of the
	// review of 10 December 2026): the row stays 30 days only so the person's other phones learn of the removal. A
	// failure here is put right by the daily prune.
	if err := p.s.DB.Tx(r.Context(), func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(r.Context(), clearRemovedPhotoCredit+` AND seq = ?`, it.Seq); err != nil {
			return err
		}
		return hiding.Photos.SettleTx(r.Context(), tx, p.s.Clock.Now(), it.Seq)
	}); err != nil {
		p.s.log.Error("a removed photo not cleared", "req", RequestID(r.Context()), "err", err.Error())
	} else {
		it.Credit = ""
	}
	WriteJSON(w, http.StatusOK, map[string]any{"photo": p.own(it)})
}

// ofPlace is E33: what everyone sees of a place's photos. No position, no id, no address, and no day of the visit
// (finding P3 of the review of 10 December 2026: no app showed it; the released apps read it only when present).
func (p *photoAPI) ofPlace(w http.ResponseWriter, r *http.Request) {
	place := r.PathValue("placeId")
	if !reports.PlaceIDRE.MatchString(place) {
		p.s.WriteError(w, r, BadRequest("placeId", "placeId is not a place id."))
		return
	}
	items, err := photo.OfPlace(r.Context(), p.s.DB, place, ofPlaceMax)
	if err != nil {
		p.s.WriteError(w, r, err)
		return
	}
	out := make([]any, len(items))
	for i, it := range items {
		out[i] = map[string]any{
			"key": it.Key, "url": p.url(it.Key, "d"), "thumbUrl": p.url(it.Key, "t"), "w": it.W, "h": it.H,
			"credit": it.Credit, "licence": it.Licence, "author": p.s.publicAuthor(it.UserID),
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"photos": out, "day": p.s.Clock.Now().UTC().Format("2006-01-02")})
}

var keyRE = regexp.MustCompile(`^[A-Za-z0-9_-]{22}$`)

// publicFile is E35: a copy of an accepted photo, after one indexed look-up; any other case is the same 404.
func (p *photoAPI) publicFile(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("file")
	key, size := "", ""
	switch {
	case strings.HasSuffix(name, "-d.jpg"):
		key, size = strings.TrimSuffix(name, "-d.jpg"), "d"
	case strings.HasSuffix(name, "-t.jpg"):
		key, size = strings.TrimSuffix(name, "-t.jpg"), "t"
	}
	if !keyRE.MatchString(key) {
		p.s.WriteError(w, r, NotFound())
		return
	}
	if _, err := photo.Public(r.Context(), p.s.DB, key); err != nil {
		if !errors.Is(err, photo.ErrNotFound) {
			p.s.log.Error("photo look-up failed", "req", RequestID(r.Context()), "err", err.Error())
		}
		p.s.WriteError(w, r, NotFound())
		return
	}
	h := w.Header()
	h.Set("Cache-Control", "public, max-age=3600")
	h.Set("ETag", `"`+key+"-"+size+`"`) // a key's files are written once and never change
	h.Set("Cross-Origin-Resource-Policy", "cross-origin")
	p.serveCopy(w, r, key, size)
}

type flagBody struct {
	Reason *string `json:"reason"`
	Note   *string `json:"note"`
}

// readFlagBody reads the body of a report of a photo (E34) or a comment (E49), { reason, note? }: reason required
// (400) and one of reasons (422 bad_value); note cleaned, at most 300 characters (bad_length) and with no control,
// direction-changing or invisible character (control_char). An empty note is none.
func readFlagBody(r *http.Request, reasons []string) (reason string, note *string, err error) {
	var b flagBody
	if err := ReadJSON(r, &b); err != nil {
		return "", nil, err
	}
	if b.Reason == nil {
		return "", nil, BadRequest("reason", "reason is required.")
	}
	if !slices.Contains(reasons, *b.Reason) {
		return "", nil, Invalid("reason", "bad_value", "reason is not one of the reasons of a report.")
	}
	if b.Note != nil {
		n := reports.CleanText(*b.Note)
		switch {
		case utf8.RuneCountInString(n) > photo.MaxFlagNote:
			return "", nil, Invalid("note", "bad_length", "note is at most 300 characters.")
		case reports.HasControl(n, true):
			return "", nil, Invalid("note", "control_char", "note holds a character that is not allowed.")
		}
		note = &n
	}
	return *b.Reason, note, nil
}

// flag is E34: a device, signed in or not, reports an accepted photo. One report per device and photo (a repeat is
// 200 and changes nothing); open reports from devices of three different accounts hide the photo until the reviewer
// decides (package hiding). 404 for any key that is not an accepted photo, the same for every reason.
func (p *photoAPI) flag(w http.ResponseWriter, r *http.Request) {
	dev, _ := DeviceFrom(r.Context())
	key := r.PathValue("key")
	if !keyRE.MatchString(key) {
		p.s.WriteError(w, r, NotFound())
		return
	}
	reason, note, err := readFlagBody(r, photo.FlagReasons)
	if err != nil {
		p.s.WriteError(w, r, err)
		return
	}
	_, err = hiding.Photos.Report(r.Context(), p.s.DB, p.s.Clock.Now(), key, dev.ID, reason, note)
	switch {
	case errors.Is(err, hiding.ErrNotFound):
		p.s.WriteError(w, r, NotFound())
	case err != nil:
		p.s.WriteError(w, r, err)
	default:
		WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
	}
}

// SweepPhotoTemp deletes uploads left in PHOTO_DIR/tmp more than an hour old (a stopped server's), and says how many.
// Run calls it at start when photos are on.
func (s *Server) SweepPhotoTemp() int {
	if !s.Cfg.PhotosEnabled {
		return 0
	}
	n := photo.SweepTmp(filepath.Join(s.Cfg.PhotoDir, "tmp"), time.Now(), time.Hour)
	if n > 0 {
		s.log.Info("photo uploads swept", "files", n)
	}
	return n
}
