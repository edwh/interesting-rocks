package mail

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/smtp"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"time"

	"interestingrocks/internal/clock"
)

// SMTPConfig configures the SMTP mailer (design D-SRV-12).
type SMTPConfig struct {
	Addr     string // host:port
	From     string // Name <address>; the address is the envelope sender
	TLS      string // starttls (default), tls (implicit) or none (loopback only; checked by config)
	User     string
	Password string
	Host     string // the public host, for EHLO and Message-ID
	RootCAs  *x509.CertPool
	Clock    clock.Clock
}

// SMTP delivers by SMTP. STARTTLS, when chosen, is mandatory: if the server does not offer it the send fails.
// Login is attempted only over TLS. TLS is 1.2 or newer and the certificate is checked against the host name.
type SMTP struct {
	cfg  SMTPConfig
	host string // the server's host name, for certificate checking
}

// DialTimeout and SendTimeout bound a delivery.
const (
	DialTimeout = 10 * time.Second
	SendTimeout = 20 * time.Second
)

// NewSMTP checks the settings and returns the mailer.
func NewSMTP(cfg SMTPConfig) (*SMTP, error) {
	if cfg.TLS == "" {
		cfg.TLS = "starttls"
	}
	switch cfg.TLS {
	case "starttls", "tls", "none":
	default:
		return nil, fmt.Errorf("mail: SMTP_TLS %q is not starttls, tls or none", cfg.TLS)
	}
	if cfg.User != "" && cfg.TLS == "none" {
		return nil, ErrAuthNeedsTLS
	}
	if _, err := Probe(cfg.From); err != nil {
		return nil, err
	}
	h, _, err := net.SplitHostPort(cfg.Addr)
	if err != nil {
		return nil, fmt.Errorf("mail: SMTP_ADDR must be host:port: %w", err)
	}
	if cfg.Clock == nil {
		cfg.Clock = clock.Real{}
	}
	return &SMTP{cfg: cfg, host: h}, nil
}

// Probe checks a From value the way Build will, so a bad MAIL_FROM is found at start-up.
func Probe(from string) (string, error) {
	_, addr, err := Build(from, Message{To: "probe@example.org"}, time.Unix(0, 0), "localhost")
	return addr, err
}

// Send delivers one message. The error never holds the message or the recipient.
func (s *SMTP) Send(ctx context.Context, m Message) error {
	raw, envFrom, err := Build(s.cfg.From, m, s.cfg.Clock.Now(), s.cfg.Host)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, SendTimeout)
	defer cancel()

	d := net.Dialer{Timeout: DialTimeout}
	conn, err := d.DialContext(ctx, "tcp", s.cfg.Addr)
	if err != nil {
		return fmt.Errorf("mail: connect: %w", err)
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	conn.SetDeadline(deadline)

	tlsCfg := &tls.Config{ServerName: s.host, MinVersion: tls.VersionTLS12, RootCAs: s.cfg.RootCAs}
	if s.cfg.TLS == "tls" {
		tc := tls.Client(conn, tlsCfg)
		if err := tc.HandshakeContext(ctx); err != nil {
			return fmt.Errorf("mail: tls: %w", err)
		}
		conn = tc
	}
	c, err := smtp.NewClient(conn, s.host)
	if err != nil {
		return fmt.Errorf("mail: greeting: %w", err)
	}
	defer c.Close()
	hello := s.cfg.Host
	if hello == "" {
		hello = "localhost"
	}
	if err := c.Hello(hello); err != nil {
		return fmt.Errorf("mail: hello: %w", err)
	}
	if s.cfg.TLS == "starttls" {
		if ok, _ := c.Extension("STARTTLS"); !ok {
			return ErrStartTLSUnavailable
		}
		if err := c.StartTLS(tlsCfg); err != nil {
			return fmt.Errorf("mail: starttls: %w", err)
		}
	}
	if s.cfg.User != "" {
		if err := c.Auth(smtp.PlainAuth("", s.cfg.User, s.cfg.Password, s.host)); err != nil {
			return fmt.Errorf("mail: login: %w", err)
		}
	}
	if err := c.Mail(envFrom); err != nil {
		return fmt.Errorf("mail: sender: %w", err)
	}
	if err := c.Rcpt(m.To); err != nil {
		return replyErr("recipient refused", err)
	}
	w, err := c.Data()
	if err != nil {
		return replyErr("data", err)
	}
	if _, err := w.Write(raw); err != nil {
		return fmt.Errorf("mail: write: %w", err)
	}
	if err := w.Close(); err != nil {
		return replyErr("not accepted", err)
	}
	c.Quit()
	return nil
}

// replyErr describes a refusal by the server by its code only: a server's text often repeats the address it
// refused, and an error must never carry an address into a log.
func replyErr(what string, err error) error {
	var te *textproto.Error
	if errors.As(err, &te) {
		return fmt.Errorf("mail: %s: server answered %d", what, te.Code)
	}
	return fmt.Errorf("mail: %s: %w", what, err)
}

// ReadCredential reads a secret named by SMTP_PASSWORD_FILE: a path, or a bare name resolved in credDir (the
// systemd $CREDENTIALS_DIRECTORY). Trailing white space is removed. A bare name never leaves credDir.
func ReadCredential(spec, credDir string) (string, error) {
	path := spec
	if !strings.ContainsAny(spec, `/\`) {
		if credDir == "" {
			return "", fmt.Errorf("mail: credential %q has no folder: set CREDENTIALS_DIRECTORY or give a path", spec)
		}
		path = filepath.Join(credDir, spec)
	}
	if strings.Contains(spec, "..") && !filepath.IsAbs(spec) {
		return "", fmt.Errorf("mail: credential name %q must not contain \"..\"", spec)
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("mail: read credential: %w", err)
	}
	return strings.TrimRight(string(b), " \t\r\n"), nil
}
