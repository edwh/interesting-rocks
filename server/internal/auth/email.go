// Package auth is sign-in by emailed link: the email rules, the state machine of a login, the limits, the
// store-reviewer account and the pruning of what sign-in leaves behind. It has no net/http in it (D-SRV-07).
package auth

import "strings"

const localChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.!#$%&'*+/=?^_{|}~-"

// NormaliseEmail applies the rules of api.md 5.2 (and fixture core/fixtures/auth/email-normalise.json): trim
// spaces, lower-case ASCII, then the result must be 3 to 254 printable ASCII characters with exactly one @, a
// local part of 1 to 64 characters from the allowed set with no leading, trailing or doubled dot, and a domain of
// at least two labels of 1 to 63 characters of a-z, 0-9 and hyphen, none starting or ending with a hyphen, the
// last of at least two letters. The address is never altered beyond case and trimming: no +tag or dot stripping.
func NormaliseEmail(in string) (string, bool) {
	s := strings.ToLower(strings.Trim(in, " "))
	if len(s) < 3 || len(s) > 254 {
		return "", false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < 0x21 || s[i] > 0x7e {
			return "", false
		}
	}
	if strings.Count(s, "@") != 1 {
		return "", false
	}
	local, domain, _ := strings.Cut(s, "@")
	if len(local) < 1 || len(local) > 64 {
		return "", false
	}
	for i := 0; i < len(local); i++ {
		if !strings.ContainsRune(localChars, rune(local[i])) {
			return "", false
		}
	}
	if local[0] == '.' || local[len(local)-1] == '.' || strings.Contains(local, "..") {
		return "", false
	}
	labels := strings.Split(domain, ".")
	if len(labels) < 2 {
		return "", false
	}
	for _, l := range labels {
		if len(l) < 1 || len(l) > 63 || l[0] == '-' || l[len(l)-1] == '-' {
			return "", false
		}
		for i := 0; i < len(l); i++ {
			c := l[i]
			if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') {
				return "", false
			}
		}
	}
	last := labels[len(labels)-1]
	if len(last) < 2 {
		return "", false
	}
	for i := 0; i < len(last); i++ {
		if last[i] < 'a' || last[i] > 'z' {
			return "", false
		}
	}
	return s, true
}
