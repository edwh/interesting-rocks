package api_test

import (
	"net/url"
	"regexp"
	"strings"
	"testing"

	"interestingrocks/internal/review"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/webtext"
)

// sendSuggestion posts a suggestion with changes and returns its id.
func sendSuggestion(t *testing.T, h *testutil.Harness, d testutil.Device, n int, kv ...any) string {
	t.Helper()
	body := suggestion(sugID(h, n))
	for i := 0; i+1 < len(kv); i += 2 {
		body[kv[i].(string)] = kv[i+1]
	}
	if r := h.Do("POST", "/v1/suggestions", d.Token, body); r.Status != 201 {
		t.Fatalf("suggestion: %d %s", r.Status, r.Raw)
	}
	return body["id"].(string)
}

func reviewSuggestions(t *testing.T, h *testutil.Harness, rv testutil.Device, query string) map[string]any {
	t.Helper()
	r := h.Do("GET", "/v1/review/suggestions"+query, rv.Token, nil)
	if r.Status != 200 {
		t.Fatalf("review suggestions: %d %s", r.Status, r.Raw)
	}
	return r.JSON()
}

func idsOf(list map[string]any) []string {
	var out []string
	for _, it := range list["suggestions"].([]any) {
		out = append(out, it.(map[string]any)["id"].(string))
	}
	return out
}

func TestReviewSuggestionsAPI(t *testing.T) {
	t.Run("SV-RSUG-01 E25 GET lists suggestions by status, oldest first, in the E17 shape plus author, and the sender's address only when they ticked contactOk [REQ-11][REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		alice := rkAccount(h, "alice@example.org")
		bob := rkAccount(h, "bob@example.org")
		a1 := sendSuggestion(t, h, alice, 1, "contactOk", true, "iRunIt", true)
		b1 := sendSuggestion(t, h, bob, 2)

		if r := h.Do("GET", "/v1/review/suggestions", "", nil); r.Status != 401 {
			t.Fatalf("anonymous: %d", r.Status)
		}
		if r := h.Do("GET", "/v1/review/suggestions", alice.Token, nil); r.Status != 403 || r.Str("error") != "forbidden" {
			t.Fatalf("plain user: %d %s", r.Status, r.Raw)
		}
		list := reviewSuggestions(t, h, rv, "")
		if strings.Join(idsOf(list), ",") != a1+","+b1 || list["next"] != nil {
			t.Fatalf("default status new: %s", rkJSON(list))
		}
		items := list["suggestions"].([]any)
		a := items[0].(map[string]any)
		b := items[1].(map[string]any)
		aliceID := h.SQLInt(`SELECT id FROM users WHERE email = 'alice@example.org'`)
		if a["contact"] != "alice@example.org" || a["author"] != review.Handle(h.Secret, aliceID) || a["iRunIt"] != true || a["contactOk"] != true {
			t.Fatalf("alice's: %s", rkJSON(a))
		}
		for _, k := range []string{"name", "url", "covers", "layer", "size", "format", "licence", "why", "status", "createdDay"} {
			if _, ok := a[k]; !ok {
				t.Errorf("no %s in %s", k, rkJSON(a))
			}
		}
		if _, ok := b["contact"]; ok || strings.Contains(rkJSON(list), "bob@example.org") {
			t.Fatalf("bob's address shown without contactOk: %s", rkJSON(b))
		}

		page := reviewSuggestions(t, h, rv, "?limit=1")
		if strings.Join(idsOf(page), ",") != a1 || page["next"] == nil {
			t.Fatalf("first page: %s", rkJSON(page))
		}
		page = reviewSuggestions(t, h, rv, "?limit=1&cursor="+url.QueryEscape(page["next"].(string)))
		if strings.Join(idsOf(page), ",") != b1 || page["next"] != nil {
			t.Fatalf("second page: %s", rkJSON(page))
		}
		if got := reviewSuggestions(t, h, rv, "?status=seen"); len(idsOf(got)) != 0 {
			t.Fatalf("seen: %s", rkJSON(got))
		}
		for _, q := range []string{"?status=bogus", "?limit=0", "?limit=101", "?cursor=x"} {
			if r := h.Do("GET", "/v1/review/suggestions"+q, rv.Token, nil); r.Status != 400 {
				t.Errorf("%s: %d", q, r.Status)
			}
		}
		// A suggestion kept after its sender deleted the account has no author and no contact.
		h.MustExec(`UPDATE suggestions SET user_id = NULL WHERE id = ?`, a1)
		a = reviewSuggestions(t, h, rv, "")["suggestions"].([]any)[0].(map[string]any)
		if a["author"] != "" || a["contact"] != nil {
			t.Fatalf("anonymised: %s", rkJSON(a))
		}
	})

	t.Run("SV-RSUG-02 E25 POST sets seen, accepted, declined or done; the sender's own list shows it; new, unknown values and unknown ids are refused; only reviewers may [REQ-11][REQ-10]", func(t *testing.T) {
		h, rv := reviewHarness(t)
		alice := rkAccount(h, "alice@example.org")
		id := sendSuggestion(t, h, alice, 1)
		set := func(who testutil.Device, id, status string) *testutil.Response {
			return h.Do("POST", "/v1/review/suggestions/"+id, who.Token, map[string]any{"status": status})
		}
		if r := set(alice, id, "seen"); r.Status != 403 {
			t.Fatalf("plain user: %d", r.Status)
		}
		if r := h.Do("POST", "/v1/review/suggestions/"+id, "", map[string]any{"status": "seen"}); r.Status != 401 {
			t.Fatalf("anonymous: %d", r.Status)
		}
		for _, st := range []string{"seen", "accepted", "declined", "done"} {
			r := set(rv, id, st)
			if r.Status != 200 || string(r.Raw) != `{"ok":true}`+"\n" && string(r.Raw) != `{"ok":true}` {
				t.Fatalf("%s: %d %s", st, r.Status, r.Raw)
			}
			if got := idsOf(reviewSuggestions(t, h, rv, "?status="+st)); len(got) != 1 || got[0] != id {
				t.Fatalf("listed under %s: %v", st, got)
			}
			own := h.Do("GET", "/v1/suggestions", alice.Token, nil).JSON()["suggestions"].([]any)[0].(map[string]any)
			if own["status"] != st {
				t.Fatalf("sender sees %v, want %s", own["status"], st)
			}
		}
		for _, st := range []string{"new", "bogus", ""} {
			if r := set(rv, id, st); r.Status != 422 && r.Status != 400 {
				t.Errorf("status %q: %d %s", st, r.Status, r.Raw)
			}
		}
		if r := set(rv, sugID(h, 99), "seen"); r.Status != 404 {
			t.Fatalf("unknown id: %d", r.Status)
		}
	})
}

var sugFormRE = regexp.MustCompile(`<form method="post" action="/review/suggestions"`)

func TestReviewSuggestionsPage(t *testing.T) {
	t.Run("SV-RSUG-03 /review/suggestions needs a session, lists the suggestion in the catalogue's words with its address as plain text, and a form changes its status [REQ-11][REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		alice := rkAccount(h, "alice@example.org")
		id := sendSuggestion(t, h, alice, 1, "contactOk", true, "name", "<script>alert(1)</script> register")

		if r := h.Do("GET", "/review/suggestions", "", nil); r.Status != 303 || r.Header.Get("Location") != "/review/signin" {
			t.Fatalf("no session: %d %v", r.Status, r.Header)
		}
		c := reviewSession(t, h, "owner@example.org")
		r := h.Do("GET", "/review/suggestions", "", nil, cookie(c))
		body := string(r.Raw)
		if r.Status != 200 {
			t.Fatalf("%d %s", r.Status, body)
		}
		for _, want := range []string{
			webtext.Get("page.review.suggestions.title"), "<dt>Covers</dt><dd>Public sculpture in Devon</dd>",
			"https://example.org/sculpture-trail", "alice@example.org", "&lt;script&gt;alert(1)&lt;/script&gt; register",
			webtext.Get("page.review.suggestions.set.accepted"), `href="/review"`,
		} {
			if !strings.Contains(body, want) {
				t.Errorf("lacks %q", want)
			}
		}
		if strings.Contains(body, `href="https://example.org`) || strings.Contains(body, "<script>") {
			t.Fatal("the address is a link or the name is not escaped")
		}
		if !sugFormRE.MatchString(body) {
			t.Fatal("no status form")
		}
		m := csrfRE.FindStringSubmatch(body)
		if m == nil {
			t.Fatal("no csrf field")
		}
		post := h.Do("POST", "/review/suggestions", "", nil, cookie(c), testutil.Form("csrf="+m[1]+"&id="+id+"&status=accepted"))
		if post.Status != 303 || post.Header.Get("Location") != "/review/suggestions?done=saved" {
			t.Fatalf("post: %d %v %s", post.Status, post.Header, post.Raw)
		}
		if st := h.SQLInt(`SELECT count(*) FROM suggestions WHERE id = ? AND status = 'accepted'`, id); st != 1 {
			t.Fatal("status not changed")
		}
		after := string(h.Do("GET", "/review/suggestions?done=saved", "", nil, cookie(c)).Raw)
		if !strings.Contains(after, webtext.Get("page.review.saved")) || !strings.Contains(after, webtext.Get("page.review.suggestions.empty")) {
			t.Fatalf("after: %s", after)
		}
		accepted := string(h.Do("GET", "/review/suggestions?status=accepted", "", nil, cookie(c)).Raw)
		if !strings.Contains(accepted, "register") {
			t.Fatal("not under accepted")
		}
		bad := h.Do("POST", "/review/suggestions", "", nil, cookie(c), testutil.Form("csrf="+m[1]+"&id="+sugID(h, 77)+"&status=seen"))
		if bad.Status != 303 || bad.Header.Get("Location") != "/review/suggestions?done=error" {
			t.Fatalf("unknown id: %d %v", bad.Status, bad.Header)
		}
		if page := string(h.Do("GET", "/review/suggestions?done=error", "", nil, cookie(c)).Raw); !strings.Contains(page, webtext.Get("page.review.suggestions.error")) {
			t.Fatal("no error line")
		}
	})

	t.Run("SV-RSUG-04 a suggestions form without the CSRF field, with another session's field or from another origin changes nothing [REQ-10]", func(t *testing.T) {
		h, _ := reviewHarness(t)
		alice := rkAccount(h, "alice@example.org")
		id := sendSuggestion(t, h, alice, 1)
		c := reviewSession(t, h, "owner@example.org")
		_, token := pageCSRF(t, h, c)
		for name, req := range map[string][]testutil.Mod{
			"no csrf":      {cookie(c), testutil.Form("id=" + id + "&status=done")},
			"wrong csrf":   {cookie(c), testutil.Form("csrf=" + strings.Repeat("0", len(token)) + "&id=" + id + "&status=done")},
			"other origin": {cookie(c), testutil.Header("Origin", "https://evil.example"), testutil.Form("csrf=" + token + "&id=" + id + "&status=done")},
			"no session":   {testutil.Form("csrf=" + token + "&id=" + id + "&status=done")},
		} {
			r := h.Do("POST", "/review/suggestions", "", nil, req...)
			if r.Status == 303 && r.Header.Get("Location") != "/review/signin" {
				t.Errorf("%s: accepted (%v)", name, r.Header)
			}
		}
		if n := h.SQLInt(`SELECT count(*) FROM suggestions WHERE status = 'new'`); n != 1 {
			t.Fatal("a refused form changed the status")
		}
	})

	t.Run("SV-RSUG-05 S-35 the store-reviewer account's suggestions are in neither list, and its address is printed nowhere; a plain sender's still show [REQ-11][REQ-10]", func(t *testing.T) {
		const store = "abcdefghijklmnopqrstu@review.invalid"
		h, rv := reviewHarness(t, testutil.WithEnv(map[string]string{"REVIEW_EMAIL": store}))
		sandbox := h.NewDevice()
		if r := start(h, sandbox, store); r.Status != 200 || !signedIn(h, sandbox) {
			t.Fatalf("store-reviewer sign-in: %d %s", r.Status, r.Raw)
		}
		hidden := sendSuggestion(t, h, sandbox, 1, "name", "Prize draw for map users", "contactOk", true)
		alice := rkAccount(h, "alice@example.org")
		shown := sendSuggestion(t, h, alice, 2, "contactOk", true)

		list := reviewSuggestions(t, h, rv, "")
		if got := strings.Join(idsOf(list), ","); got != shown || strings.Contains(rkJSON(list), "review.invalid") {
			t.Fatalf("E25 list shows the store-reviewer account's suggestion %s: %s", hidden, rkJSON(list))
		}
		page := string(h.Do("GET", "/review/suggestions", "", nil, cookie(reviewSession(t, h, owner))).Raw)
		if strings.Contains(page, "Prize draw") || strings.Contains(page, "review.invalid") || !strings.Contains(page, "alice@example.org") {
			t.Fatalf("the page shows the store-reviewer account's suggestion or its address, or misses alice's:\n%s", page)
		}
	})
}
