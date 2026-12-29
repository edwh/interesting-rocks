package mail_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html"
	"image/png"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"interestingrocks/internal/mail"
	"interestingrocks/internal/webtext"
)

// The tests of the mail layout (decision I-24): the four mails are made from one compiled MJML layout.

const (
	signinLink = "https://rocks.example.org/signin?t=Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTI"
	reviewLink = "https://rocks.example.org/review/session?t=Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTI"
	deleteLink = "https://rocks.example.org/account/delete/confirm?t=Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTI"
)

type namedMail struct {
	name string
	m    mail.Message
	link string
	code string
}

// allMails are the four mails: the app's sign-in link, the review sign-in link, the deletion code and link asked for
// in the app and the deletion link asked for on the web page (the same builder; the code is in both).
func allMails(t *testing.T) []namedMail {
	t.Helper()
	mail.SetOperator("Hibbert IT Services")
	t.Cleanup(func() { mail.SetOperator("") })
	return []namedMail{
		{"signin", mail.SignIn("a@example.org", signinLink), signinLink, ""},
		{"review", mail.Review("a@example.org", reviewLink), reviewLink, ""},
		{"delete-app", mail.Deletion("a@example.org", deleteLink, "483920"), deleteLink, "483920"},
		{"delete-web", mail.Deletion("a@example.org", deleteLink+"&from=web", "015927"), deleteLink + "&from=web", "015927"},
	}
}

// ---- a small HTML reader (the server has no HTML parser dependency, and the layout's markup is regular) ----

var (
	styleRE   = regexp.MustCompile(`(?is)<style\b[^>]*>(.*?)</style>`)
	commentRE = regexp.MustCompile(`(?s)<!--.*?-->`)
	tagRE     = regexp.MustCompile(`<(/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(/?)>`)
	attrRE    = regexp.MustCompile(`([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?`)
	voidTags  = map[string]bool{"meta": true, "br": true, "hr": true, "img": true, "input": true, "link": true, "col": true, "area": true, "base": true, "source": true, "wbr": true}
)

type tag struct {
	name    string
	closing bool
	attrs   map[string]string
}

// scan returns the tags in order (comments and the inside of style elements removed) and the CSS.
func scan(t *testing.T, h string) (tags []tag, css string) {
	t.Helper()
	for _, m := range styleRE.FindAllStringSubmatch(h, -1) {
		css += m[1] + "\n"
	}
	h = styleRE.ReplaceAllString(h, "<style></style>")
	h = commentRE.ReplaceAllString(h, "")
	for _, m := range tagRE.FindAllStringSubmatch(h, -1) {
		tg := tag{name: strings.ToLower(m[2]), closing: m[1] == "/", attrs: map[string]string{}}
		for _, a := range attrRE.FindAllStringSubmatch(m[3], -1) {
			v := a[2] + a[3] + a[4]
			tg.attrs[strings.ToLower(a[1])] = html.UnescapeString(v)
		}
		tags = append(tags, tg)
	}
	return tags, css
}

// wellFormed checks that every element that needs a closing tag has one, in order.
func wellFormed(tags []tag) error {
	var stack []string
	for _, tg := range tags {
		switch {
		case voidTags[tg.name]:
		case !tg.closing:
			stack = append(stack, tg.name)
		default:
			if len(stack) == 0 || stack[len(stack)-1] != tg.name {
				return fmt.Errorf("</%s> closes %v", tg.name, stack)
			}
			stack = stack[:len(stack)-1]
		}
	}
	if len(stack) != 0 {
		return fmt.Errorf("unclosed: %v", stack)
	}
	return nil
}

var (
	headRE = regexp.MustCompile(`(?is)<head\b.*?</head>`)
	anyTag = regexp.MustCompile(`(?s)<[^>]*>`)
	spaces = regexp.MustCompile(`\s+`)
)

// visible is the text a person reads in the HTML part, one space between words.
func visible(h string) string {
	h = headRE.ReplaceAllString(commentRE.ReplaceAllString(h, ""), "")
	h = strings.ReplaceAll(h, "<br>", " ")
	return strings.TrimSpace(spaces.ReplaceAllString(html.UnescapeString(anyTag.ReplaceAllString(h, " ")), " "))
}

// sentences are what the catalogue says in a mail: the heading, the intro, the lasts and unasked lines, the code.
func sentences(n namedMail) []string {
	key := map[string]string{"signin": "signin", "review": "review", "delete-app": "delete", "delete-web": "delete"}[n.name]
	button := webtext.Get("page.signin.button")
	s := []string{webtext.Get("mail.name"), webtext.Get("mail." + key + ".heading"), webtext.Format("mail."+key+".intro", "button", button)}
	if n.code != "" {
		s = append(s, n.code, webtext.Get("mail.delete.link_intro"), webtext.Get("mail.delete.lasts"), webtext.Get("mail.delete.unasked"))
	} else {
		unasked := webtext.Get("mail.unasked")
		if key == "signin" {
			unasked = webtext.Get("mail.signin.unasked")
		}
		s = append(s, webtext.Get("mail."+key+".lasts"), unasked)
	}
	return append(s, webtext.Format("mail.footer.run", "operator", "Hibbert IT Services"))
}

func TestMailLayout(t *testing.T) {
	t.Run("SV-MAIL-30 each of the four mails has a plain part and an HTML part, both well formed, with a language, a title, one heading and a hidden preview line [REQ-07]", func(t *testing.T) {
		for _, n := range allMails(t) {
			if strings.TrimSpace(n.m.Text) == "" || strings.TrimSpace(n.m.HTML) == "" {
				t.Fatalf("%s: a part is empty", n.name)
			}
			if strings.Contains(n.m.Text, "<") || strings.Contains(n.m.Text, "&amp;") {
				t.Errorf("%s: the plain part has markup:\n%s", n.name, n.m.Text)
			}
			if !strings.HasSuffix(n.m.Text, "\n") || strings.Contains(n.m.Text, "\r") {
				t.Errorf("%s: the plain part must end with a line feed and use bare line feeds (Build makes them CRLF)", n.name)
			}
			tags, _ := scan(t, n.m.HTML)
			if err := wellFormed(tags); err != nil {
				t.Errorf("%s: HTML is not well formed: %v", n.name, err)
			}
			if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(n.m.HTML)), "<!doctype html>") {
				t.Errorf("%s: no doctype", n.name)
			}
			var h1, title int
			var htmlLang string
			for _, tg := range tags {
				switch {
				case tg.name == "html" && !tg.closing:
					htmlLang = tg.attrs["lang"]
				case tg.name == "h1" && !tg.closing:
					h1++
				case tg.name == "title" && !tg.closing:
					title++
				}
			}
			if htmlLang != "en-GB" || h1 != 1 || title != 1 {
				t.Errorf("%s: lang %q, %d h1, %d title", n.name, htmlLang, h1, title)
			}
			if !strings.Contains(n.m.HTML, "<title>"+html.EscapeString(n.m.Subject)+"</title>") {
				t.Errorf("%s: the title is not the subject", n.name)
			}
			key := strings.SplitN(n.name, "-", 2)[0]
			preview := webtext.Get("mail." + key + ".preview")
			i := strings.Index(n.m.HTML, html.EscapeString(preview))
			if i < 0 {
				t.Fatalf("%s: no preview line %q", n.name, preview)
			}
			if before := n.m.HTML[:i]; !strings.Contains(before[strings.LastIndex(before, "<div"):], "display:none") {
				t.Errorf("%s: the preview line is not hidden", n.name)
			}
		}
	})

	t.Run("SV-MAIL-31 the link is in both parts (as a button, as text under it and in the plain part) and the code in both [REQ-07]", func(t *testing.T) {
		for _, n := range allMails(t) {
			if !strings.Contains(n.m.Text, "\n"+n.link+"\n") {
				t.Errorf("%s: the plain part has no line with just the link:\n%s", n.name, n.m.Text)
			}
			tags, _ := scan(t, n.m.HTML)
			hrefs := 0
			for _, tg := range tags {
				if tg.name == "a" && tg.attrs["href"] == n.link {
					hrefs++
				}
			}
			if hrefs != 2 {
				t.Errorf("%s: %d anchors with the link, want the button and the link as text", n.name, hrefs)
			}
			if !strings.Contains(visible(n.m.HTML), n.link) {
				t.Errorf("%s: the link is not shown as text in the HTML", n.name)
			}
			if n.code != "" {
				if !strings.Contains(n.m.Text, "\n"+n.code+"\n") || !strings.Contains(visible(n.m.HTML), n.code) {
					t.Errorf("%s: the code %s is not in both parts", n.name, n.code)
				}
			} else if strings.Contains(n.m.HTML, "letter-spacing:0.3em") {
				t.Errorf("%s: a code box in a mail with no code", n.name)
			}
		}
	})

	t.Run("SV-MAIL-32 the plain part says what the HTML part says, in the same order, in the catalogue's words [REQ-07]", func(t *testing.T) {
		for _, n := range allMails(t) {
			vis := visible(n.m.HTML)
			plain := spaces.ReplaceAllString(n.m.Text, " ")
			at, ht := 0, 0
			for _, s := range sentences(n) {
				pi := strings.Index(plain[at:], s)
				hi := strings.Index(vis[ht:], s)
				if pi < 0 || hi < 0 {
					t.Errorf("%s: %q is missing from the plain part (%v) or the HTML part (%v)\nplain: %s\nhtml: %s", n.name, s, pi < 0, hi < 0, plain, vis)
					break
				}
				at += pi + len(s)
				ht += hi + len(s)
			}
			for _, part := range []string{plain, vis} {
				if !strings.Contains(part, webtext.Get("page.home.privacy")) {
					t.Errorf("%s: no privacy notice link text", n.name)
				}
			}
			if !strings.Contains(n.m.Text, "https://rocks.example.org/privacy") {
				t.Errorf("%s: the privacy address is not in the plain part", n.name)
			}
		}
	})

	t.Run("SV-MAIL-33 every value is escaped: a name, link or code with markup in it cannot break out of its place [REQ-07]", func(t *testing.T) {
		mail.SetOperator("Hibbert IT Services")
		t.Cleanup(func() { mail.SetOperator("") })
		shape := func(h string) string {
			tags, _ := scan(t, h)
			var b strings.Builder
			for _, tg := range tags {
				b.WriteString(tg.name)
				if tg.closing {
					b.WriteString("/")
				}
				names := make([]string, 0, len(tg.attrs))
				for k := range tg.attrs {
					names = append(names, k)
				}
				b.WriteString(fmt.Sprint(len(names)) + ";")
			}
			return b.String()
		}
		evilLink := `https://rocks.example.org/x?a="><script>alert(1)</script><img src=x onerror=alert(1)>&b='1`
		evilCode := `<b>1</b>"><i>`
		mail.SetOperator(`<i>Mallory & "Sons"</i><script>x</script>`)
		evil := mail.Deletion("a@example.org", evilLink, evilCode)
		mail.SetOperator("Hibbert IT Services")
		fine := mail.Deletion("a@example.org", "https://rocks.example.org/x?a=1&b=2", "123456")
		if shape(evil.HTML) != shape(fine.HTML) {
			t.Errorf("markup in a value changed the structure of the HTML:\n%s\n%s", shape(evil.HTML), shape(fine.HTML))
		}
		for _, bad := range []string{"<script", "<img src=x", "<b>", "<i>"} {
			if strings.Contains(evil.HTML, bad) {
				t.Errorf("the HTML has %q:\n%s", bad, evil.HTML)
			}
		}
		if !strings.Contains(visible(evil.HTML), evilCode) || !strings.Contains(visible(evil.HTML), evilLink) {
			t.Errorf("the values must still be shown, as text: %s", visible(evil.HTML))
		}
		// the address is made safe for an attribute; an unsafe scheme is refused outright
		js := mail.SignIn("a@example.org", "javascript:alert(1)")
		jt, _ := scan(t, js.HTML)
		for _, tg := range jt {
			if strings.Contains(strings.ToLower(tg.attrs["href"]), "javascript:") {
				t.Errorf("a javascript: link got into an href: %q", tg.attrs["href"])
			}
		}
		if got := mail.SignIn("a@example.org", "javascript:alert(1)"); strings.Contains(got.Text, "/privacy") {
			t.Errorf("a privacy address was made from a link that is not http(s): %s", got.Text)
		}
	})

	t.Run("SV-MAIL-34 nothing is fetched when a mail is opened: no style sheet, font, script or frame with an address, no picture but the logo inside the mail, and the only addresses are links [REQ-07]", func(t *testing.T) {
		fetching := map[string]bool{"img": true, "script": true, "link": true, "iframe": true, "frame": true, "object": true, "embed": true, "video": true, "audio": true, "source": true, "track": true, "input": true, "form": true, "base": true, "image": true, "use": true, "svg": true, "meta-refresh": true}
		urlAttrs := []string{"src", "srcset", "data", "poster", "background", "action", "formaction", "ping", "longdesc", "usemap", "style-src", "xlink:href", "cite", "manifest", "icon", "codebase"}
		for _, n := range allMails(t) {
			tags, css := scan(t, n.m.HTML)
			for _, tg := range tags {
				if tg.closing || tg.name == "img" && tg.attrs["src"] == "cid:"+mail.LogoID {
					continue
				}
				if fetching[tg.name] {
					t.Errorf("%s: a <%s> element", n.name, tg.name)
				}
				for _, a := range urlAttrs {
					if _, ok := tg.attrs[a]; ok {
						t.Errorf("%s: <%s %s=...>", n.name, tg.name, a)
					}
				}
				if h, ok := tg.attrs["href"]; ok && tg.name != "a" {
					t.Errorf("%s: <%s href=%q>: only an <a> may have an address", n.name, tg.name, h)
				}
				if tg.name == "meta" && strings.EqualFold(tg.attrs["http-equiv"], "refresh") {
					t.Errorf("%s: a refresh", n.name)
				}
				for k, v := range tg.attrs {
					if strings.HasPrefix(k, "on") {
						t.Errorf("%s: an event handler %s", n.name, k)
					}
					if k == "style" && regexp.MustCompile(`(?i)url\(|@import|expression\(`).MatchString(v) {
						t.Errorf("%s: a style with an address: %s", n.name, v)
					}
					if k != "href" && k != "xmlns" && !strings.HasPrefix(k, "xmlns:") && regexp.MustCompile(`(?i)(https?:)?//[a-z0-9]`).MatchString(v) && k != "style" {
						t.Errorf("%s: <%s %s=%q> has an address that is not a link", n.name, tg.name, k, v)
					}
				}
			}
			if regexp.MustCompile(`(?i)url\(|@import|@font-face|image-set\(|expression\(|behavior:`).MatchString(css) {
				t.Errorf("%s: the style sheet reaches for something:\n%s", n.name, css)
			}
			stripped := commentRE.ReplaceAllString(n.m.HTML, "")
			for _, m := range regexp.MustCompile(`(?i)(https?:)?//[a-z0-9][^\s"'<>)]*`).FindAllString(stripped, -1) {
				ok := strings.Contains(html.UnescapeString(m), n.link) || strings.Contains(html.UnescapeString(m), "rocks.example.org/privacy") ||
					strings.HasPrefix(m, "http://www.w3.org/") || strings.HasPrefix(m, "urn:")
				if !ok {
					t.Errorf("%s: an address that is not a link of the mail: %s", n.name, m)
				}
			}
			if strings.Count(strings.ToLower(n.m.HTML), "cid:") != 1 {
				t.Errorf("%s: refers to a part of the mail that is not the logo", n.name)
			}
		}
	})

	t.Run("SV-MAIL-35 the header-injection defence holds for the new mails: a line break in the address, the subject or the From is refused, and one in a body value cannot reach the headers [REQ-07]", func(t *testing.T) {
		const from = "Interesting Rocks <rocks@example.org>"
		for _, to := range []string{"a@example.org\r\nBcc: x@example.org", "a@example.org\nBcc: x@example.org", "a@example.org\x00", "a@example.org, b@example.org"} {
			for _, m := range []mail.Message{mail.SignIn(to, signinLink), mail.Review(to, reviewLink), mail.Deletion(to, deleteLink, "123456")} {
				if _, _, err := mail.Build(from, m, t0, "rocks.example.org"); err == nil {
					t.Errorf("To %q was built", to)
				}
			}
		}
		m := mail.SignIn("a@example.org", "https://rocks.example.org/x\r\nBcc: x@example.org\r\n\r\nhello")
		m.Subject += "\r\nBcc: y@example.org"
		if _, _, err := mail.Build(from, m, t0, "rocks.example.org"); err == nil {
			t.Error("a subject with a line break was built")
		}
		m = mail.SignIn("a@example.org", "https://rocks.example.org/x\r\nBcc: x@example.org\r\n\r\nhello")
		raw, _, err := mail.Build(from, m, t0, "rocks.example.org")
		if err != nil {
			t.Fatal(err)
		}
		head, _, _ := strings.Cut(string(raw), "\r\n\r\n")
		if strings.Contains(strings.ToLower(head), "bcc") {
			t.Errorf("a line break in the link reached the headers:\n%s", head)
		}
		if p := parse(t, string(raw)); p.hdr.Get("Bcc") != "" {
			t.Error("Bcc header")
		}
	})

	logo, err := os.ReadFile("templates/logo.png")
	if err != nil {
		t.Fatal(err)
	}
	t.Run("SV-MAIL-36 built whole, each mail is multipart/alternative with exactly a plain part then an HTML part with the logo it names, and decodes to what was made; one with no logo in it carries none [REQ-07]", func(t *testing.T) {
		for _, n := range allMails(t) {
			raw, _, err := mail.Build("Interesting Rocks <rocks@example.org>", n.m, t0, "rocks.example.org")
			if err != nil {
				t.Fatal(err)
			}
			p := parse(t, string(raw))
			if strings.Join(p.parts, ",") != mailParts || strings.Join(p.te, ",") != mailTE {
				t.Errorf("%s: parts %v encodings %v", n.name, p.parts, p.te)
			}
			if p.logoID != "<"+mail.LogoID+">" || !bytes.Equal(p.logo, logo) {
				t.Errorf("%s: the picture %s is not the logo", n.name, p.logoID)
			}
			if strings.ReplaceAll(p.html, "\r\n", "\n") != n.m.HTML || strings.ReplaceAll(p.text, "\r\n", "\n") != n.m.Text {
				t.Errorf("%s: the parts do not decode to what was made", n.name)
			}
			for _, line := range strings.Split(string(raw), "\r\n") {
				if len(line) > 998 {
					t.Errorf("%s: a line of %d bytes", n.name, len(line))
					break
				}
			}
		}
	})

	t.Run("SV-MAIL-37 the compiled layout is not stale: the hash of the sources recorded in it is the hash of the sources, and with Node installed it recompiles to the same file [REQ-07]", func(t *testing.T) {
		dir := "templates"
		compiled, err := os.ReadFile(filepath.Join(dir, "layout.html"))
		if err != nil {
			t.Fatal(err)
		}
		first, _, _ := strings.Cut(string(compiled), "\n")
		m := regexp.MustCompile(`^<!-- mjml-source-sha256: ([0-9a-f]{64}) -->$`).FindStringSubmatch(first)
		if m == nil {
			t.Fatalf("layout.html does not start with its source hash: %q", first)
		}
		h := sha256.New()
		for _, name := range sourceFiles { // keep in step with SOURCES in templates/build.mjs
			b, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil {
				t.Fatal(err)
			}
			fmt.Fprintf(h, "%s\n%s\n", name, strings.ReplaceAll(string(b), "\r\n", "\n"))
		}
		if got := hex.EncodeToString(h.Sum(nil)); got != m[1] {
			t.Fatalf("layout.html is stale: it was compiled from sources with hash %s, the sources now have %s. Run `npm run build` in server/internal/mail/templates and commit layout.html", m[1], got)
		}
		node, nerr := exec.LookPath("node")
		if _, serr := os.Stat(filepath.Join(dir, "node_modules", "mjml")); nerr != nil || serr != nil {
			t.Log("the tool is not installed here (npm install in server/internal/mail/templates): checked by hash only")
			return
		}
		cmd := exec.Command(node, "build.mjs", "--check")
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("recompiling gives another file: %v\n%s", err, out)
		}
		// the committed file is what is embedded: a mail made now carries its first words
		if !strings.Contains(mail.SignIn("a@example.org", signinLink).HTML, "Sign in to Interesting Rocks") {
			t.Error("the embedded layout is not the committed one")
		}
	})

	t.Run("SV-MAIL-38 the colours are the app's tokens, light and dark, and every text and background pair has contrast of at least 4.5:1 [REQ-07]", func(t *testing.T) {
		raw, err := os.ReadFile("../../../mobile/app/assets/tokens.json")
		if err != nil {
			t.Fatal(err)
		}
		var tok struct {
			Themes map[string]map[string]string `json:"themes"`
		}
		if err := json.Unmarshal(raw, &tok); err != nil {
			t.Fatal(err)
		}
		layout, err := os.ReadFile("templates/layout.html")
		if err != nil {
			t.Fatal(err)
		}
		for _, th := range []struct {
			name, theme string
			pairs       [][2]string // foreground and background token
		}{
			{"light", "light", [][2]string{{"ink", "panel"}, {"muted", "panel"}, {"muted", "bg"}, {"ink", "bg"}, {"sand", "panel"}, {"on-sand", "sand"}, {"ink", "bg"}}},
			{"dark", "dark", [][2]string{{"ink", "panel"}, {"muted", "panel"}, {"muted", "bg"}, {"ink", "bg"}, {"sand", "panel"}, {"on-sand", "sand"}}},
		} {
			colours := tok.Themes[th.theme]
			for _, name := range []string{"bg", "panel", "ink", "muted", "rule", "sand"} {
				if !strings.Contains(strings.ToLower(string(layout)), strings.ToLower(colours[name])) {
					t.Errorf("%s: the layout never uses the %s token %s", th.name, name, colours[name])
				}
			}
			for _, p := range th.pairs {
				fg, bg := colours[p[0]], colours[p[1]]
				if p[0] == "on-sand" && th.theme == "dark" {
					fg = colours["on-sand"] // dark text on the light sand
				}
				if r := contrast(fg, bg); r < 4.5 {
					t.Errorf("%s: %s %s on %s %s is %.2f:1", th.name, p[0], fg, p[1], bg, r)
				}
			}
		}
		if !strings.Contains(string(layout), "prefers-color-scheme: dark") || !strings.Contains(string(layout), `name="color-scheme" content="light dark"`) {
			t.Error("the layout does not follow the reader's dark setting")
		}
		if !strings.Contains(string(layout), "ffffff") {
			t.Error("the button text is not the token on-sand white")
		}
	})

	t.Run("SV-MAIL-39 the footer names the operator when it is set and always links the privacy notice on the server the link points to [REQ-07]", func(t *testing.T) {
		mail.SetOperator("")
		m := mail.SignIn("a@example.org", signinLink)
		if strings.Contains(m.Text, "is run by") || strings.Contains(visible(m.HTML), "is run by") {
			t.Error("a 'run by' sentence with no operator")
		}
		if !strings.Contains(m.Text, "Privacy notice: https://rocks.example.org/privacy\n") {
			t.Errorf("no privacy link in the plain part:\n%s", m.Text)
		}
		tags, _ := scan(t, m.HTML)
		found := false
		for _, tg := range tags {
			found = found || (tg.name == "a" && tg.attrs["href"] == "https://rocks.example.org/privacy")
		}
		if !found {
			t.Error("no privacy anchor in the HTML")
		}
		mail.SetOperator("  Hibbert IT Services  ")
		t.Cleanup(func() { mail.SetOperator("") })
		m = mail.SignIn("a@example.org", "http://localhost:8080/signin?t=abc")
		if !strings.Contains(m.Text, "Interesting Rocks is run by Hibbert IT Services.") || !strings.Contains(m.Text, "http://localhost:8080/privacy") {
			t.Errorf("footer:\n%s", m.Text)
		}
		if !strings.Contains(visible(m.HTML), "Interesting Rocks is run by Hibbert IT Services.") {
			t.Errorf("footer missing in HTML: %s", visible(m.HTML))
		}
	})

	t.Run("SV-MAIL-40 subjects and kinds come from the catalogue, and the review bridge gives text built the old way the new layout [REQ-07]", func(t *testing.T) {
		if m := mail.Review("A@Example.org", reviewLink); m.Subject != webtext.Get("mail.review.subject") || m.Kind != mail.KindReview || m.To != "a@example.org" {
			t.Errorf("review: %+v", m)
		}
		if m := mail.Deletion("a@example.org", deleteLink, "1"); m.Subject != webtext.Get("mail.delete.subject") || m.Kind != mail.KindDeletion {
			t.Errorf("deletion: %+v", m)
		}
		old := webtext.Format("mail.review.body", "link", reviewLink)
		if got, want := mail.RenderHTML(old), mail.Review("", reviewLink).HTML; got != want {
			t.Errorf("review text from review_pages.go is not given the review layout")
		}
		if h := mail.RenderHTML("Hello <b>you</b>"); strings.Contains(h, "<b>") {
			t.Error("plain text fallback did not escape")
		}
	})

	t.Run("SV-MAIL-41 the logo stands once over the name, at a size of its own, passed over by a screen reader because the name follows, sharp on a phone and small to send [REQ-07]", func(t *testing.T) {
		for _, n := range allMails(t) {
			tags, _ := scan(t, n.m.HTML)
			at := slices.IndexFunc(tags, func(g tag) bool { return g.name == "img" })
			if at < 0 {
				t.Errorf("%s: no logo", n.name)
				continue
			}
			alt, has := tags[at].attrs["alt"]
			if !has || alt != "" || tags[at].attrs["width"] != "52" || tags[at].attrs["height"] != "52" {
				t.Errorf("%s: %v", n.name, tags[at].attrs)
			}
			if i, j := strings.Index(n.m.HTML, "<img"), strings.Index(n.m.HTML, `class="ir-name"`); j < i {
				t.Errorf("%s: the name does not follow the logo", n.name)
			}
			if strings.Contains(visible(n.m.HTML), "&nbsp;") {
				t.Errorf("%s: markup showing as text", n.name)
			}
		}
		cfg, err := png.DecodeConfig(bytes.NewReader(logo))
		if err != nil || cfg.Width != 144 || cfg.Height != 144 || len(logo) > 8000 {
			t.Errorf("the logo: %dx%d, %d bytes, %v", cfg.Width, cfg.Height, len(logo), err)
		}
	})
}

// sourceFiles are the files the compiled layout is a function of; keep in step with SOURCES in templates/build.mjs.
var sourceFiles = []string{"layout.mjml", "package.json"}

// contrast is the WCAG 2 contrast ratio of two #rrggbb colours.
func contrast(a, b string) float64 {
	la, lb := luminance(a), luminance(b)
	if la < lb {
		la, lb = lb, la
	}
	return (la + 0.05) / (lb + 0.05)
}

func luminance(hex string) float64 {
	v, err := strconv.ParseUint(strings.TrimPrefix(hex, "#"), 16, 32)
	if err != nil {
		return math.NaN()
	}
	ch := func(x uint64) float64 {
		c := float64(x) / 255
		if c <= 0.03928 {
			return c / 12.92
		}
		return math.Pow((c+0.055)/1.055, 2.4)
	}
	return 0.2126*ch(v>>16&255) + 0.7152*ch(v>>8&255) + 0.0722*ch(v&255)
}
