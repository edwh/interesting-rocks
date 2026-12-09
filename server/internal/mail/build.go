package mail

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"html"
	"mime"
	"mime/quotedprintable"
	stdmail "net/mail"
	"regexp"
	"strings"
	"time"

	"interestingrocks/internal/webtext"
)

// SignIn is the sign-in mail: the words are the catalogue's mail.signin.* with the link filled in.
func SignIn(to, link string) Message {
	text := webtext.Format("mail.signin.body", "link", link)
	return Message{
		To:      strings.ToLower(strings.TrimSpace(to)),
		Subject: webtext.Get("mail.signin.subject"),
		Text:    text,
		HTML:    RenderHTML(text),
		Kind:    KindSignIn,
	}
}

// Deletion is the account-deletion mail: the link to the confirmation page and the six-digit code for the app.
func Deletion(to, link, code string) Message {
	text := webtext.Format("mail.delete.body", "link", link, "code", code)
	return Message{
		To:      strings.ToLower(strings.TrimSpace(to)),
		Subject: webtext.Get("mail.delete.subject"),
		Text:    text,
		HTML:    RenderHTML(text),
		Kind:    KindDeletion,
	}
}

var urlRE = regexp.MustCompile(`https?://[^\s<>"']+`)

// RenderHTML makes the HTML part from the plain text: one column of inline-styled paragraphs, text escaped, a
// link shown as itself and made clickable. It has no image, no script, no remote resource and no style sheet.
func RenderHTML(text string) string {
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

// Build makes the whole message (headers and body) ready to send, and returns the envelope sender address.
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
	if err := part("text/html", m.HTML); err != nil {
		return nil, "", err
	}
	out.WriteString("--" + boundary + "--\r\n")
	return out.Bytes(), fromAddr.Address, nil
}

// crlf makes every line end CRLF.
func crlf(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	return strings.ReplaceAll(s, "\n", "\r\n")
}
