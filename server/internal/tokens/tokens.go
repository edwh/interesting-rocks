// Package tokens makes and checks the random secrets of the server: device tokens, sign-in links, request ids,
// and the keyed hashes of things that must not be stored plainly.
package tokens

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"math/big"
)

var enc = base64.RawURLEncoding

// Bytes returns n random bytes from crypto/rand. It panics if the system has no randomness, because nothing
// safe can be done then.
func Bytes(n int) []byte {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic("tokens: no randomness: " + err.Error())
	}
	return b
}

// New returns n random bytes as unpadded base64url: 32 bytes are 43 characters, 18 are 24, 12 are 16, 6 are 8.
func New(n int) string { return enc.EncodeToString(Bytes(n)) }

// HashOf decodes a presented token and returns the SHA-256 of its bytes, which is what the database stores.
// It reports false when the text is not exactly the base64url spelling of n bytes: wrong length, characters
// outside the alphabet, padding, or a non-canonical last character (another spelling of the same bytes).
func HashOf(token string, n int) ([]byte, bool) {
	if len(token) != enc.EncodedLen(n) {
		return nil, false
	}
	raw, err := enc.Strict().DecodeString(token)
	if err != nil || len(raw) != n {
		return nil, false
	}
	sum := sha256.Sum256(raw)
	return sum[:], true
}

// Hash returns the SHA-256 of the bytes of a token that was just made (it cannot fail on our own output).
func Hash(token string, n int) []byte {
	h, _ := HashOf(token, n)
	return h
}

// MAC is HMAC-SHA256 over the parts, each prefixed by its length so that ("ab","c") differs from ("a","bc").
func MAC(secret []byte, parts ...string) []byte {
	m := hmac.New(sha256.New, secret)
	for _, p := range parts {
		var l [4]byte
		l[0], l[1], l[2], l[3] = byte(len(p)>>24), byte(len(p)>>16), byte(len(p)>>8), byte(len(p))
		m.Write(l[:])
		m.Write([]byte(p))
	}
	return m.Sum(nil)
}

// Digits returns n random decimal digits (for the deletion code).
func Digits(n int) string {
	out := make([]byte, n)
	ten := big.NewInt(10)
	for i := range out {
		d, err := rand.Int(rand.Reader, ten)
		if err != nil {
			panic("tokens: no randomness: " + err.Error())
		}
		out[i] = byte('0' + d.Int64())
	}
	return string(out)
}
