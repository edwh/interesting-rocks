// Package webtext holds the words the server shows: the sign-in and deletion mail and the pages it renders.
// They come from the one catalogue, core/text/en-GB.json. The file en-GB.json here is a generated copy
// (node scripts/app/gen-server-text.mjs); a test fails when it is stale. Nothing a person reads is written in Go.
package webtext

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
)

//go:embed en-GB.json
var raw []byte

var text map[string]string

func init() {
	if err := json.Unmarshal(raw, &text); err != nil {
		panic("webtext: en-GB.json is not a JSON object of strings: " + err.Error())
	}
}

// Lookup returns the text for a key.
func Lookup(key string) (string, bool) {
	v, ok := text[key]
	return v, ok
}

// Get returns the text for a key and panics when there is none: a missing key is a build error, found by the
// first test that renders the page, never a blank in front of a person.
func Get(key string) string {
	v, ok := text[key]
	if !ok {
		panic(fmt.Sprintf("webtext: no text for key %q: add it to core/text/en-GB.json and run node scripts/app/gen-server-text.mjs", key))
	}
	return v
}

// Keys lists the keys held, sorted.
func Keys() []string {
	out := make([]string, 0, len(text))
	for k := range text {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// Format returns the text for key with each {name} replaced by the value paired with it in kv
// (name1, value1, name2, value2, ...).
func Format(key string, kv ...string) string {
	args := make(map[string]string, len(kv)/2)
	for i := 0; i+1 < len(kv); i += 2 {
		args[kv[i]] = kv[i+1]
	}
	return fill(Get(key), args)
}

// Plural returns the text of key_one when n is 1 and of key_other otherwise (the catalogue's plural pairs, as the
// app's tn picks them), with {n} replaced by the count and each other {name} by the value paired with it in kv.
// A value named n in kv does not replace the count.
func Plural(key string, n int, kv ...string) string {
	form := key + "_other"
	if n == 1 {
		form = key + "_one"
	}
	args := make(map[string]string, len(kv)/2+1)
	for i := 0; i+1 < len(kv); i += 2 {
		args[kv[i]] = kv[i+1]
	}
	args["n"] = strconv.Itoa(n)
	return fill(Get(form), args)
}

// placeholder is a {name} in a template: lower-case letters, digits and underscores.
var placeholder = regexp.MustCompile(`\{[a-z0-9_]+\}`)

// Fill replaces each {name} of the template s that args holds with its value, in one pass over the template, so
// a value is never scanned again: text a person wrote that happens to hold "{field}" is shown as written (SD-7).
// A {name} that args does not hold is left as it is.
func Fill(s string, args map[string]string) string {
	return placeholder.ReplaceAllStringFunc(s, func(m string) string {
		if v, ok := args[m[1:len(m)-1]]; ok {
			return v
		}
		return m
	})
}

func fill(s string, args map[string]string) string { return Fill(s, args) }
