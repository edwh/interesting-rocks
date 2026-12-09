package tokens

import (
	"bytes"
	"strings"
	"testing"
)

func newIsBase64URLOfTheRequestedLength(t *testing.T) {
	tok := New(32)
	if len(tok) != 43 {
		t.Fatalf("32 bytes should be 43 characters, got %d (%q)", len(tok), tok)
	}
	if strings.ContainsAny(tok, "+/=") {
		t.Fatalf("not base64url: %q", tok)
	}
	if New(32) == tok {
		t.Fatal("two tokens were equal")
	}
	if len(New(12)) != 16 || len(New(18)) != 24 || len(New(6)) != 8 {
		t.Fatal("device id, request id and sync id lengths are 16, 24 and 8 characters")
	}
}

func hashOfDecodesAndRejectsWhatIsNotExactlyTheRightToken(t *testing.T) {
	tok := New(32)
	h, ok := HashOf(tok, 32)
	if !ok || len(h) != 32 {
		t.Fatalf("a good token must hash: ok=%v len=%d", ok, len(h))
	}
	h2, _ := HashOf(tok, 32)
	if !bytes.Equal(h, h2) {
		t.Fatal("hash is not stable")
	}
	for name, bad := range map[string]string{
		"empty":     "",
		"truncated": tok[:42],
		"extended":  tok + "A",
		"padding":   tok + "=",
		"not b64":   strings.Repeat("!", 43),
		"space":     " " + tok[1:],
	} {
		if _, ok := HashOf(bad, 32); ok {
			t.Errorf("%s: accepted", name)
		}
	}
	// 43 characters hold 258 bits: a last character with non-zero spare bits is another spelling of the same
	// 32 bytes and must not be accepted as a second token.
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
	idx := strings.IndexByte(alphabet, tok[42])
	alias := tok[:42] + string(alphabet[idx+1])
	if idx%4 == 0 { // the canonical last character has its two spare bits zero; the next one does not
		if _, ok := HashOf(alias, 32); ok {
			t.Fatal("a non-canonical spelling of the same bytes was accepted as a second token")
		}
	} else {
		t.Fatalf("a generated token ends in a non-canonical character %q", tok[42:])
	}
}

func macDependsOnSecretAndParts(t *testing.T) {
	a := MAC([]byte("secret-one"), "a", "b")
	if bytes.Equal(a, MAC([]byte("secret-two"), "a", "b")) {
		t.Fatal("secret ignored")
	}
	if bytes.Equal(MAC([]byte("s"), "ab", "c"), MAC([]byte("s"), "a", "bc")) {
		t.Fatal("parts must not run together")
	}
	if len(a) != 32 {
		t.Fatalf("len %d", len(a))
	}
}

func digitsGivesExactlyThatManyDigits(t *testing.T) {
	for i := 0; i < 50; i++ {
		d := Digits(6)
		if len(d) != 6 || strings.Trim(d, "0123456789") != "" {
			t.Fatalf("bad digits %q", d)
		}
	}
}
