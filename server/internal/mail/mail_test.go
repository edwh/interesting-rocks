package mail_test

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	stdmail "net/mail"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"interestingrocks/internal/clock"
	"interestingrocks/internal/mail"
	"interestingrocks/internal/mail/smtpsink"
	"interestingrocks/internal/webtext"
)

var t0 = time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)

const link = "https://rocks.example.org/signin?t=Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTI"

func sample() mail.Message {
	return mail.SignIn("Person@Example.org", link)
}

// parsed is a received message split into its parts.
type parsed struct {
	hdr    stdmail.Header
	text   string
	html   string
	ctype  string
	parts  []string // content types of the parts, in order; the parts of a multipart part stand in brackets
	te     []string // content transfer encodings, in order
	logo   []byte
	logoID string
}

func parse(t *testing.T, data string) parsed {
	t.Helper()
	msg, err := stdmail.ReadMessage(strings.NewReader(data))
	if err != nil {
		t.Fatalf("not a message: %v\n%s", err, data)
	}
	ct, params, err := mime.ParseMediaType(msg.Header.Get("Content-Type"))
	if err != nil || ct != "multipart/alternative" {
		t.Fatalf("content type %q: %v", ct, err)
	}
	p := parsed{hdr: msg.Header, ctype: ct}
	p.read(t, msg.Body, params["boundary"])
	return p
}

func (p *parsed) read(t *testing.T, body io.Reader, boundary string) {
	t.Helper()
	mr := multipart.NewReader(body, boundary)
	for {
		part, err := mr.NextRawPart()
		if err == io.EOF {
			return
		}
		if err != nil {
			t.Fatal(err)
		}
		pt, pp, _ := mime.ParseMediaType(part.Header.Get("Content-Type"))
		if strings.HasPrefix(pt, "multipart/") {
			p.parts = append(p.parts, pt+"[")
			p.read(t, part, pp["boundary"])
			p.parts = append(p.parts, "]")
			continue
		}
		p.parts = append(p.parts, pt)
		p.te = append(p.te, part.Header.Get("Content-Transfer-Encoding"))
		if pt == "image/png" {
			p.logoID = part.Header.Get("Content-ID")
			if p.logo, err = io.ReadAll(base64.NewDecoder(base64.StdEncoding, part)); err != nil {
				t.Errorf("the picture: %v", err)
			}
			if !strings.HasPrefix(part.Header.Get("Content-Disposition"), "inline") {
				t.Errorf("the picture is %q", part.Header.Get("Content-Disposition"))
			}
			continue
		}
		if pp["charset"] != "utf-8" {
			t.Errorf("part charset %q", pp["charset"])
		}
		body, _ := io.ReadAll(quotedprintable.NewReader(part))
		switch pt {
		case "text/plain":
			p.text = string(body)
		case "text/html":
			p.html = string(body)
		}
	}
}

// The parts of every mail made from the layout: the words, then the page with the logo it shows.
const (
	mailParts = "text/plain,multipart/related[,text/html,image/png,]"
	mailTE    = "quoted-printable,quoted-printable,base64"
	logoTag   = `src="cid:` + mail.LogoID + `"`
)

func TestMessage(t *testing.T) {
	t.Run("SV-MAIL-01 a message is multipart/alternative with a plain part then an HTML part with its logo, the words quoted-printable UTF-8, all with CRLF line ends [REQ-07]", func(t *testing.T) {
		raw, env, err := mail.Build("Interesting Rocks <rocks@example.org>", sample(), t0, "rocks.example.org")
		if err != nil {
			t.Fatal(err)
		}
		if env != "rocks@example.org" {
			t.Fatalf("envelope sender %q", env)
		}
		p := parse(t, string(raw))
		if strings.Join(p.parts, ",") != mailParts || strings.Join(p.te, ",") != mailTE {
			t.Fatalf("parts %v encodings %v", p.parts, p.te)
		}
		if bytes.Contains(raw, []byte("\n")) && bytes.Contains(bytes.ReplaceAll(raw, []byte("\r\n"), nil), []byte("\n")) {
			t.Fatal("a bare line feed in the message: line ends must be CRLF")
		}
		if !strings.Contains(p.text, link) || !strings.Contains(p.html, link) {
			t.Fatalf("the link must be in both parts:\n%s\n%s", p.text, p.html)
		}
	})

	t.Run("SV-MAIL-02 the headers are those of the design and the subject is Q-encoded [REQ-07]", func(t *testing.T) {
		raw, _, err := mail.Build("Interesting Rocks <rocks@example.org>", sample(), t0, "rocks.example.org")
		if err != nil {
			t.Fatal(err)
		}
		p := parse(t, string(raw))
		h := p.hdr
		if h.Get("To") != "person@example.org" {
			t.Errorf("To %q: the recipient is lower-cased", h.Get("To"))
		}
		if !strings.Contains(h.Get("From"), "Interesting Rocks") || !strings.Contains(h.Get("From"), "<rocks@example.org>") {
			t.Errorf("From %q", h.Get("From"))
		}
		dec := new(mime.WordDecoder)
		subj, err := dec.DecodeHeader(h.Get("Subject"))
		if err != nil || subj != webtext.Get("mail.signin.subject") {
			t.Errorf("Subject %q (%v)", subj, err)
		}
		if h.Get("Auto-Submitted") != "auto-generated" || h.Get("X-Auto-Response-Suppress") != "All" || h.Get("MIME-Version") != "1.0" {
			t.Errorf("auto headers: %v", h)
		}
		if d, err := h.Date(); err != nil || !d.Equal(t0) || !strings.HasSuffix(h.Get("Date"), "+0000") {
			t.Errorf("Date %q: %v", h.Get("Date"), err)
		}
		id := h.Get("Message-Id")
		if !strings.HasPrefix(id, "<") || !strings.HasSuffix(id, "@rocks.example.org>") || len(id) != len("<>")+16+len("@rocks.example.org") {
			t.Errorf("Message-ID %q", id)
		}
		other, _, _ := mail.Build("Interesting Rocks <rocks@example.org>", sample(), t0, "rocks.example.org")
		if bytes.Equal(raw, other) {
			t.Error("two messages were byte-identical: Message-ID and boundary must be random")
		}
	})

	t.Run("SV-MAIL-03 the HTML part has no remote resources, no scripts and no picture but the logo inside the mail, and its only links are the real one and the privacy notice [REQ-07]", func(t *testing.T) {
		p := parseBuilt(t, sample())
		if strings.Count(p.html, "<img") != 1 || strings.Count(p.html, logoTag) != 1 {
			t.Errorf("the logo is not the one picture:\n%s", p.html)
		}
		low := strings.Replace(strings.ToLower(p.html), logoTag, "", 1)
		for _, banned := range []string{"<script", "<link", "<iframe", "src=", "url(", "@import"} {
			if strings.Contains(low, banned) {
				t.Errorf("HTML contains %q", banned)
			}
		}
		// the button, the link as text and the privacy notice (the full proof for every mail is SV-MAIL-34)
		if n := strings.Count(low, "href="); n != 3 {
			t.Errorf("%d links in the HTML, want the sign-in link twice and the privacy notice", n)
		}
		if strings.Count(p.html, `href="`+link+`"`) != 2 || !strings.Contains(p.html, ">"+link+"</a>") {
			t.Errorf("the link text must be the real link:\n%s", p.html)
		}
	})

	t.Run("SV-MAIL-04 the sign-in words are the catalogue's: 15 minutes, once, ignore it if you did not ask, and never type in a code you were sent [REQ-07]", func(t *testing.T) {
		m := sample()
		for _, part := range []string{m.Text, m.HTML} {
			low := strings.ToLower(part)
			if !strings.Contains(low, "15 minutes") || !strings.Contains(strings.ReplaceAll(low, "&#39;", "'"), "didn't ask for this, ignore this email") || !strings.Contains(low, "if someone sends you a code to type in") {
				t.Errorf("missing words in:\n%s", part)
			}
		}
		if m.Subject != "Your Interesting Rocks sign-in link" || m.Kind != "signin" || m.To != "person@example.org" {
			t.Errorf("subject %q kind %q to %q", m.Subject, m.Kind, m.To)
		}
		d := mail.Deletion("a@example.org", "https://rocks.example.org/account/delete/confirm?t=abc", "123456")
		if d.Kind != "deletion" || !strings.Contains(d.Text, "123456") || !strings.Contains(d.Text, "confirm?t=abc") || !strings.Contains(d.HTML, "123456") {
			t.Errorf("deletion mail: %+v", d)
		}
	})

	t.Run("SV-MAIL-05 HTML escapes what it is given [REQ-07]", func(t *testing.T) {
		h := mail.RenderHTML("Hello <b>you</b> & friends\n\nSecond https://x.example/a?b=1&c=2 end")
		if strings.Contains(h, "<b>") || !strings.Contains(h, "&lt;b&gt;") || !strings.Contains(h, "&amp; friends") {
			t.Errorf("not escaped: %s", h)
		}
		if !strings.Contains(h, `href="https://x.example/a?b=1&amp;c=2"`) {
			t.Errorf("link not made or not escaped: %s", h)
		}
	})
}

func parseBuilt(t *testing.T, m mail.Message) parsed {
	raw, _, err := mail.Build("Interesting Rocks <rocks@example.org>", m, t0, "rocks.example.org")
	if err != nil {
		t.Fatal(err)
	}
	return parse(t, string(raw))
}

func TestHeaderInjection(t *testing.T) {
	t.Run("SV-MAIL-06 CR, LF and NUL in To, Subject or the From name are refused, and so is an address with a display name [REQ-07]", func(t *testing.T) {
		const from = "Interesting Rocks <rocks@example.org>"
		bad := map[string]func(m *mail.Message, from *string){
			"CR in To":        func(m *mail.Message, _ *string) { m.To = "a@example.org\rBcc: x@example.org" },
			"LF in To":        func(m *mail.Message, _ *string) { m.To = "a@example.org\nBcc: x@example.org" },
			"NUL in To":       func(m *mail.Message, _ *string) { m.To = "a@example.org\x00" },
			"CR in Subject":   func(m *mail.Message, _ *string) { m.Subject = "Hi\rBcc: x@example.org" },
			"LF in Subject":   func(m *mail.Message, _ *string) { m.Subject = "Hi\nBcc: x@example.org" },
			"NUL in Subject":  func(m *mail.Message, _ *string) { m.Subject = "Hi\x00" },
			"LF in From name": func(m *mail.Message, f *string) { *f = "Rocks\nBcc: x@example.org <rocks@example.org>" },
			"CR in From name": func(m *mail.Message, f *string) { *f = "Rocks\r <rocks@example.org>" },
			"display name":    func(m *mail.Message, _ *string) { m.To = "Bob <bob@example.org>" },
			"two addresses":   func(m *mail.Message, _ *string) { m.To = "a@example.org, b@example.org" },
			"empty To":        func(m *mail.Message, _ *string) { m.To = "" },
			"bad host":        func(m *mail.Message, _ *string) { m.To = "a@example.org>" },
		}
		for name, mut := range bad {
			m, f := sample(), from
			mut(&m, &f)
			if _, _, err := mail.Build(f, m, t0, "rocks.example.org"); !errors.Is(err, mail.ErrHeaderInjection) {
				t.Errorf("%s: want ErrHeaderInjection, got %v", name, err)
			}
		}
		if _, _, err := mail.Build(from, sample(), t0, "rocks.example.org\r\nX: y"); !errors.Is(err, mail.ErrHeaderInjection) {
			t.Errorf("a bad Message-ID host: %v", err)
		}
		// Body text with line breaks is fine: it is not a header.
		m := sample()
		m.Text += "\r\nBcc: x@example.org\r\n"
		if _, _, err := mail.Build(from, m, t0, "rocks.example.org"); err != nil {
			t.Errorf("body with line breaks refused: %v", err)
		}
	})
}

func newSMTP(t *testing.T, sink *smtpsink.Sink, cfg mail.SMTPConfig) *mail.SMTP {
	t.Helper()
	cfg.Addr = sink.Addr
	if cfg.From == "" {
		cfg.From = "Interesting Rocks <rocks@example.org>"
	}
	cfg.RootCAs = sink.CA
	cfg.Clock = clock.NewFake(t0)
	cfg.Host = "rocks.example.org"
	s, err := mail.NewSMTP(cfg)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestSMTP(t *testing.T) {
	t.Run("SV-MAIL-07 over STARTTLS with AUTH PLAIN the message arrives with the right envelope, intact and parseable [REQ-07]", func(t *testing.T) {
		sink, err := smtpsink.Start(smtpsink.Options{StartTLS: true, Auth: true})
		if err != nil {
			t.Fatal(err)
		}
		defer sink.Close()
		s := newSMTP(t, sink, mail.SMTPConfig{TLS: "starttls", User: "mailuser", Password: "s3cret"})
		if err := s.Send(context.Background(), sample()); err != nil {
			t.Fatal(err)
		}
		got := sink.Messages()
		if len(got) != 1 {
			t.Fatalf("%d messages", len(got))
		}
		m := got[0]
		if !m.TLS || m.AuthUser != "mailuser" || m.AuthPassword != "s3cret" || m.AuthAttempted {
			t.Errorf("tls=%v user=%q authBeforeTLS=%v", m.TLS, m.AuthUser, m.AuthAttempted)
		}
		if m.From != "rocks@example.org" || len(m.To) != 1 || m.To[0] != "person@example.org" {
			t.Errorf("envelope from %q to %v", m.From, m.To)
		}
		p := parse(t, m.Data)
		if !strings.Contains(p.text, link) {
			t.Errorf("link missing from the received text part:\n%s", p.text)
		}
	})

	t.Run("SV-MAIL-08 implicit TLS works [REQ-07]", func(t *testing.T) {
		sink, err := smtpsink.Start(smtpsink.Options{ImplicitTLS: true, Auth: true})
		if err != nil {
			t.Fatal(err)
		}
		defer sink.Close()
		s := newSMTP(t, sink, mail.SMTPConfig{TLS: "tls", User: "u", Password: "p"})
		if err := s.Send(context.Background(), sample()); err != nil {
			t.Fatal(err)
		}
		if m := sink.Messages(); len(m) != 1 || !m[0].TLS || m[0].AuthUser != "u" {
			t.Fatalf("%+v", m)
		}
	})

	t.Run("SV-MAIL-09 a loopback server with no TLS and no login works, and credentials are never sent without TLS [REQ-07]", func(t *testing.T) {
		sink, err := smtpsink.Start(smtpsink.Options{Auth: true, NoTLSAuth: true})
		if err != nil {
			t.Fatal(err)
		}
		defer sink.Close()
		s := newSMTP(t, sink, mail.SMTPConfig{TLS: "none"})
		if err := s.Send(context.Background(), sample()); err != nil {
			t.Fatal(err)
		}
		if m := sink.Messages(); len(m) != 1 || m[0].TLS || m[0].AuthUser != "" || m[0].AuthAttempted {
			t.Fatalf("%+v", m)
		}
		// A login with no TLS is a configuration error at construction, not a leak at send time.
		_, err = mail.NewSMTP(mail.SMTPConfig{Addr: sink.Addr, From: "r@example.org", TLS: "none", User: "u", Password: "p", Clock: clock.NewFake(t0)})
		if !errors.Is(err, mail.ErrAuthNeedsTLS) {
			t.Fatalf("want ErrAuthNeedsTLS, got %v", err)
		}
	})

	t.Run("SV-MAIL-10 when STARTTLS is chosen and the server does not offer it nothing is sent [REQ-07]", func(t *testing.T) {
		sink, err := smtpsink.Start(smtpsink.Options{StartTLS: false, Auth: true, NoTLSAuth: true})
		if err != nil {
			t.Fatal(err)
		}
		defer sink.Close()
		s := newSMTP(t, sink, mail.SMTPConfig{TLS: "starttls", User: "u", Password: "p"})
		err = s.Send(context.Background(), sample())
		if !errors.Is(err, mail.ErrStartTLSUnavailable) {
			t.Fatalf("want ErrStartTLSUnavailable, got %v", err)
		}
		if n := len(sink.Messages()); n != 0 {
			t.Fatalf("%d messages were delivered without TLS", n)
		}
	})

	t.Run("SV-MAIL-11 a certificate the client does not trust is refused [REQ-07]", func(t *testing.T) {
		sink, err := smtpsink.Start(smtpsink.Options{StartTLS: true})
		if err != nil {
			t.Fatal(err)
		}
		defer sink.Close()
		s, err := mail.NewSMTP(mail.SMTPConfig{Addr: sink.Addr, From: "r@example.org", TLS: "starttls", Clock: clock.NewFake(t0), Host: "rocks.example.org"})
		if err != nil {
			t.Fatal(err)
		}
		if err := s.Send(context.Background(), sample()); err == nil {
			t.Fatal("an untrusted certificate was accepted")
		}
		if len(sink.Messages()) != 0 {
			t.Fatal("a message was delivered over an untrusted connection")
		}
	})

	t.Run("SV-MAIL-12 a refused recipient is an error [REQ-07]", func(t *testing.T) {
		sink, err := smtpsink.Start(smtpsink.Options{StartTLS: true, RejectRcpt: true})
		if err != nil {
			t.Fatal(err)
		}
		defer sink.Close()
		s := newSMTP(t, sink, mail.SMTPConfig{TLS: "starttls"})
		if err := s.Send(context.Background(), sample()); err == nil {
			t.Fatal("a refused recipient was reported as sent")
		}
	})

	t.Run("SV-MAIL-13 an error from the server never contains the message or the address [REQ-14]", func(t *testing.T) {
		s, err := mail.NewSMTP(mail.SMTPConfig{Addr: "127.0.0.1:1", From: "r@example.org", TLS: "none", Clock: clock.NewFake(t0)})
		if err != nil {
			t.Fatal(err)
		}
		err = s.Send(context.Background(), sample())
		if err == nil || strings.Contains(err.Error(), "person@example.org") || strings.Contains(err.Error(), link) {
			t.Fatalf("error %v", err)
		}
	})

	t.Run("SV-MAIL-14 the password is read from a path or from the credentials folder by name [REQ-07]", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, "smtp-pass"), []byte("hunter2\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		if got, err := mail.ReadCredential(filepath.Join(dir, "smtp-pass"), ""); err != nil || got != "hunter2" {
			t.Fatalf("by path: %q %v", got, err)
		}
		if got, err := mail.ReadCredential("smtp-pass", dir); err != nil || got != "hunter2" {
			t.Fatalf("by name: %q %v", got, err)
		}
		if _, err := mail.ReadCredential("smtp-pass", ""); err == nil {
			t.Fatal("a bare name with no credentials folder must fail")
		}
		if _, err := mail.ReadCredential("../smtp-pass", dir); err == nil {
			t.Fatal("a bare name must not climb out of the credentials folder")
		}
	})
}

func TestOtherMailers(t *testing.T) {
	t.Run("SV-MAIL-15 the fake records messages, can be told to fail, and can be read from other goroutines [REQ-07]", func(t *testing.T) {
		f := mail.NewFake()
		if f.Count() != 0 || f.Last().To != "" {
			t.Fatal("not empty at start")
		}
		var wg sync.WaitGroup
		for i := 0; i < 10; i++ {
			wg.Add(1)
			go func() { defer wg.Done(); f.Send(context.Background(), sample()) }()
		}
		wg.Wait()
		if f.Count() != 10 || f.Last().To != "person@example.org" || len(f.All()) != 10 {
			t.Fatalf("count %d", f.Count())
		}
		boom := errors.New("boom")
		f.SetError(boom)
		if err := f.Send(context.Background(), sample()); !errors.Is(err, boom) {
			t.Fatalf("got %v", err)
		}
		if f.Count() != 10 {
			t.Fatal("a failed send was recorded as sent")
		}
		f.SetError(nil)
		if err := f.Send(context.Background(), sample()); err != nil || f.Count() != 11 {
			t.Fatalf("recovery: %v %d", err, f.Count())
		}
	})

	t.Run("SV-MAIL-16 the file mailer writes one JSON file per message and is refused in production [REQ-07]", func(t *testing.T) {
		if _, err := mail.NewFile(t.TempDir(), clock.NewFake(t0), true); !errors.Is(err, mail.ErrFileMailerInProduction) {
			t.Fatalf("production: %v", err)
		}
		dir := filepath.Join(t.TempDir(), "outbox")
		f, err := mail.NewFile(dir, clock.NewFake(t0), false)
		if err != nil {
			t.Fatal(err)
		}
		for i := 0; i < 2; i++ {
			if err := f.Send(context.Background(), sample()); err != nil {
				t.Fatal(err)
			}
		}
		ents, _ := os.ReadDir(dir)
		if len(ents) != 2 || !strings.HasSuffix(ents[0].Name(), ".json") || ents[0].Name() == ents[1].Name() {
			t.Fatalf("files: %v", ents)
		}
		b, _ := os.ReadFile(filepath.Join(dir, ents[0].Name()))
		var got map[string]string
		if err := json.Unmarshal(b, &got); err != nil {
			t.Fatal(err)
		}
		if got["to"] != "person@example.org" || got["subject"] == "" || !strings.Contains(got["text"], link) || !strings.Contains(got["html"], link) {
			t.Fatalf("file content: %v", got)
		}
		if fi, _ := os.Stat(filepath.Join(dir, ents[0].Name())); fi.Mode().Perm() != 0o600 {
			t.Fatalf("mode %v", fi.Mode())
		}
	})

	t.Run("SV-MAIL-17 the log mailer drops the message and logs the kind and nothing else [REQ-14]", func(t *testing.T) {
		var buf bytes.Buffer
		l := mail.NewLog(&buf)
		if err := l.Send(context.Background(), sample()); err != nil {
			t.Fatal(err)
		}
		out := buf.String()
		if !strings.Contains(out, "signin") || strings.Contains(out, "person@example.org") || strings.Contains(out, "example.org") || strings.Contains(out, link) {
			t.Fatalf("log line %q", out)
		}
	})

	t.Run("SV-MAIL-18 with no mailer configured in production sign-in fails with ErrNotConfigured [REQ-07]", func(t *testing.T) {
		if err := mail.Unconfigured().Send(context.Background(), sample()); !errors.Is(err, mail.ErrNotConfigured) {
			t.Fatalf("got %v", err)
		}
	})
}

func TestQueue(t *testing.T) {
	t.Run("SV-MAIL-19 Enqueue returns before the send happens and the worker then sends [REQ-07]", func(t *testing.T) {
		gate := make(chan struct{})
		sent := make(chan mail.Message, 4)
		q := mail.NewQueue(mailerFunc(func(ctx context.Context, m mail.Message) error {
			<-gate
			sent <- m
			return nil
		}), nil, 64, 20*time.Second)
		defer q.Close()
		if !q.Enqueue(sample()) {
			t.Fatal("enqueue refused")
		}
		select {
		case <-sent:
			t.Fatal("the message was sent before Enqueue returned to the caller's answer")
		default:
		}
		close(gate)
		select {
		case m := <-sent:
			if m.To != "person@example.org" {
				t.Fatalf("sent %v", m)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("the worker never sent it")
		}
	})

	t.Run("SV-MAIL-20 a full queue drops the message, logs one line and does not block [REQ-07]", func(t *testing.T) {
		gate := make(chan struct{})
		var buf bytes.Buffer
		started := make(chan struct{}, 1)
		q := mail.NewQueue(mailerFunc(func(ctx context.Context, m mail.Message) error {
			select {
			case started <- struct{}{}:
			default:
			}
			<-gate
			return nil
		}), slog.New(slog.NewJSONHandler(&buf, nil)), 1, 20*time.Second)
		q.Enqueue(sample()) // taken by the worker
		<-started
		if !q.Enqueue(sample()) { // fills the buffer
			t.Fatal("the buffer slot was refused")
		}
		if q.Enqueue(sample()) {
			t.Fatal("a full queue accepted a message")
		}
		out := buf.String()
		if strings.Count(out, "\n") != 1 || strings.Contains(out, "person@example.org") {
			t.Fatalf("log: %q", out)
		}
		close(gate)
		q.Close()
	})

	t.Run("SV-MAIL-21 each send has its own deadline [REQ-07]", func(t *testing.T) {
		got := make(chan time.Duration, 1)
		q := mail.NewQueue(mailerFunc(func(ctx context.Context, m mail.Message) error {
			dl, ok := ctx.Deadline()
			if !ok {
				got <- -1
			} else {
				got <- time.Until(dl)
			}
			return nil
		}), nil, 4, 2*time.Second)
		defer q.Close()
		q.Enqueue(sample())
		select {
		case d := <-got:
			if d <= 0 || d > 2*time.Second {
				t.Fatalf("deadline in %v", d)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("no send")
		}
	})
}

type mailerFunc func(context.Context, mail.Message) error

func (f mailerFunc) Send(ctx context.Context, m mail.Message) error { return f(ctx, m) }

var _ = tls.VersionTLS12
