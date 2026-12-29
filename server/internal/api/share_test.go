package api_test

import (
	"bufio"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"interestingrocks/internal/testutil"
)

// Decision I-81 (security scan of 29 December 2026): what everyone shares cannot be used up by one person, whether they
// send slowly, hold connections open, or have a whole IPv6 network to send from.

// line is an address on one IPv6 home line (a /56): each n is another /64 of it.
func line(n int) testutil.Mod {
	return testutil.Remote(fmt.Sprintf("[2001:db8:77:%x::1]:4000", 0x100+n))
}

func socketServer(t *testing.T, h *testutil.Harness) *httptest.Server {
	ts := httptest.NewUnstartedServer(h.Server.Handler())
	ts.Config = h.Server.HTTPServer()
	ts.Start()
	t.Cleanup(ts.Close)
	return ts
}

func TestShare_OneIPv6LineIsOneClient(t *testing.T) {
	t.Run("SV-API-60 I-81 slow bodies from two hundred /64s of one line hold no more than one address may: others still send [REQ-14]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited())
		handler := h.Server.Handler()
		var pipes []*io.PipeWriter
		var wg sync.WaitGroup
		codes := make(chan int, 200)
		for i := range 200 {
			pr, pw := io.Pipe()
			pipes = append(pipes, pw)
			req := httptest.NewRequest("POST", "/v1/auth/approve", pr)
			req.Header.Set("Content-Type", "application/json")
			req.ContentLength = 200
			line(i)(req)
			wg.Add(1)
			go func() {
				defer wg.Done()
				rec := httptest.NewRecorder()
				handler.ServeHTTP(rec, req)
				codes <- rec.Code
			}()
		}
		for i := range 200 - 16 {
			select {
			case c := <-codes:
				if c != 503 {
					t.Fatalf("answer %d: %d", i, c)
				}
			case <-time.After(10 * time.Second):
				t.Fatalf("only %d were refused", i)
			}
		}
		if r := h.Do("POST", "/v1/auth/approve", "", map[string]string{"link": "x"}, testutil.Remote("198.51.100.9:1")); r.Status != 400 {
			t.Fatalf("somebody else's request with a body: %d %s", r.Status, r.Raw)
		}
		for _, pw := range pipes {
			pw.CloseWithError(io.ErrUnexpectedEOF)
		}
		wg.Wait()
	})

	t.Run("SV-API-61 I-81 one line registers no more phones than four addresses would, however many /64s it sends from [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		made := 0
		for i := range 100 {
			r := h.Do("POST", "/v1/devices", "", map[string]string{"platform": "test", "appVersion": "1.0.0"}, line(i))
			if r.Status == 201 {
				made++
			}
		}
		if made != 20 {
			t.Fatalf("%d phones registered from one line, want 20 (four times five)", made)
		}
		if r := h.Do("POST", "/v1/devices", "", map[string]string{"platform": "test", "appVersion": "1.0.0"}, testutil.Remote("[2001:db8:99::1]:1")); r.Status != 201 {
			t.Fatalf("another line: %d", r.Status)
		}
	})

	t.Run("SV-API-62 I-81 a registration that is refused takes nothing from what everyone shares [REQ-14]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(map[string]string{"RATE_DEVICES_PER_HOUR": "3"}))
		for i := range 10 {
			if r := h.Do("POST", "/v1/devices", "", map[string]string{}, fromHouse(i)); r.Status != 400 {
				t.Fatalf("empty registration: %d", r.Status)
			}
		}
		if r := h.Do("POST", "/v1/devices", "", map[string]string{"platform": "test", "appVersion": "1.0.0"}, fromHouse(20)); r.Status != 201 {
			t.Fatalf("an honest phone afterwards: %d %s", r.Status, r.Raw)
		}
	})
}

func TestShare_RefusedRequestsLetGo(t *testing.T) {
	t.Run("SV-API-63 I-81 over a real socket, a request that is refused, or whose body nobody reads, does not keep its connection while the body is awaited [REQ-14]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1"}))
		ts := socketServer(t, h)
		for name, head := range map[string]string{
			"an upload with no token":        "POST /v1/photos HTTP/1.1\r\nHost: x\r\nContent-Type: multipart/form-data; boundary=b\r\nContent-Length: 1000\r\n\r\n",
			"a page asked for with a body":   "GET /privacy HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\n",
			"a body too large for any route": "POST /v1/auth/approve HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 9000000\r\n\r\n",
		} {
			conn, err := net.Dial("tcp", strings.TrimPrefix(ts.URL, "http://"))
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			start := time.Now()
			fmt.Fprint(conn, head)
			_ = conn.SetReadDeadline(time.Now().Add(8 * time.Second))
			br := bufio.NewReader(conn)
			if resp, err := http.ReadResponse(br, nil); err == nil {
				_, _ = io.Copy(io.Discard, resp.Body)
				resp.Body.Close()
			}
			_, err = br.ReadByte() // the end of the connection
			if took := time.Since(start); took > 3*time.Second {
				t.Errorf("%s: the connection was still open after %v (%v)", name, took, err)
			}
		}
	})

	t.Run("SV-PHOTO-60 I-81 a part header of several megabytes is refused after a few kilobytes [REQ-22]", func(t *testing.T) {
		h := testutil.New(t, testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1"}))
		d := rkAccount(h, alice)
		var head strings.Builder
		head.WriteString("--b\r\nContent-Disposition: form-data; name=\"record\"")
		for i := range 900_000 {
			fmt.Fprintf(&head, ";a%x=x", i)
		}
		body := &countedReader{Reader: strings.NewReader(head.String())}
		r := h.Do("POST", "/v1/photos", d.Token, nil, func(req *http.Request) {
			req.Body, req.ContentLength = io.NopCloser(body), -1
			req.Header.Set("Content-Type", "multipart/form-data; boundary=b")
		})
		if r.Status != 413 || body.n > 64<<10 {
			t.Fatalf("%d after reading %d bytes: %s", r.Status, body.n, r.Raw)
		}
	})

	t.Run("SV-API-64 I-81 the log keeps a long path short and never holds the key of a shared visit [REQ-14]", func(t *testing.T) {
		h := testutil.New(t)
		h.Do("GET", "/"+strings.Repeat("x", 9000), "", nil)
		h.Do("GET", "/visit/SECRETSECRETSECRETSECR/photo.jpg", "", nil)
		logs := h.Logs.String()
		if strings.Contains(logs, strings.Repeat("x", 300)) || strings.Contains(logs, "SECRET") || !strings.Contains(logs, "/visit/*/photo.jpg") {
			t.Fatalf("log: %.600s", logs)
		}
	})
}

type countedReader struct {
	io.Reader
	n int
}

func (c *countedReader) Read(p []byte) (int, error) {
	n, err := c.Reader.Read(p)
	c.n += n
	return n, err
}
