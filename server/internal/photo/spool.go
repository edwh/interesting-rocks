package photo

import (
	"crypto/sha256"
	"io"
	"os"

	"interestingrocks/internal/reports"
)

// Spooled is an uploaded file held in a temporary file only while its request runs (section 4: the original is not
// kept).
type Spooled struct {
	Path string
	Sum  [32]byte
	N    int64
}

// Spool copies r into a new temporary file in dir (mode 0600), hashing it as it goes, and stops one byte past
// MaxFileBytes: over it, the file is deleted and the answer is ErrTooLarge. On any error nothing is left in dir.
func Spool(dir string, r io.Reader) (*Spooled, error) {
	f, err := os.CreateTemp(dir, "up-*")
	if err != nil {
		return nil, err
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, h), io.LimitReader(r, MaxFileBytes+1))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil && n > MaxFileBytes {
		err = ErrTooLarge
	}
	if err != nil {
		_ = os.Remove(f.Name())
		return nil, err
	}
	s := &Spooled{Path: f.Name(), N: n}
	copy(s.Sum[:], h.Sum(nil))
	return s, nil
}

// Matches compares the file with what its record declared: the length, then the SHA-256 (422 invalid, reason
// mismatch).
func (s *Spooled) Matches(rec *Record) *reports.Fault {
	if s.N != rec.Bytes {
		return &reports.Fault{Status: 422, Code: "invalid", Field: "bytes", Reason: "mismatch"}
	}
	if s.Sum != rec.SHA256 {
		return &reports.Fault{Status: 422, Code: "invalid", Field: "sha256", Reason: "mismatch"}
	}
	return nil
}

// Remove deletes the temporary file; it is called whether the upload succeeded or not.
func (s *Spooled) Remove() {
	if s != nil {
		_ = os.Remove(s.Path)
	}
}
