package reports

//go:generate python3 nfc_gen.py

import (
	"sort"
	"strings"
	"unicode/utf8"
)

// Hangul syllable arithmetic (Unicode chapter 3.12).
const (
	hangulSBase  = 0xAC00
	hangulLBase  = 0x1100
	hangulVBase  = 0x1161
	hangulTBase  = 0x11A7
	hangulLCount = 19
	hangulVCount = 21
	hangulTCount = 28
	hangulNCount = hangulVCount * hangulTCount
	hangulSCount = hangulLCount * hangulNCount
)

// NFC returns s in Unicode Normalization Form C. Text that is ASCII is returned at once.
func NFC(s string) string {
	ascii := true
	for i := 0; i < len(s); i++ {
		if s[i] >= utf8.RuneSelf {
			ascii = false
			break
		}
	}
	if ascii {
		return s
	}
	var d []rune
	for _, r := range s {
		d = decompose(d, r)
	}
	reorder(d)
	d = compose(d)
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range d {
		b.WriteRune(r)
	}
	return b.String()
}

func decompose(out []rune, r rune) []rune {
	if r >= hangulSBase && r < hangulSBase+hangulSCount {
		si := r - hangulSBase
		out = append(out, hangulLBase+si/hangulNCount, hangulVBase+(si%hangulNCount)/hangulTCount)
		if t := si % hangulTCount; t != 0 {
			out = append(out, hangulTBase+t)
		}
		return out
	}
	if parts, ok := canonDecomp[r]; ok {
		for _, p := range parts {
			out = decompose(out, p)
		}
		return out
	}
	return append(out, r)
}

// reorder puts every run of non-starters in canonical order (a stable sort by combining class).
func reorder(d []rune) {
	for i := 0; i < len(d); {
		if combiningClass[d[i]] == 0 {
			i++
			continue
		}
		j := i
		for j < len(d) && combiningClass[d[j]] != 0 {
			j++
		}
		run := d[i:j]
		sort.SliceStable(run, func(a, b int) bool { return combiningClass[run[a]] < combiningClass[run[b]] })
		i = j
	}
}

func composeTwo(a, b rune) (rune, bool) {
	if a >= hangulLBase && a < hangulLBase+hangulLCount && b >= hangulVBase && b < hangulVBase+hangulVCount {
		return hangulSBase + ((a-hangulLBase)*hangulVCount+(b-hangulVBase))*hangulTCount, true
	}
	if a >= hangulSBase && a < hangulSBase+hangulSCount && (a-hangulSBase)%hangulTCount == 0 && b > hangulTBase && b < hangulTBase+hangulTCount {
		return a + (b - hangulTBase), true
	}
	c, ok := composePair[[2]rune{a, b}]
	return c, ok
}

// compose is the canonical composition algorithm: each character that is not blocked from the last starter is
// combined with it when a primary composite exists.
func compose(d []rune) []rune {
	if len(d) == 0 {
		return d
	}
	out := d[:0:0]
	out = append(out, d[0])
	starter := -1
	if combiningClass[d[0]] == 0 {
		starter = 0
	}
	var lastClass uint8
	if starter < 0 {
		lastClass = 255
	}
	for _, r := range d[1:] {
		cc := combiningClass[r]
		if starter >= 0 {
			blocked := len(out)-1 != starter && (lastClass == 0 || lastClass >= cc)
			if !blocked {
				if c, ok := composeTwo(out[starter], r); ok {
					out[starter] = c
					continue
				}
			}
		}
		if cc == 0 {
			starter = len(out)
		}
		lastClass = cc
		out = append(out, r)
	}
	return out
}
