// Package datafiles serves the place data files (api.md section 14, REQ-05) from one configured folder, and builds
// the Android App Links statement (section 15).
//
// A file is served only when its name is a plain name of an allowed type that is a regular file directly in the
// folder: no sub-folders, no links, nothing hidden. The bytes served are the bytes on disk: a .gz is
// application/gzip and never carries Content-Encoding. Range, If-Range, If-None-Match and Last-Modified are handled
// by net/http's ServeContent against a strong ETag (the SHA-256 of the file, kept until the file changes).
package datafiles

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Errors the API maps to its codes.
var (
	ErrNotFound = errors.New("datafiles: no such file")
	ErrBusy     = errors.New("datafiles: too many downloads at once")
)

// DownloadTime is how long one download may take.
const DownloadTime = 10 * time.Minute

// StallTime is how long a download may make no progress (one write of the copy blocked because the client does
// not read) before it is cut and its slot freed (SD-4). An I/O limit on the wall clock.
const StallTime = 30 * time.Second

// SlowGrace and SlowBytes are the least average pace of a download: once SlowGrace has passed, one that has taken fewer
// than SlowBytes a second is cut, so a client cannot hold its slot for ten minutes by reading a little now and then (I-81).
// 8 KB a second is slower than any connection the app can be used on.
const (
	SlowGrace = 60 * time.Second
	SlowBytes = 8 << 10
)

// PerClient is how many downloads one client address may hold at once, so one address cannot take every slot
// (SD-4). The manifest needs no slot.
const PerClient = 2

var nameRE = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$`)

var contentTypes = map[string]string{
	".json": "application/json",
	".gz":   "application/gzip",
	".db":   "application/octet-stream",
	".bin":  "application/octet-stream",
}

// Manifest is the data file that changes in place; every other data file's name carries its version.
const Manifest = "manifest.json"

// fresh names the files served no-cache, so a client asks again each time and gets 304 when nothing changed: the
// manifest, and the two small files that change in place with no version in their names, routing.json (the
// switch for trip planning, trips.md 2.2, decision I-56) and ads.json. Every other name is immutable for a year.
// The three are small and take no download slot (SV-DATA-25).
var fresh = map[string]bool{Manifest: true, "routing.json": true, "ads.json": true}

type etagEntry struct {
	mod  time.Time
	size int64
	etag string
}

// Files serves one folder.
type Files struct {
	dir   string
	slots chan struct{}

	mu      sync.Mutex
	etags   map[string]etagEntry
	holding map[string]int // downloads in progress by client address
}

// New serves dir with at most maxDownloads at once (at least one).
func New(dir string, maxDownloads int) *Files {
	return &Files{dir: dir, slots: make(chan struct{}, max(maxDownloads, 1)), etags: map[string]etagEntry{}, holding: map[string]int{}}
}

// take reserves a download slot for client ("" counts against no address); false when the client already holds
// PerClient downloads or every slot is busy. The returned function frees it.
func (f *Files) take(client string) (release func(), ok bool) {
	f.mu.Lock()
	if client != "" && f.holding[client] >= PerClient {
		f.mu.Unlock()
		return nil, false
	}
	select {
	case f.slots <- struct{}{}:
	default:
		f.mu.Unlock()
		return nil, false
	}
	if client != "" {
		f.holding[client]++
	}
	f.mu.Unlock()
	return func() {
		f.mu.Lock()
		if client != "" {
			if f.holding[client]--; f.holding[client] <= 0 {
				delete(f.holding, client)
			}
		}
		f.mu.Unlock()
		<-f.slots
	}, true
}

// progressWriter gives each write of a download a fresh deadline of StallTime, never past the download's end,
// so a client that stops reading is cut after StallTime instead of holding its slot for DownloadTime.
type progressWriter struct {
	http.ResponseWriter
	rc    *http.ResponseController
	start time.Time
	end   time.Time
	sent  int64
}

var errSlow = errors.New("datafiles: the client reads too slowly")

// tooSlow says whether a download that has sent so much in so long is below the least pace.
func tooSlow(sent int64, took time.Duration) bool {
	return took > SlowGrace && float64(sent) < took.Seconds()*SlowBytes
}

func (p *progressWriter) Write(b []byte) (int, error) {
	now := time.Now()
	if tooSlow(p.sent, now.Sub(p.start)) {
		return 0, errSlow
	}
	d := now.Add(StallTime)
	if d.After(p.end) {
		d = p.end
	}
	_ = p.rc.SetWriteDeadline(d)
	n, err := p.ResponseWriter.Write(b)
	p.sent += int64(n)
	return n, err
}

// Unwrap lets http.ResponseController reach the real writer.
func (p *progressWriter) Unwrap() http.ResponseWriter { return p.ResponseWriter }

// open finds a servable file: an allowed name and type, a regular file directly in the folder, not a link. The
// file opened is checked to be the one inspected, so a swap between the two steps is refused.
func (f *Files) open(name string) (*os.File, os.FileInfo, string, error) {
	if !nameRE.MatchString(name) {
		return nil, nil, "", ErrNotFound
	}
	ctype, ok := contentTypes[strings.ToLower(filepath.Ext(name))]
	if !ok {
		return nil, nil, "", ErrNotFound
	}
	path := filepath.Join(f.dir, name)
	lst, err := os.Lstat(path)
	if err != nil || !lst.Mode().IsRegular() {
		return nil, nil, "", ErrNotFound
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, nil, "", ErrNotFound
	}
	fst, err := file.Stat()
	if err != nil || !os.SameFile(lst, fst) {
		file.Close()
		return nil, nil, "", ErrNotFound
	}
	return file, fst, ctype, nil
}

// etag returns the strong ETag of an open file, computing the SHA-256 only when the name's size or modification
// time differs from what was last seen.
func (f *Files) etag(name string, file *os.File, fi os.FileInfo) (string, error) {
	f.mu.Lock()
	e, ok := f.etags[name]
	f.mu.Unlock()
	if ok && e.mod.Equal(fi.ModTime()) && e.size == fi.Size() {
		return e.etag, nil
	}
	h := sha256.New()
	if _, err := io.Copy(h, file); err != nil {
		return "", err
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	tag := `"` + hex.EncodeToString(h.Sum(nil)) + `"`
	f.mu.Lock()
	f.etags[name] = etagEntry{mod: fi.ModTime(), size: fi.Size(), etag: tag}
	f.mu.Unlock()
	return tag, nil
}

// Serve answers GET or HEAD for one file name, counting against no client address (ServeFor).
func (f *Files) Serve(w http.ResponseWriter, r *http.Request, name string) error {
	return f.ServeFor(w, r, name, "")
}

// ServeFor answers GET or HEAD for one file name for a client address. It returns ErrNotFound or ErrBusy before
// writing anything, and nil once it has answered (a client that goes away part-way is not an error here). Every
// file but the three small fresh ones (the manifest, routing.json, ads.json) takes one of the download slots, at
// most PerClient of them for one address, so a full set of slots never holds back the update check or the switch.
func (f *Files) ServeFor(w http.ResponseWriter, r *http.Request, name, client string) error {
	file, fi, ctype, err := f.open(name)
	if err != nil {
		return err
	}
	defer file.Close()
	if !fresh[name] {
		release, ok := f.take(client)
		if !ok {
			return ErrBusy
		}
		defer release()
	}
	tag, err := f.etag(name, file, fi)
	if err != nil {
		return err
	}
	h := w.Header()
	h.Set("Content-Type", ctype)
	h.Set("ETag", tag)
	h.Set("Accept-Ranges", "bytes")
	if fresh[name] {
		h.Set("Cache-Control", "no-cache")
	} else {
		h.Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	// A download may take longer than the server's write timeout: it gets its own limits (I/O limits, not
	// decisions, so they use the wall clock): DownloadTime in all, and StallTime with no progress.
	pw := &progressWriter{ResponseWriter: w, rc: http.NewResponseController(w), start: time.Now(), end: time.Now().Add(DownloadTime)}
	_ = pw.rc.SetWriteDeadline(pw.end)
	http.ServeContent(pw, r, "", fi.ModTime(), file)
	return nil
}

type statement struct {
	Relation []string `json:"relation"`
	Target   target   `json:"target"`
}

type target struct {
	Namespace   string   `json:"namespace"`
	PackageName string   `json:"package_name"`
	Prints      []string `json:"sha256_cert_fingerprints"`
}

// AppleAppSiteAssociation builds /.well-known/apple-app-site-association, the file an iPhone or iPad reads to learn
// that the emailed sign-in link (PUBLIC_URL/signin?t=...) opens the app: one entry for the app's identifier, which
// is the Apple team's id, a dot, and the bundle id (the same as the Android application id here), claiming the
// path /signin and nothing else. ok is false when either part is missing: the path must then answer 404.
func AppleAppSiteAssociation(teamID, appID string) (body []byte, ok bool) {
	teamID, appID = strings.TrimSpace(teamID), strings.TrimSpace(appID)
	if teamID == "" || appID == "" {
		return nil, false
	}
	type component struct {
		Path    string `json:"/"`
		Comment string `json:"comment"`
	}
	type detail struct {
		AppIDs     []string    `json:"appIDs"`
		Components []component `json:"components"`
	}
	var doc struct {
		Applinks struct {
			Details []detail `json:"details"`
		} `json:"applinks"`
	}
	doc.Applinks.Details = []detail{{
		AppIDs:     []string{teamID + "." + appID},
		Components: []component{{Path: "/signin", Comment: "the emailed sign-in link opens the app"}},
	}}
	b, err := json.Marshal(doc)
	if err != nil {
		return nil, false
	}
	return b, true
}

// AssetLinks builds /.well-known/assetlinks.json: one statement for appID with the release fingerprints, and one
// for appID + ".dev" with the debug fingerprint when it is set. Fingerprints are upper-cased. ok is false when
// there is no fingerprint at all: the path must then answer 404, not an empty list that claims nothing.
func AssetLinks(appID string, prints []string, debug string) (body []byte, ok bool) {
	var list []statement
	rel := []string{"delegate_permission/common.handle_all_urls"}
	var release []string
	for _, p := range prints {
		if p = strings.ToUpper(strings.TrimSpace(p)); p != "" {
			release = append(release, p)
		}
	}
	if len(release) > 0 {
		list = append(list, statement{Relation: rel, Target: target{Namespace: "android_app", PackageName: appID, Prints: release}})
	}
	if d := strings.ToUpper(strings.TrimSpace(debug)); d != "" {
		list = append(list, statement{Relation: rel, Target: target{Namespace: "android_app", PackageName: appID + ".dev", Prints: []string{d}}})
	}
	if len(list) == 0 {
		return nil, false
	}
	b, err := json.Marshal(list)
	if err != nil {
		return nil, false
	}
	return b, true
}
