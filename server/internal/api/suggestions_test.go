package api_test

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"interestingrocks/internal/testutil"
)

// sugID makes a canonical UUIDv7 at the harness clock with a distinguishing tail.
func sugID(h *testutil.Harness, n int) string {
	ms := strconv.FormatInt(h.Clock.Now().UnixMilli(), 16)
	for len(ms) < 12 {
		ms = "0" + ms
	}
	tail := strconv.Itoa(n)
	for len(tail) < 12 {
		tail = "0" + tail
	}
	return ms[:8] + "-" + ms[8:12] + "-7abc-9def-" + tail
}

func suggestion(id string) map[string]any {
	return map[string]any{
		"id": id, "name": "County sculpture trail register", "url": "https://example.org/sculpture-trail",
		"covers": "Public sculpture in Devon", "layer": "artwork", "size": "about 300 records", "format": "csv",
		"licence": "ogl", "why": "Has dated photos and exact positions.", "iRunIt": false, "contactOk": false,
	}
}

type failingTransport struct{ calls *atomic.Int32 }

func (f failingTransport) RoundTrip(*http.Request) (*http.Response, error) {
	f.calls.Add(1)
	return nil, errors.New("no outbound requests in this test")
}

func TestSuggestionsAPI(t *testing.T) {
	t.Run("SV-SUG-10 TestSuggestions_CreateAndReplay: 201 then 200 with the same answer, 409 id_conflict for other content [REQ-11]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, "alice@example.org")
		body := suggestion(sugID(h, 1))
		r := h.Do("POST", "/v1/suggestions", d.Token, body)
		if r.Status != 201 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		s := r.JSON()["suggestion"].(map[string]any)
		if s["id"] != body["id"] || s["status"] != "new" || s["createdDay"] != "2026-12-08" {
			t.Fatalf("%s", r.Raw)
		}
		h.Clock.Advance(time.Hour)
		r2 := h.Do("POST", "/v1/suggestions", d.Token, body)
		if r2.Status != 200 || string(r2.Raw) != string(r.Raw) {
			t.Fatalf("replay: %d %s", r2.Status, r2.Raw)
		}
		body["why"] = "Changed my mind."
		if r := h.Do("POST", "/v1/suggestions", d.Token, body); r.Status != 409 || r.Str("error") != "id_conflict" {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if n := h.SQLInt("SELECT count(*) FROM suggestions"); n != 1 {
			t.Fatalf("%d rows", n)
		}
	})

	t.Run("SV-SUG-11 TestSuggestions_Validation: a missing field is 400 with the field, a broken rule 422 with field and reason, over 4 KB 413 [REQ-11]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, "alice@example.org")
		b := suggestion(sugID(h, 2))
		delete(b, "covers")
		r := h.Do("POST", "/v1/suggestions", d.Token, b)
		if r.Status != 400 || r.Str("error") != "bad_request" || r.Str("field") != "covers" {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		b = suggestion(sugID(h, 3))
		b["licence"] = "gpl"
		r = h.Do("POST", "/v1/suggestions", d.Token, b)
		if r.Status != 422 || r.Str("error") != "invalid" || r.Str("field") != "licence" || r.Str("reason") != "bad_value" {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		b = suggestion(sugID(h, 4))
		b["iRunIt"] = "yes"
		if r := h.Do("POST", "/v1/suggestions", d.Token, b); r.Status != 400 {
			t.Fatalf("wrong type: %d %s", r.Status, r.Raw)
		}
		b = suggestion(sugID(h, 5))
		b["padding"] = strings.Repeat("x", 4<<10)
		if r := h.Do("POST", "/v1/suggestions", d.Token, b); r.Status != 413 || r.Str("error") != "too_large" {
			t.Fatalf("over the cap: %d %s", r.Status, r.Raw)
		}
		b = suggestion(sugID(h, 6))
		b["unknownField"] = 1
		if r := h.Do("POST", "/v1/suggestions", d.Token, b); r.Status != 201 {
			t.Fatalf("unknown fields are ignored: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-SUG-12 TestSuggestions_NeedSignIn: no bearer 401, an anonymous device 403 not_signed_in, for both the post and the list [REQ-11]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		for _, c := range []struct{ method, token string }{{"POST", ""}, {"GET", ""}} {
			var body any
			if c.method == "POST" {
				body = suggestion(sugID(h, 7))
			}
			if r := h.Do(c.method, "/v1/suggestions", c.token, body); r.Status != 401 || r.Str("error") != "invalid_token" {
				t.Fatalf("%s no bearer: %d %s", c.method, r.Status, r.Raw)
			}
			if r := h.Do(c.method, "/v1/suggestions", d.Token, body); r.Status != 403 || r.Str("error") != "not_signed_in" {
				t.Fatalf("%s anonymous: %d %s", c.method, r.Status, r.Raw)
			}
		}
		if n := h.SQLInt("SELECT count(*) FROM suggestions"); n != 0 {
			t.Fatal("stored without an account")
		}
	})

	t.Run("SV-SUG-13 TestSuggestions_Limits: the sixth in a day is 429 with Retry-After, and the count survives a restart [REQ-11]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, "alice@example.org")
		for i := 0; i < 5; i++ {
			if r := h.Do("POST", "/v1/suggestions", d.Token, suggestion(sugID(h, 10+i))); r.Status != 201 {
				t.Fatalf("%d: %d %s", i, r.Status, r.Raw)
			}
		}
		h.Restart()
		r := h.Do("POST", "/v1/suggestions", d.Token, suggestion(sugID(h, 20)))
		if r.Status != 429 || r.Str("error") != "rate_limited" || r.Header.Get("Retry-After") != "86400" {
			t.Fatalf("%d %s %v", r.Status, r.Raw, r.Header)
		}
	})

	t.Run("SV-SUG-14 GET /v1/suggestions lists the caller's own, newest first, with name, status and day [REQ-11]", func(t *testing.T) {
		h := testutil.New(t)
		a, b := h.NewDevice(), h.NewDevice()
		h.SignIn(a, "alice@example.org")
		h.SignIn(b, "bob@example.org")
		first := suggestion(sugID(h, 30))
		h.Do("POST", "/v1/suggestions", a.Token, first)
		h.Clock.Advance(time.Minute)
		second := suggestion(sugID(h, 31))
		second["name"] = "Second"
		h.Do("POST", "/v1/suggestions", a.Token, second)
		h.Do("POST", "/v1/suggestions", b.Token, suggestion(sugID(h, 32)))
		r := h.Do("GET", "/v1/suggestions", a.Token, nil)
		list, _ := r.JSON()["suggestions"].([]any)
		if r.Status != 200 || len(list) != 2 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		top := list[0].(map[string]any)
		if top["id"] != second["id"] || top["name"] != "Second" || top["status"] != "new" || top["createdDay"] != "2026-12-08" {
			t.Fatalf("%s", r.Raw)
		}
		r = h.Do("GET", "/v1/suggestions", h.NewDevice().Token, nil)
		if r.Status != 403 {
			t.Fatalf("%d", r.Status)
		}
	})

	t.Run("SV-SUG-15 TestSuggestions_UrlNeverFetched: posting a suggestion makes no outbound HTTP request and stores the address as text [REQ-11][REQ-14]", func(t *testing.T) {
		var calls atomic.Int32
		old := http.DefaultTransport
		http.DefaultTransport = failingTransport{&calls}
		t.Cleanup(func() { http.DefaultTransport = old })
		h := testutil.New(t)
		d := h.NewDevice()
		h.SignIn(d, "alice@example.org")
		b := suggestion(sugID(h, 40))
		b["url"] = "http://127.0.0.1:7499/should-never-be-fetched"
		if r := h.Do("POST", "/v1/suggestions", d.Token, b); r.Status != 201 {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if calls.Load() != 0 {
			t.Fatalf("%d outbound requests", calls.Load())
		}
		var url string
		h.DB.R.QueryRow("SELECT url FROM suggestions").Scan(&url)
		if url != b["url"] {
			t.Fatalf("stored %q", url)
		}
	})
}
