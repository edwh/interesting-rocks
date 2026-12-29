// Package mail sends the server's email: the sign-in link, the deletion link and code, the review sign-in link.
//
// A Mailer takes a Message and hands it to something that delivers it: the SMTP mailer in production, the File
// mailer for local development, the Log mailer (drops it, logs the kind only) when nothing is configured, and the
// Fake in tests. The header-injection defence is in the message builder, so no caller can forget it (D-SRV-13).
// Words come from core/text/en-GB.json through package webtext.
package mail

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"

	"interestingrocks/internal/clock"
)

// Kinds of message, for the mail log and the Log mailer.
const (
	KindSignIn   = "signin"
	KindDeletion = "deletion"
	KindReview   = "review"
	KindNotice   = "review_notice" // the notice to reviewers that something new waits (design 8.6)
	KindStorage  = "storage_alert" // the alert that something is filling up (decision I-82)
)

// Message is one email to one person.
type Message struct {
	To      string // an address, exactly: no display name
	Subject string
	Text    string
	HTML    string
	Kind    string // one of the kinds above
}

// Mailer delivers a message or says why it could not.
type Mailer interface {
	Send(ctx context.Context, m Message) error
}

// Errors.
var (
	ErrHeaderInjection        = errors.New("mail: a header value contains a line break, a NUL or is not a plain address")
	ErrAuthNeedsTLS           = errors.New("mail: SMTP login is only attempted over TLS")
	ErrStartTLSUnavailable    = errors.New("mail: STARTTLS was chosen but the server does not offer it")
	ErrFileMailerInProduction = errors.New("mail: the file mailer is refused in production")
	ErrNotConfigured          = errors.New("mail: no mailer is configured")
)

// Fake records messages for tests. It is safe for concurrent use.
type Fake struct {
	mu    sync.Mutex
	msgs  []Message
	err   error
	block chan struct{}
}

// NewFake returns an empty Fake.
func NewFake() *Fake { return &Fake{} }

// Send records the message, or returns the error set with SetError (recording nothing). While a gate set with
// SetBlock is open (not closed), Send waits for it first.
func (f *Fake) Send(_ context.Context, m Message) error {
	f.mu.Lock()
	gate := f.block
	f.mu.Unlock()
	if gate != nil {
		<-gate
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return f.err
	}
	f.msgs = append(f.msgs, m)
	return nil
}

// SetError makes later sends fail with err; nil makes them work again.
func (f *Fake) SetError(err error) {
	f.mu.Lock()
	f.err = err
	f.mu.Unlock()
}

// SetBlock makes later sends wait until gate is closed (tests that hold a queue's worker in a send).
func (f *Fake) SetBlock(gate chan struct{}) {
	f.mu.Lock()
	f.block = gate
	f.mu.Unlock()
}

// Count is the number of messages sent.
func (f *Fake) Count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.msgs)
}

// Last is the most recent message, or the zero Message.
func (f *Fake) Last() Message {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.msgs) == 0 {
		return Message{}
	}
	return f.msgs[len(f.msgs)-1]
}

// All returns a copy of every message sent.
func (f *Fake) All() []Message {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]Message(nil), f.msgs...)
}

// Log drops every message and writes one line naming its kind. It never writes the address, the subject or the
// text, because they hold a person's address and a sign-in link.
type Log struct{ l *slog.Logger }

// NewLog returns a Log mailer writing JSON lines to w.
func NewLog(w io.Writer) *Log { return &Log{l: slog.New(slog.NewJSONHandler(w, nil))} }

// Send logs the kind and returns nil.
func (l *Log) Send(_ context.Context, m Message) error {
	l.l.Info("mail dropped: no mailer configured", "kind", m.Kind)
	return nil
}

type unconfigured struct{}

func (unconfigured) Send(context.Context, Message) error { return ErrNotConfigured }

// Unconfigured is the mailer of a production server with no SMTP_ADDR: every send fails with ErrNotConfigured, so
// sign-in answers 502 mail_failed instead of pretending.
func Unconfigured() Mailer { return unconfigured{} }

// Configured is false for the mailer Unconfigured returns: one that can never send. Work that would only fail
// and fill the mail log (the review notice) does not start then.
func Configured(m Mailer) bool {
	_, none := m.(unconfigured)
	return !none
}

// File writes each message as <unix-ms>-<n>.json (to, subject, text, html) in a folder, for local development
// and for a harness that reads the mail.
type File struct {
	dir string
	clk clock.Clock
	n   atomic.Int64
}

// NewFile returns a File mailer. It is refused in production.
func NewFile(dir string, clk clock.Clock, production bool) (*File, error) {
	if production {
		return nil, ErrFileMailerInProduction
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("mail outbox: %w", err)
	}
	return &File{dir: dir, clk: clk}, nil
}

// Send writes the file.
func (f *File) Send(_ context.Context, m Message) error {
	name := fmt.Sprintf("%d-%d.json", f.clk.Now().UnixMilli(), f.n.Add(1))
	b, err := json.MarshalIndent(map[string]string{"to": m.To, "subject": m.Subject, "text": m.Text, "html": m.HTML, "kind": m.Kind}, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(f.dir, name), b, 0o600); err != nil {
		return fmt.Errorf("mail outbox: %w", err)
	}
	return nil
}
