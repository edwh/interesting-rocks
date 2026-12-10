package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
)

// Error is the one error shape of the API (api.md section 2). Return one from a helper, or build one with the
// constructors below, and hand it to WriteError.
//
// The Message is plain English for a person reading a log or a curl; the app words its own text from Code, and
// the message may change. Field and Reason appear on 400 and 422 only; RetryAfterS on 429 and 503 only.
type Error struct {
	Status      int
	Code        string
	Message     string
	Field       string
	Reason      string
	RetryAfterS int
}

func (e *Error) Error() string { return e.Code + ": " + e.Message }

// The codes of api.md section 2. A test checks that each is in core/fixtures/auth/error-codes.json.
const (
	CodeBadRequest       = "bad_request"
	CodeBadEmail         = "bad_email"
	CodeLinkInvalid      = "link_invalid"
	CodeCodeInvalid      = "code_invalid"
	CodeInvalidToken     = "invalid_token"
	CodeNotSignedIn      = "not_signed_in"
	CodeForbidden        = "forbidden"
	CodeNotFound         = "not_found"
	CodeMethodNotAllowed = "method_not_allowed"
	CodeIDConflict       = "id_conflict"
	CodeCursorMismatch   = "cursor_mismatch"
	CodeSyncFull         = "sync_full"
	CodeTooManyForPlace  = "too_many_for_place"
	CodeReportLimit      = "report_limit"
	CodeTooLarge         = "too_large"
	CodeBadContentType   = "bad_content_type"
	CodeInvalid          = "invalid"
	CodeUpgradeRequired  = "upgrade_required"
	CodeRateLimited      = "rate_limited"
	CodeInternal         = "internal"
	CodeMailFailed       = "mail_failed"
	CodeBusy             = "busy"
	// Photos (docs/app/design/photos.md 6.2).
	CodePhotoLimit        = "photo_limit"        // 409, with a reason: per_visit, total or pending
	CodeBadImage          = "bad_image"          // 422: not a JPEG, over the pixel limit, or cannot be decoded
	CodeAgreementOutdated = "agreement_outdated" // 422: the record names another photo agreement than the one in force
	CodePhotosFull        = "photos_full"        // 503: the disk budget or the free-space floor, Retry-After 21600
	CodePlaceLimit        = "place_limit"        // 409, with a reason: pending or total (new-places.md 4.4)
	CodePlaceExists       = "place_exists"       // 409: the account's own place of the same name within 25 m
	CodeCommentLimit      = "comment_limit"      // 409, with a reason: per_place, pending or total (comments.md 4.4)
	CodeCommentExists     = "comment_exists"     // 409: the account's own comment of the same words on that place
)

// Errf makes an Error with a status, a code and a message.
func Errf(status int, code, message string) *Error {
	return &Error{Status: status, Code: code, Message: message}
}

// BadRequest is 400 bad_request. field is the dotted path of the offending field, or "".
func BadRequest(field, message string) *Error {
	return &Error{Status: http.StatusBadRequest, Code: CodeBadRequest, Message: message, Field: field}
}

// Invalid is 422 invalid: well formed, but breaks a rule. field and reason say which.
func Invalid(field, reason, message string) *Error {
	return &Error{Status: http.StatusUnprocessableEntity, Code: CodeInvalid, Message: message, Field: field, Reason: reason}
}

// NotFound is 404 not_found: unknown path, unknown id, or someone else's id (never 403, so ids do not leak).
func NotFound() *Error {
	return Errf(http.StatusNotFound, CodeNotFound, "Not found.")
}

// RateLimited is 429 rate_limited with Retry-After. It never says whether an address has an account.
func RateLimited(retryAfterS int) *Error {
	if retryAfterS < 1 {
		retryAfterS = 1
	}
	return &Error{Status: http.StatusTooManyRequests, Code: CodeRateLimited, Message: "Too many requests. Try again later.", RetryAfterS: retryAfterS}
}

// Internal is 500 internal; it reveals nothing about the cause.
func Internal() *Error {
	return Errf(http.StatusInternalServerError, CodeInternal, "Something went wrong on the server.")
}

type errorBody struct {
	Error       string  `json:"error"`
	Message     string  `json:"message"`
	Field       *string `json:"field,omitempty"`
	Reason      *string `json:"reason,omitempty"`
	RetryAfterS *int    `json:"retryAfterS,omitempty"`
}

// WriteError writes err as the one error shape. An *Error is written as it is; a body that was too big is 413;
// anything else is 500 internal, logged with the request id (never to the client).
func (s *Server) WriteError(w http.ResponseWriter, r *http.Request, err error) {
	var e *Error
	var tooBig *http.MaxBytesError
	switch {
	case errors.As(err, &e):
	case errors.As(err, &tooBig):
		e = Errf(http.StatusRequestEntityTooLarge, CodeTooLarge, "The request is too large.")
	default:
		s.log.Error("internal error", "req", RequestID(r.Context()), "err", err.Error())
		e = Internal()
	}
	s.writeAPIError(w, r, e)
}

func (s *Server) writeAPIError(w http.ResponseWriter, r *http.Request, e *Error) {
	if st := stateOf(r.Context()); st != nil {
		st.errCode = e.Code
	}
	body := errorBody{Error: e.Code, Message: e.Message}
	if e.Status == 400 || e.Status == 422 {
		f, rs := e.Field, e.Reason
		body.Field, body.Reason = &f, &rs
		if f == "" {
			body.Field = nil
		}
		if rs == "" {
			body.Reason = nil
		}
	}
	if e.Status == http.StatusConflict && e.Reason != "" { // photo_limit says which limit (photos.md 6.6)
		rs := e.Reason
		body.Reason = &rs
	}
	h := w.Header()
	if e.RetryAfterS > 0 && (e.Status == 429 || e.Status == 503) {
		ra := e.RetryAfterS
		body.RetryAfterS = &ra
		h.Set("Retry-After", strconv.Itoa(ra))
	}
	if e.Status == http.StatusUnauthorized {
		h.Set("WWW-Authenticate", `Bearer realm="interesting-rocks"`)
	}
	WriteJSON(w, e.Status, body)
}

// WriteJSON writes a JSON response. Responses of the API are never cached.
func WriteJSON(w http.ResponseWriter, status int, v any) {
	var buf bytes.Buffer
	if err := json.NewEncoder(&buf).Encode(v); err != nil {
		http.Error(w, `{"error":"internal","message":"Something went wrong on the server."}`, http.StatusInternalServerError)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "application/json")
	if h.Get("Cache-Control") == "" {
		h.Set("Cache-Control", "no-store")
	}
	w.WriteHeader(status)
	_, _ = w.Write(buf.Bytes())
}

// ReadJSON decodes one JSON value from the request body into dst. Unknown fields are ignored (D-API-03);
// trailing data is 400; a body over the route's cap is 413; the content type must be JSON (415). It returns an
// *Error ready for WriteError, or nil.
func ReadJSON(r *http.Request, dst any) error {
	if !isJSON(r.Header.Get("Content-Type")) {
		return Errf(http.StatusUnsupportedMediaType, CodeBadContentType, "Send application/json.")
	}
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		var tooBig *http.MaxBytesError
		var typeErr *json.UnmarshalTypeError
		switch {
		case errors.As(err, &tooBig):
			return err
		case errors.As(err, &typeErr):
			return BadRequest(typeErr.Field, "A field has the wrong type.")
		case errors.Is(err, io.EOF):
			return BadRequest("", "A JSON body is required.")
		default:
			return BadRequest("", "The body is not valid JSON.")
		}
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return err
		}
		return BadRequest("", "There is data after the JSON value.")
	}
	return nil
}

func isJSON(contentType string) bool {
	mt, _, err := mime.ParseMediaType(contentType)
	return err == nil && strings.EqualFold(mt, "application/json")
}

func isMultipart(contentType string) bool {
	mt, _, err := mime.ParseMediaType(contentType)
	return err == nil && strings.EqualFold(mt, "multipart/form-data")
}

// errCodes lists every code above, for the test that checks them against the fixture.
func errCodes() []string {
	return []string{CodeBadRequest, CodeBadEmail, CodeLinkInvalid, CodeCodeInvalid, CodeInvalidToken, CodeNotSignedIn, CodeForbidden,
		CodeNotFound, CodeMethodNotAllowed, CodeIDConflict, CodeCursorMismatch, CodeSyncFull, CodeTooManyForPlace, CodeReportLimit,
		CodeTooLarge, CodeBadContentType, CodeInvalid, CodeUpgradeRequired, CodeRateLimited, CodeInternal, CodeMailFailed, CodeBusy,
		CodePhotoLimit, CodeBadImage, CodeAgreementOutdated, CodePhotosFull, CodePlaceLimit, CodePlaceExists,
		CodeCommentLimit, CodeCommentExists}
}

// ErrCodes is errCodes for tests in other packages.
func ErrCodes() []string { return errCodes() }
