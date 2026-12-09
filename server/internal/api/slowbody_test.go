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
	"sync/atomic"
	"testing"
	"time"

	"interestingrocks/internal/api"
	"interestingrocks/internal/testutil"
)

// SD-3: requests whose body never arrives must not take every in-flight slot.

func TestInflight_SlowBodiesFromOneAddress(t *testing.T) {
	t.Run("SV-API-25 SD-3 40 half-sent POSTs from one address hold at most a quarter of MAX_INFLIGHT: another address still gets every route [REQ-07][REQ-14]", func(t *testing.T) {
		h := testutil.New(t, testutil.Unlimited()) // the route limits would refuse some at once; this is about slots
		handler := h.Server.Handler()
		const n = 40
		var pipes []*io.PipeWriter
		var wg sync.WaitGroup
		var answered atomic.Int32
		var statusMu sync.Mutex
		statuses := map[int]int{}
		for i := 0; i < n; i++ {
			pr, pw := io.Pipe()
			pipes = append(pipes, pw)
			req := httptest.NewRequest("POST", "/v1/auth/approve", pr)
			req.Header.Set("Content-Type", "application/json")
			req.ContentLength = 200
			req.RemoteAddr = "203.0.113.50:4000"
			wg.Add(1)
			go func() {
				defer wg.Done()
				rec := httptest.NewRecorder()
				handler.ServeHTTP(rec, req)
				answered.Add(1)
				statusMu.Lock()
				statuses[rec.Code]++
				statusMu.Unlock()
			}()
		}
		// A bounded wait until every request beyond the address's share (8 of the default 32) has been answered
		// busy and the share is held by bodies that never come. Before the fix only 8 were answered, and the 32
		// held every slot of the server.
		share := h.Cfg.MaxInflight / 4
		deadline := time.Now().Add(10 * time.Second)
		for answered.Load() < int32(n-share) {
			if time.Now().After(deadline) {
				statusMu.Lock()
				defer statusMu.Unlock()
				t.Fatalf("%d of %d answered (%v); want all but the share of %d", answered.Load(), n, statuses, share)
			}
			time.Sleep(time.Millisecond)
		}
		if r := h.Do("GET", "/v1/health", "", nil, testutil.Remote("203.0.113.50:4001")); r.Status != 503 {
			t.Fatalf("the slow sender's own next request: %d, want 503 busy", r.Status)
		}
		for _, path := range []string{"/v1/health", "/privacy", "/"} {
			if r := h.Do("GET", path, "", nil, testutil.Remote("198.51.100.7:5000")); r.Status != 200 {
				t.Fatalf("%s from another address while one address sends slowly: %d %s", path, r.Status, r.Raw)
			}
		}
		for _, pw := range pipes {
			pw.CloseWithError(io.ErrUnexpectedEOF)
		}
		wg.Wait()
		if r := h.Do("GET", "/v1/health", "", nil, testutil.Remote("203.0.113.50:4001")); r.Status != 200 {
			t.Fatalf("the slow sender after its bodies ended: %d", r.Status)
		}
	})

	t.Run("SV-API-26 SD-3 over a real socket a body that stops arriving is cut after BodyReadTime, not the 15 s read timeout [REQ-07]", func(t *testing.T) {
		h := testutil.New(t)
		ts := httptest.NewUnstartedServer(h.Server.Handler())
		ts.Config = h.Server.HTTPServer()
		ts.Start()
		defer ts.Close()
		conn, err := net.Dial("tcp", strings.TrimPrefix(ts.URL, "http://"))
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		start := time.Now()
		fmt.Fprintf(conn, "POST /v1/auth/approve HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 200\r\n\r\n{\"lin")
		_ = conn.SetReadDeadline(time.Now().Add(14 * time.Second))
		resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
		took := time.Since(start)
		if err == nil {
			resp.Body.Close()
		}
		if took > api.BodyReadTime+3*time.Second {
			t.Fatalf("the connection was held %v (answer %v, err %v), want about %v", took, resp, err, api.BodyReadTime)
		}
	})
}
