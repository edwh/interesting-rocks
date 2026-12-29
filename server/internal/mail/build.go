package mail

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"html"
	htmltemplate "html/template"
	"mime"
	"mime/quotedprintable"
	stdmail "net/mail"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	_ "embed"

	"interestingrocks/internal/webtext"
)

// layoutHTML is the one layout of every mail, compiled from templates/layout.mjml (MJML is a build-time tool; see
// templates/build.mjs and decision I-24). Go's html/template fills in the values, so each one is escaped for the
// place it lands in.
//
//go:embed templates/layout.html
var layoutHTML string

// logoPNG is the logo at the top of every mail (mobile/app/assets/brand/icon-192.png made small, 144 px for the 52 it is
// shown at). It goes inside the mail, so opening one fetches nothing and most programs show it without asking.
//
//go:embed templates/logo.png
var logoPNG []byte

// LogoID is the Content-ID the layout names the logo by.
const LogoID = "logo@interesting-rocks"

var layoutTmpl = htmltemplate.Must(htmltemplate.New("layout").Parse(layoutHTML))

// operator is the name in every mail's footer, from OWNER_NAME; set it once at start-up with SetOperator. While it
// is empty the footer has no "run by" sentence.
var operator atomic.Pointer[string]

// SetOperator sets the operator's name shown in the footer of every mail.
func SetOperator(name string) {
	name = strings.TrimSpace(name)
	operator.Store(&name)
}

// mailView is what one mail says: the catalogue's words and the values, ready for the layout and the plain part.
type mailView struct {
	Subject, Name, Preview, Heading, Intro, Code, LinkIntro, Button, Link, Fallback, Lasts, Unasked string
	FooterRun, PrivacyURL, PrivacyText                                                              string
}

// privacyURL is the privacy notice on the same server as link (the web route /privacy), or "" when link is not an
// http or https address.
func privacyURL(link string) string {
	u, err := url.Parse(link)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host + "/privacy"
}

// compose makes a message from the words mail.<key>.* of the catalogue. code is empty except for the deletion
// mail, which shows it large and then offers the link as the other way.
func compose(to, kind, key, link, code, button string) Message {
	w := func(k string) string { return webtext.Get("mail." + key + "." + k) }
	v := mailView{
		Subject: w("subject"), Name: webtext.Get("mail.name"), Preview: w("preview"), Heading: w("heading"),
		Intro:  webtext.Format("mail."+key+".intro", "button", button),
		Button: w("button"), Link: link, Code: code,
		Fallback: webtext.Get("mail.fallback"), Lasts: w("lasts"), Unasked: webtext.Get("mail.unasked"),
		PrivacyURL: privacyURL(link), PrivacyText: webtext.Get("page.home.privacy"),
	}
	if code != "" {
		v.LinkIntro = w("link_intro")
		v.Unasked = w("unasked")
	}
	if kind == KindSignIn {
		v.Unasked = w("unasked") // it also warns of a stranger who sends a code (I-78)
	}
	return render(to, kind, v)
}

// render fills in the footer and makes both parts of a mail from its view.
func render(to, kind string, v mailView) Message {
	if name := operator.Load(); name != nil && *name != "" {
		v.FooterRun = webtext.Format("mail.footer.run", "operator", *name)
	}
	var b strings.Builder
	if err := layoutTmpl.Execute(&b, v); err != nil {
		b.Reset() // cannot happen with a tested template; the plain part still goes
	}
	return Message{To: strings.ToLower(strings.TrimSpace(to)), Subject: v.Subject, Text: plainText(v), HTML: b.String(), Kind: kind}
}

// plainText is the plain part: the same sentences as the HTML part, in the same order, the link on a line of its own.
func plainText(v mailView) string {
	var paras []string
	paras = append(paras, v.Name, v.Heading, v.Intro)
	if v.Code != "" {
		paras = append(paras, v.Code, v.LinkIntro)
	}
	paras = append(paras, v.Link, v.Lasts+"\n"+v.Unasked)
	var foot []string
	if v.FooterRun != "" {
		foot = append(foot, v.FooterRun)
	}
	if v.PrivacyURL != "" {
		foot = append(foot, v.PrivacyText+": "+v.PrivacyURL)
	}
	if len(foot) > 0 {
		paras = append(paras, "--\n"+strings.Join(foot, "\n"))
	}
	return strings.Join(paras, "\n\n") + "\n"
}

// SignIn is the sign-in mail: the words are the catalogue's mail.signin.* with the link filled in.
func SignIn(to, link string) Message {
	return compose(to, KindSignIn, "signin", link, "", webtext.Get("page.signin.button"))
}

// Review is the review sign-in mail, sent to someone who may review reports in the browser.
func Review(to, link string) Message {
	return compose(to, KindReview, "review", link, "", "")
}

// Deletion is the account-deletion mail: the six-digit code for the app, and the link to the confirmation page.
func Deletion(to, link, code string) Message {
	return compose(to, KindDeletion, "delete", link, code, "")
}

// NoticeCounts are the numbers a review notice tells: the report items (parts in the review queue) and the
// suggestions that came in since the last notice, and how many of each wait in all.
type NoticeCounts struct {
	NewItems, NewSuggestions, Items, Suggestions int
	// Photos waiting for review and photos with open reports (photos.md 6.4); always 0 while photos are off.
	NewPhotos, NewFlags, Photos, Flags int
	// New places waiting for review (new-places.md 4.5); always 0 while places are off.
	NewPlaces, Places int
	// Comments waiting for review and accepted comments with open reports (comments.md 4.6); always 0 while comments
	// are off.
	NewComments, NewCommentFlags, Comments, CommentFlags int
}

// noticeWhat names the counts that are not 0, in the order report items, suggestions, photos, reported photos, new
// places, comments, reported comments: one alone, two joined by mail.notice.and, more listed by mail.notice.list.
// With every count 0 it says "0 report items".
func noticeWhat(items, suggestions, photos, flags, places, comments, commentFlags int) string {
	var parts []string
	for _, k := range []struct {
		key string
		n   int
	}{{"mail.notice.items", items}, {"mail.notice.suggestions", suggestions}, {"mail.notice.photos", photos}, {"mail.notice.flags", flags},
		{"mail.notice.places", places}, {"mail.notice.comments", comments}, {"mail.notice.comment_flags", commentFlags}} {
		if k.n > 0 {
			parts = append(parts, webtext.Plural(k.key, k.n))
		}
	}
	switch len(parts) {
	case 0:
		return webtext.Plural("mail.notice.items", 0)
	case 1:
		return parts[0]
	case 2:
		return webtext.Format("mail.notice.and", "first", parts[0], "second", parts[1])
	}
	return webtext.Format("mail.notice.list", "items", strings.Join(parts[:len(parts)-1], ", "), "last", parts[len(parts)-1])
}

// ReviewNotice is the mail to a reviewer that something new waits for review (design 8.6, decision I-40). It
// holds counts and the link to the review page, and nothing a person typed or anything about who reported. The
// subject carries the number of new things; report items, suggestions, photos and reported photos are named apart.
func ReviewNotice(to, link string, c NoticeCounts) Message {
	w := func(k string) string { return webtext.Get("mail.notice." + k) }
	v := mailView{
		Subject: webtext.Plural("mail.notice.subject", c.NewItems+c.NewSuggestions+c.NewPhotos+c.NewFlags+c.NewPlaces+c.NewComments+c.NewCommentFlags),
		Name:    webtext.Get("mail.name"), Preview: w("preview"), Heading: w("heading"),
		Intro: webtext.Format("mail.notice.new", "what", noticeWhat(c.NewItems, c.NewSuggestions, c.NewPhotos, c.NewFlags, c.NewPlaces, c.NewComments, c.NewCommentFlags)) + " " +
			webtext.Format("mail.notice.total", "what", noticeWhat(c.Items, c.Suggestions, c.Photos, c.Flags, c.Places, c.Comments, c.CommentFlags)),
		Button: w("button"), Link: link, Fallback: webtext.Get("mail.fallback"), Lasts: w("lasts"), Unasked: w("unasked"),
		PrivacyURL: privacyURL(link), PrivacyText: webtext.Get("page.home.privacy"),
	}
	return render(to, KindNotice, v)
}

// StorageUse is what a storage alert tells: which thing (disk, files or photos), where, and how full it is.
type StorageUse struct {
	Kind, Where string
	Percent     int
	Left        int64 // bytes, or a number of files
	Full        bool  // the server has begun to refuse things
	Test        bool  // sent to prove that alerts arrive
}

// StorageAlert is the mail that something the server needs is filling up (decision I-82).
func StorageAlert(to, link string, u StorageUse) Message {
	w := func(k string) string { return webtext.Get("mail.storage." + k) }
	left := strconv.FormatInt(u.Left, 10)
	if u.Kind != "files" {
		if left = strconv.FormatInt(u.Left>>20, 10) + " MB"; u.Left >= 10<<30 {
			left = strconv.FormatInt(u.Left>>30, 10) + " GB"
		}
	}
	percent := strconv.Itoa(u.Percent)
	next := w(u.Kind + "_next")
	if u.Full {
		next = w(u.Kind + "_full")
	}
	v := mailView{
		Subject: webtext.Format("mail.storage."+u.Kind+"_subject", "percent", percent), Name: webtext.Get("mail.name"),
		Preview: w("preview"), Heading: w("heading"),
		Intro:  webtext.Format("mail.storage."+u.Kind, "percent", percent, "left", left, "where", u.Where) + " " + next,
		Button: webtext.Get("mail.notice.button"), Link: link, Fallback: webtext.Get("mail.fallback"), Lasts: w("lasts"), Unasked: w("unasked"),
		PrivacyURL: privacyURL(link), PrivacyText: webtext.Get("page.home.privacy"),
	}
	if u.Full {
		v.Preview, v.Heading = w("full_preview"), w("full_heading")
	}
	if u.Test {
		v.Subject, v.Preview, v.Heading = w("test_subject"), w("test_preview"), w("test_heading")
		v.Intro = w("test_intro") + " " + webtext.Format("mail.storage."+u.Kind, "percent", percent, "left", left, "where", u.Where)
	}
	return render(to, KindStorage, v)
}

var urlRE = regexp.MustCompile(`https?://[^\s<>"']+`)

// RenderHTML makes an HTML part from plain text: one column of inline-styled paragraphs, text escaped, a link
// shown as itself and made clickable. It has no script, no remote resource and, but for the review layout, no picture.
//
// Callers that still build a Message by hand with the review words (review_pages.go) get the review layout: text
// that is exactly the catalogue's mail.review.body with some link in it is made into Review(...).HTML. A bridge
// until they call Review, which also gives the plain part.
func RenderHTML(text string) string {
	if before, after, ok := strings.Cut(webtext.Get("mail.review.body"), "{link}"); ok && strings.HasPrefix(text, before) && strings.HasSuffix(text, after) && len(text) > len(before)+len(after) {
		if link := text[len(before) : len(text)-len(after)]; !strings.ContainsAny(link, " \n\r\t") {
			return Review("", link).HTML
		}
	}
	text = strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")
	var b strings.Builder
	b.WriteString(`<!DOCTYPE html><html lang="en-GB"><body style="margin:0;padding:16px;background:#ffffff;color:#1b1b1b;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5">`)
	b.WriteString(`<div style="max-width:560px;margin:0 auto">`)
	for _, para := range strings.Split(strings.TrimSpace(text), "\n\n") {
		para = strings.TrimSpace(para)
		if para == "" {
			continue
		}
		esc := html.EscapeString(para)
		esc = urlRE.ReplaceAllStringFunc(esc, func(u string) string {
			// u is already HTML-escaped (an & is &amp;), which is exactly what an attribute and its text need.
			return `<a href="` + u + `" style="color:#1d4f91;font-weight:bold;word-break:break-all">` + u + `</a>`
		})
		esc = strings.ReplaceAll(esc, "\n", "<br>")
		b.WriteString(`<p style="margin:0 0 16px 0">` + esc + `</p>`)
	}
	b.WriteString(`</div></body></html>`)
	return b.String()
}

// hasBadHeaderByte is true for CR, LF and NUL.
func hasBadHeaderByte(s string) bool { return strings.ContainsAny(s, "\r\n\x00") }

// Build makes the whole message (headers and body) ready to send, and returns the envelope sender address: the plain part,
// then the HTML part, which with the logo it shows is multipart/related.
// host is the host used in Message-ID. It refuses (ErrHeaderInjection) any header value with CR, LF or NUL, a
// To that is not exactly one plain address, and a From that does not parse.
func Build(from string, m Message, now time.Time, host string) (raw []byte, envelopeFrom string, err error) {
	for _, v := range []string{from, m.To, m.Subject, host} {
		if hasBadHeaderByte(v) {
			return nil, "", ErrHeaderInjection
		}
	}
	fromAddr, err := stdmail.ParseAddress(from)
	if err != nil {
		return nil, "", fmt.Errorf("%w: From does not parse", ErrHeaderInjection)
	}
	toAddr, err := stdmail.ParseAddress(m.To)
	if err != nil || toAddr.Address != m.To {
		return nil, "", ErrHeaderInjection
	}
	if host == "" {
		host = "localhost"
	}

	var rb [8]byte
	rand.Read(rb[:])
	boundary := "ir-" + hex.EncodeToString(rb[:])
	var idb [8]byte
	rand.Read(idb[:])
	msgID := "<" + hex.EncodeToString(idb[:]) + "@" + host + ">"

	var out bytes.Buffer
	hdr := func(k, v string) { out.WriteString(k + ": " + v + "\r\n") }
	hdr("From", fromAddr.String())
	hdr("To", toAddr.Address)
	hdr("Subject", mime.QEncoding.Encode("utf-8", m.Subject))
	hdr("Date", now.UTC().Format("Mon, 02 Jan 2006 15:04:05 -0700"))
	hdr("Message-ID", msgID)
	hdr("MIME-Version", "1.0")
	hdr("Auto-Submitted", "auto-generated")
	hdr("X-Auto-Response-Suppress", "All")
	hdr("Content-Type", `multipart/alternative; boundary="`+boundary+`"`)
	out.WriteString("\r\n")

	part := func(ctype, body string) error {
		out.WriteString("--" + boundary + "\r\n")
		out.WriteString("Content-Type: " + ctype + "; charset=utf-8\r\n")
		out.WriteString("Content-Transfer-Encoding: quoted-printable\r\n\r\n")
		w := quotedprintable.NewWriter(&out)
		if _, err := w.Write([]byte(crlf(body))); err != nil {
			return err
		}
		if err := w.Close(); err != nil {
			return err
		}
		out.WriteString("\r\n")
		return nil
	}
	if err := part("text/plain", m.Text); err != nil {
		return nil, "", err
	}
	outer := boundary
	logo := strings.Contains(m.HTML, `src="cid:`+LogoID+`"`)
	if logo {
		boundary = outer + "-r"
		out.WriteString("--" + outer + "\r\n")
		out.WriteString(`Content-Type: multipart/related; type="text/html"; boundary="` + boundary + "\"\r\n\r\n")
	}
	if err := part("text/html", m.HTML); err != nil {
		return nil, "", err
	}
	if logo {
		out.WriteString("--" + boundary + "\r\n")
		out.WriteString("Content-Type: image/png\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <" + LogoID + ">\r\nContent-Disposition: inline; filename=\"logo.png\"\r\n\r\n")
		for b := base64.StdEncoding.EncodeToString(logoPNG); b != ""; {
			n := min(76, len(b))
			out.WriteString(b[:n] + "\r\n")
			b = b[n:]
		}
		out.WriteString("--" + boundary + "--\r\n")
	}
	out.WriteString("--" + outer + "--\r\n")
	return out.Bytes(), fromAddr.Address, nil
}

// crlf makes every line end CRLF.
func crlf(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	return strings.ReplaceAll(s, "\n", "\r\n")
}
