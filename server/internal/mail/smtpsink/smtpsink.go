// Package smtpsink is a small in-process SMTP server for tests: it speaks just enough of the protocol (EHLO,
// STARTTLS, AUTH PLAIN, MAIL, RCPT, DATA, QUIT) to receive what the real mailer sends and keep it for the test to
// read. It listens on 127.0.0.1 on a port of this project's range (7400 to 7499). It is test support; the server
// binary does not import it.
package smtpsink

import (
	"bufio"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"fmt"
	"math/big"
	"net"
	"strings"
	"sync"
	"time"
)

// Port range of this project on a shared machine.
const (
	LowPort  = 7400
	HighPort = 7499
)

// ListenInRange listens on 127.0.0.1 on the first free port from a random start inside 7400 to 7499.
func ListenInRange() (net.Listener, error) {
	var start int64
	if n, err := rand.Int(rand.Reader, big.NewInt(HighPort-LowPort+1)); err == nil {
		start = n.Int64()
	}
	var lastErr error
	for i := int64(0); i <= HighPort-LowPort; i++ {
		port := LowPort + int((start+i)%(HighPort-LowPort+1))
		l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
		if err == nil {
			return l, nil
		}
		lastErr = err
	}
	return nil, fmt.Errorf("no free port from %d to %d: %w", LowPort, HighPort, lastErr)
}

// Options say what the sink offers.
type Options struct {
	StartTLS    bool // advertise STARTTLS
	Auth        bool // advertise AUTH PLAIN (only after TLS, as a careful server does)
	ImplicitTLS bool // the whole connection is TLS from the first byte
	NoTLSAuth   bool // advertise AUTH PLAIN even before TLS (for the test that the mailer refuses to use it)
	RejectRcpt  bool // answer RCPT with 550
}

// Message is one message the sink received.
type Message struct {
	From          string
	To            []string
	Data          string // the DATA content, dot-unstuffed, CRLF line ends as sent
	TLS           bool   // received over TLS
	AuthUser      string // from AUTH PLAIN, empty when none
	AuthPassword  string
	AuthAttempted bool // AUTH was tried on a connection with no TLS
}

// Sink is a running SMTP listener.
type Sink struct {
	Addr string         // 127.0.0.1:port
	CA   *x509.CertPool // trusts the sink's certificate
	opts Options
	ln   net.Listener
	cfg  *tls.Config
	mu   sync.Mutex
	msgs []Message
	wg   sync.WaitGroup
}

// Start runs a sink until Close.
func Start(opts Options) (*Sink, error) {
	ln, err := ListenInRange()
	if err != nil {
		return nil, err
	}
	cert, pool, err := selfSigned()
	if err != nil {
		ln.Close()
		return nil, err
	}
	s := &Sink{Addr: ln.Addr().String(), CA: pool, opts: opts, ln: ln,
		cfg: &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12}}
	s.wg.Add(1)
	go s.serve()
	return s, nil
}

// Close stops the listener and waits for sessions to end.
func (s *Sink) Close() {
	s.ln.Close()
	s.wg.Wait()
}

// Messages returns what has been received so far.
func (s *Sink) Messages() []Message {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]Message(nil), s.msgs...)
}

func selfSigned() (tls.Certificate, *x509.CertPool, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, nil, err
	}
	tpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "smtpsink"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(24 * time.Hour),
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageCertSign,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		BasicConstraintsValid: true,
		IsCA:                  true,
		DNSNames:              []string{"localhost"},
		IPAddresses:           []net.IP{net.ParseIP("127.0.0.1"), net.ParseIP("::1")},
	}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	if err != nil {
		return tls.Certificate{}, nil, err
	}
	parsed, err := x509.ParseCertificate(der)
	if err != nil {
		return tls.Certificate{}, nil, err
	}
	pool := x509.NewCertPool()
	pool.AddCert(parsed)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, pool, nil
}

func (s *Sink) serve() {
	defer s.wg.Done()
	for {
		conn, err := s.ln.Accept()
		if err != nil {
			return
		}
		s.wg.Add(1)
		go func() {
			defer s.wg.Done()
			defer conn.Close()
			conn.SetDeadline(time.Now().Add(20 * time.Second))
			s.session(conn)
		}()
	}
}

func (s *Sink) session(raw net.Conn) {
	var conn net.Conn = raw
	isTLS := false
	if s.opts.ImplicitTLS {
		conn = tls.Server(raw, s.cfg)
		isTLS = true
	}
	r := bufio.NewReader(conn)
	w := func(format string, a ...any) { fmt.Fprintf(conn, format+"\r\n", a...) }
	w("220 smtpsink ready")
	var cur Message
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		verb := strings.ToUpper(line)
		switch {
		case strings.HasPrefix(verb, "EHLO"), strings.HasPrefix(verb, "HELO"):
			caps := []string{"250-smtpsink"}
			if s.opts.StartTLS && !isTLS {
				caps = append(caps, "250-STARTTLS")
			}
			if s.opts.Auth && (isTLS || s.opts.NoTLSAuth) {
				caps = append(caps, "250-AUTH PLAIN")
			}
			caps = append(caps, "250 8BITMIME")
			for _, c := range caps {
				w("%s", c)
			}
		case verb == "STARTTLS":
			if !s.opts.StartTLS || isTLS {
				w("502 not offered")
				continue
			}
			w("220 go ahead")
			conn = tls.Server(raw, s.cfg)
			r = bufio.NewReader(conn)
			isTLS = true
			cur = Message{}
		case strings.HasPrefix(verb, "AUTH PLAIN"):
			if !isTLS {
				cur.AuthAttempted = true
			}
			parts := strings.Fields(line)
			if len(parts) < 3 {
				w("501 syntax")
				continue
			}
			dec, err := base64.StdEncoding.DecodeString(parts[2])
			f := strings.Split(string(dec), "\x00")
			if err != nil || len(f) != 3 {
				w("501 bad credentials")
				continue
			}
			cur.AuthUser, cur.AuthPassword = f[1], f[2]
			w("235 ok")
		case strings.HasPrefix(verb, "MAIL FROM:"):
			cur.From = strings.Trim(strings.TrimSpace(line[len("MAIL FROM:"):]), "<>")
			if i := strings.IndexByte(cur.From, '>'); i >= 0 {
				cur.From = cur.From[:i]
			}
			w("250 ok")
		case strings.HasPrefix(verb, "RCPT TO:"):
			if s.opts.RejectRcpt {
				w("550 no such user")
				continue
			}
			to := strings.Trim(strings.TrimSpace(line[len("RCPT TO:"):]), "<>")
			cur.To = append(cur.To, to)
			w("250 ok")
		case verb == "DATA":
			w("354 end with a dot")
			var b strings.Builder
			for {
				l, err := r.ReadString('\n')
				if err != nil {
					return
				}
				if l == ".\r\n" {
					break
				}
				l = strings.TrimPrefix(l, ".") // dot-unstuffing: a leading ".." was one dot
				b.WriteString(l)
			}
			cur.Data = b.String()
			cur.TLS = isTLS
			s.mu.Lock()
			s.msgs = append(s.msgs, cur)
			s.mu.Unlock()
			cur = Message{AuthUser: cur.AuthUser, AuthPassword: cur.AuthPassword}
			w("250 queued")
		case verb == "RSET", verb == "NOOP":
			w("250 ok")
		case verb == "QUIT":
			w("221 bye")
			return
		default:
			w("500 unknown")
		}
	}
}
