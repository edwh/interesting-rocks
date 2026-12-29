package api_test

import (
	"fmt"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"interestingrocks/internal/auth"
	"interestingrocks/internal/testutil"
)

// rawApprove sends exactly what is given: the approve helper of signin_test.go adds the code by itself.
func rawApprove(h *testutil.Harness, link, code, bearer string) *testutil.Response {
	h.T.Helper()
	body := map[string]string{"link": link}
	if code != "" {
		body["code"] = code
	}
	return post(h, "/v1/auth/approve", bearer, body)
}

// wrong gives a code of the right shape that is not the right one.
func wrong(code string) string {
	if code == "0000" {
		return "1111"
	}
	return "0000"
}

func TestSignIn_StrangersRequest(t *testing.T) {
	t.Run("SV-AUTH-60 S-42 a stranger's request opened by the owner of the address signs nobody in: not from the owner's app, not from an app with no account, not from a browser [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		owner, stranger, third := h.NewDevice(), h.NewDevice(), h.NewDevice()
		h.SignIn(owner, alice)
		request, link := h.StartSignIn(stranger, alice)
		for name, bearer := range map[string]string{"the owner's app": owner.Token, "an app with no account": third.Token, "no bearer": "", "an unknown bearer": strings.Repeat("A", 43)} {
			r := rawApprove(h, link, "", bearer)
			if r.Status != 400 || errorCode(r) != "link_invalid" || r.Str("reason") != "other_device" {
				t.Fatalf("%s: %d %s", name, r.Status, r.Raw)
			}
		}
		page := h.Do("POST", "/signin", "", nil, testutil.Form("t="+url.QueryEscape(link)))
		if page.Status != 400 || strings.Contains(string(page.Raw), "is signed in now") {
			t.Fatalf("the page with no code: %d %s", page.Status, page.Raw)
		}
		if signedIn(h, stranger) || signedIn(h, third) {
			t.Fatal("somebody was signed in")
		}
		if emailOf(h, owner) != alice {
			t.Fatal("the owner's own phone was signed out")
		}
		if got := poll(h, stranger, request)["status"]; got != "pending" {
			t.Fatalf("the stranger's poll: %v", got)
		}
	})

	t.Run("SV-AUTH-61 S-42 the link is not used up by being opened elsewhere: the phone that asked can still open it [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d, other := h.NewDevice(), h.NewDevice()
		_, link := h.StartSignIn(d, alice)
		for i := 0; i < 10; i++ { // with no code nothing is a guess, so nothing is counted
			rawApprove(h, link, "", other.Token)
		}
		if r := rawApprove(h, link, "", d.Token); r.Status != 200 || r.JSON()["signedIn"] != true || !signedIn(h, d) {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
	})
}

func TestSignIn_Code(t *testing.T) {
	t.Run("SV-AUTH-62 S-43 the code is four digits, comes only in the answer to the phone that asked, and is in no mail and no poll; asking again for the same address keeps it [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		r := start(h, d, alice)
		code := r.Str("code")
		if len(code) != auth.CodeDigits || strings.Trim(code, "0123456789") != "" {
			t.Fatalf("code %q", code)
		}
		m := h.Mail.Last()
		body := strings.ReplaceAll(m.Text+m.HTML, testutil.LinkOf(m), "")
		if strings.Contains(body, ">"+code+"<") || strings.Contains(m.Text, " "+code) || strings.Contains(m.Text, "\n"+code) {
			t.Fatal("the code is in the mail")
		}
		if _, has := poll(h, d, r.Str("request"))["code"]; has {
			t.Fatal("the code is in the poll")
		}
		if again := start(h, d, alice).Str("code"); again != code {
			t.Fatalf("asked again: %q, then %q", code, again)
		}
	})

	t.Run("SV-AUTH-63 S-43 with the right code a link opened elsewhere signs in the phone that asked and not the one that opened it [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		a, b, opener := h.NewDevice(), h.NewDevice(), h.NewDevice()
		_, la := h.StartSignIn(a, alice)
		if r := rawApprove(h, la, h.CodeOf(la), opener.Token); r.Status != 200 || r.JSON()["signedIn"] != false {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
		if !signedIn(h, a) || signedIn(h, opener) {
			t.Fatal("the wrong phone was signed in")
		}
		_, lb := h.StartSignIn(b, bob)
		code := h.CodeOf(lb)
		r := h.Do("POST", "/signin", "", nil, testutil.Form("t="+url.QueryEscape(lb)+"&code="+url.QueryEscape(" "+code[:2]+" "+code[2:]+" ")))
		if r.Status != 200 || !signedIn(h, b) {
			t.Fatalf("the page, the code typed with spaces: %d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-AUTH-64 S-44 a wrong code is refused and can be tried again; the fifth wrong one ends the link, even for the right code [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		d := h.NewDevice()
		request, link := h.StartSignIn(d, alice)
		code := h.CodeOf(link)
		page := h.Do("POST", "/signin", "", nil, testutil.Form("t="+url.QueryEscape(link)+"&code="+wrong(code)))
		if page.Status != 400 || !strings.Contains(string(page.Raw), "<form") || !strings.Contains(string(page.Raw), "isn&#39;t right") {
			t.Fatalf("the page after a wrong code: %d %s", page.Status, page.Raw)
		}
		for i := 2; i <= auth.MaxCodeTries; i++ {
			r := rawApprove(h, link, wrong(code), "")
			want := "wrong_code"
			if i == auth.MaxCodeTries {
				want = ""
			}
			if r.Status != 400 || errorCode(r) != "link_invalid" || r.Str("reason") != want {
				t.Fatalf("wrong code %d: %d %s", i, r.Status, r.Raw)
			}
		}
		if r := rawApprove(h, link, code, ""); r.Status != 400 || r.Str("reason") != "" {
			t.Fatalf("the right code afterwards: %d %s", r.Status, r.Raw)
		}
		if signedIn(h, d) || poll(h, d, request)["status"] != "unknown" {
			t.Fatal("the link was not ended")
		}
	})

	t.Run("SV-AUTH-65 S-44 a wrong code then the right one signs in, and one request's code does not open another's link [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		a, b := h.NewDevice(), h.NewDevice()
		_, la := h.StartSignIn(a, alice)
		_, lb := h.StartSignIn(b, bob)
		for h.CodeOf(la) == h.CodeOf(lb) { // one time in ten thousand
			b = h.NewDevice()
			_, lb = h.StartSignIn(b, "carol@example.org")
		}
		if r := rawApprove(h, la, h.CodeOf(lb), b.Token); r.Status != 400 || r.Str("reason") != "wrong_code" {
			t.Fatalf("another request's code: %d %s", r.Status, r.Raw)
		}
		if r := rawApprove(h, la, h.CodeOf(la), ""); r.Status != 200 || !signedIn(h, a) {
			t.Fatalf("%d %s", r.Status, r.Raw)
		}
	})

	t.Run("SV-AUTH-66 S-44 forty wrong codes sent at once get no more tries than five sent one by one [REQ-07]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		d := h.NewDevice()
		_, link := h.StartSignIn(d, alice)
		bad := wrong(h.CodeOf(link))
		var wg sync.WaitGroup
		var again, ended, other atomic.Int64
		for i := 0; i < 40; i++ {
			wg.Add(1)
			from := testutil.Remote(fmt.Sprintf("198.51.100.%d:4000", 10+i)) // one address holds only a quarter of the slots
			go func() {
				defer wg.Done()
				for {
					r := h.Do("POST", "/v1/auth/approve", "", map[string]string{"link": link, "code": bad}, from)
					switch {
					case r.Status == 503: // no slot free: ask again
						continue
					case r.Status == 400 && r.Str("reason") == "wrong_code":
						again.Add(1)
					case r.Status == 400 && r.Str("reason") == "":
						ended.Add(1)
					default:
						other.Add(1)
					}
					return
				}
			}()
		}
		wg.Wait()
		if again.Load() != auth.MaxCodeTries-1 || ended.Load() != 40-(auth.MaxCodeTries-1) || other.Load() != 0 {
			t.Fatalf("may try again %d, ended %d, other %d", again.Load(), ended.Load(), other.Load())
		}
		if n := h.SQLInt("SELECT code_tries FROM logins"); n != auth.MaxCodeTries {
			t.Fatalf("%d tries counted", n)
		}
		if r := rawApprove(h, link, h.CodeOf(link), ""); r.Status != 400 || signedIn(h, d) {
			t.Fatalf("the right code afterwards: %d %s", r.Status, r.Raw)
		}
	})
}
