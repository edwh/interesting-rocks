package api_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"interestingrocks/internal/auth"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

// The scripted scenarios of core/fixtures/auth/signin-flow.json, played against the real handler with a fake clock
// and a fake mailer. The vocabulary is written in the file's own "vocabulary" key.

type flowStep struct {
	Do     string            `json:"do"`
	As     string            `json:"as"`
	Method string            `json:"method"`
	Path   string            `json:"path"`
	Body   json.RawMessage   `json:"body"`
	Label  string            `json:"label"`
	Save   map[string]string `json:"save"`
	Ms     int64             `json:"ms"`
	Nth    *int              `json:"nth"`
	On     string            `json:"on"`
	Expect struct {
		Status     int               `json:"status"`
		Body       any               `json:"body"`
		Shape      map[string]string `json:"shape"`
		Absent     []string          `json:"absent"`
		SameBodyAs string            `json:"sameBodyAs"`
		Count      *int              `json:"count"`
		To         string            `json:"to"`
	} `json:"expect"`
}

type flowFile struct {
	StartMs   int64  `json:"startMs"`
	PublicURL string `json:"publicUrl"`
	Scenarios []struct {
		Name  string     `json:"name"`
		About string     `json:"about"`
		Steps []flowStep `json:"steps"`
	} `json:"scenarios"`
}

// subset reports whether every key written in want is present and equal in got (objects recursively; arrays and
// scalars exactly).
func subset(want, got any) bool {
	switch w := want.(type) {
	case map[string]any:
		g, ok := got.(map[string]any)
		if !ok {
			return false
		}
		for k, wv := range w {
			gv, present := g[k]
			if !present || !subset(wv, gv) {
				return false
			}
		}
		return true
	default:
		return reflect.DeepEqual(want, got)
	}
}

func pathGet(m map[string]any, dotted string) (any, bool) {
	var cur any = m
	for _, part := range strings.Split(dotted, ".") {
		obj, ok := cur.(map[string]any)
		if !ok {
			return nil, false
		}
		if cur, ok = obj[part]; !ok {
			return nil, false
		}
	}
	return cur, true
}

var (
	b64urlRE = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)
	rfcRE    = regexp.MustCompile(`^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$`)
)

func shapeOK(kind string, v any) bool {
	switch {
	case strings.HasPrefix(kind, "base64url:"):
		s, ok := v.(string)
		var n int
		fmt.Sscanf(kind, "base64url:%d", &n)
		return ok && len(s) == n && b64urlRE.MatchString(s)
	case strings.HasPrefix(kind, "digits:"):
		s, ok := v.(string)
		var n int
		fmt.Sscanf(kind, "digits:%d", &n)
		return ok && len(s) == n && strings.Trim(s, "0123456789") == ""
	case kind == "rfc3339":
		s, ok := v.(string)
		return ok && rfcRE.MatchString(s)
	case kind == "int":
		f, ok := v.(float64)
		return ok && f == float64(int64(f))
	case kind == "string":
		_, ok := v.(string)
		return ok
	}
	return false
}

func TestSignInFlowFixtures(t *testing.T) {
	var ff flowFile
	fixtures.JSON(t, "auth/signin-flow.json", &ff)
	if len(ff.Scenarios) < 15 || ff.StartMs != testutil.StartTime.UnixMilli() || ff.PublicURL != testutil.PublicURL {
		t.Fatalf("fixture header: %d scenarios, start %d, url %q", len(ff.Scenarios), ff.StartMs, ff.PublicURL)
	}
	for _, sc := range ff.Scenarios {
		sc := sc
		t.Run("SV-AUTH-40 fixture scenario "+sc.Name+" [REQ-07]", func(t *testing.T) {
			var fault atomic.Bool
			h := testutil.New(t, testutil.Unlimited(), testutil.WithHooks(auth.Hooks{AfterApprove: func() error {
				if fault.CompareAndSwap(true, false) {
					return errors.New("injected fault")
				}
				return nil
			}}))
			devs := map[string]string{"A": h.NewDevice().Token, "B": h.NewDevice().Token, "none": "", "bogus": strings.Repeat("Z", 43)}
			saved := map[string]string{}
			bodies := map[string][]byte{}
			sub := func(s string) string {
				if strings.HasPrefix(s, "$") {
					if v, ok := saved[s[1:]]; ok {
						return v
					}
				}
				for k, v := range saved {
					s = strings.ReplaceAll(s, "$"+k, v)
				}
				return s
			}
			var subAny func(v any) any
			subAny = func(v any) any {
				switch x := v.(type) {
				case string:
					return sub(x)
				case map[string]any:
					out := map[string]any{}
					for k, vv := range x {
						out[k] = subAny(vv)
					}
					return out
				}
				return v
			}
			for i, st := range sc.Steps {
				where := fmt.Sprintf("step %d (%s)", i+1, st.Do)
				switch st.Do {
				case "advance":
					h.Clock.Advance(time.Duration(st.Ms) * time.Millisecond)
				case "fault":
					fault.Store(true)
				case "mail":
					all := h.Mail.All()
					if st.Expect.Count != nil && len(all) != *st.Expect.Count {
						t.Fatalf("%s: %d mails, want %d", where, len(all), *st.Expect.Count)
					}
					idx := len(all) - 1
					if st.Nth != nil {
						idx = *st.Nth
					}
					if (st.Expect.To != "" || len(st.Save) > 0) && (idx < 0 || idx >= len(all)) {
						t.Fatalf("%s: no mail at %d", where, idx)
					}
					if st.Expect.To != "" && all[idx].To != st.Expect.To {
						t.Fatalf("%s: mail to %q, want %q", where, all[idx].To, st.Expect.To)
					}
					for name := range st.Save {
						saved[name] = testutil.LinkOf(all[idx])
						if len(saved[name]) != 43 {
							t.Fatalf("%s: link %q", where, saved[name])
						}
					}
				case "request":
					var body any
					if len(st.Body) > 0 {
						var raw any
						if err := json.Unmarshal(st.Body, &raw); err != nil {
							t.Fatal(err)
						}
						body = subAny(raw)
						enc, _ := json.Marshal(body)
						body = string(enc)
					}
					r := h.Do(st.Method, sub(st.Path), devs[st.As], body)
					if r.Status != st.Expect.Status {
						t.Fatalf("%s: %s %s: status %d, want %d: %s", where, st.Method, st.Path, r.Status, st.Expect.Status, r.Raw)
					}
					var got map[string]any
					_ = json.Unmarshal(r.Raw, &got)
					if st.Expect.Body != nil && !subset(subAny(st.Expect.Body), got) {
						t.Fatalf("%s: body %s does not contain %v", where, r.Raw, st.Expect.Body)
					}
					for key, kind := range st.Expect.Shape {
						if v, ok := pathGet(got, key); !ok || !shapeOK(kind, v) {
							t.Fatalf("%s: %s is %v, want %s (body %s)", where, key, v, kind, r.Raw)
						}
					}
					for _, key := range st.Expect.Absent {
						if _, ok := pathGet(got, key); ok {
							t.Fatalf("%s: %s must be absent (body %s)", where, key, r.Raw)
						}
					}
					if st.Expect.SameBodyAs != "" && !bytes.Equal(bodies[st.Expect.SameBodyAs], r.Raw) {
						t.Fatalf("%s: body %s differs from %q: %s", where, r.Raw, st.Expect.SameBodyAs, bodies[st.Expect.SameBodyAs])
					}
					if st.Label != "" {
						bodies[st.Label] = r.Raw
					}
					for name, path := range st.Save {
						v, ok := pathGet(got, path)
						if !ok {
							t.Fatalf("%s: nothing at %s to save", where, path)
						}
						saved[name] = fmt.Sprint(v)
					}
				default:
					t.Fatalf("%s: unknown step kind", where)
				}
			}
		})
	}
}

// parseLink implements the rules of core/fixtures/auth/deep-links.json for the configured host: the server's own
// check that the links it builds are the links the app accepts.
func parseLink(raw string) (string, bool) {
	u, err := urlParse(raw)
	if err != nil || strings.ContainsAny(raw, " \t\r\n") || strings.Contains(raw, "#") {
		return "", false
	}
	if !strings.EqualFold(u.Scheme, "https") || u.User != nil || u.Port() != "" || !strings.EqualFold(u.Host, "rocks.example.org") {
		return "", false
	}
	if u.Path != "/signin" && u.Path != "/signin/" {
		return "", false
	}
	vals := u.Query()
	ts := vals["t"]
	if len(ts) != 1 || len(ts[0]) != 43 || !b64urlRE.MatchString(ts[0]) || strings.Contains(u.RawQuery, "%") {
		return "", false
	}
	return ts[0], true
}

func TestSignInLinks_MatchTheAppsParser(t *testing.T) {
	t.Run("SV-AUTH-42 D-API-16 the links the server builds are accepted by the deep-link rules of the fixture, and the rules as written here agree with every fixture row [REQ-07]", func(t *testing.T) {
		var rows []struct {
			Name  string  `json:"name"`
			URL   string  `json:"url"`
			Token *string `json:"token"`
		}
		fixtures.JSON(t, "auth/deep-links.json", &rows)
		if len(rows) < 15 {
			t.Fatalf("%d rows", len(rows))
		}
		for _, r := range rows {
			tok, ok := parseLink(r.URL)
			if (r.Token == nil) == ok || (ok && tok != *r.Token) {
				t.Errorf("[%s] %q: parsed %q %v, fixture says %v", r.Name, r.URL, tok, ok, r.Token)
			}
		}
		h := testutil.New(t)
		d := h.NewDevice()
		_, link := h.StartSignIn(d, alice)
		text := h.Mail.Last().Text
		i := strings.Index(text, "https://")
		built := strings.Fields(text[i:])[0]
		if tok, ok := parseLink(built); !ok || tok != link {
			t.Fatalf("the link in the mail %q is not accepted by the app's rules", built)
		}
	})
}
