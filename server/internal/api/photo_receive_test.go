package api_test

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/api"
	"interestingrocks/internal/photo"
	"interestingrocks/internal/testutil"
)

// Receiving an upload's file apart from making its copies (review 4 of 10 December 2026, finding S5): a client that
// sends the start of an upload and stops must not hold what other people's uploads need.

// rawUpload is an E29 request written straight to a socket: its headers and the first cut bytes of its body.
type rawUpload struct {
	conn net.Conn
	body []byte
	cut  int
}

func startUpload(t *testing.T, ts *httptest.Server, house, token string, rec map[string]any, file []byte, cut func(body []byte) int) *rawUpload {
	t.Helper()
	rj, _ := json.Marshal(rec)
	ct, body := multipartOf(t, mpart{"record", "", rj}, mpart{"file", "photo.jpg", file})
	conn, err := net.Dial("tcp", strings.TrimPrefix(ts.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	fmt.Fprintf(conn, "POST /v1/photos HTTP/1.1\r\nHost: x\r\nX-Forwarded-For: %s\r\nAuthorization: Bearer %s\r\nContent-Type: %s\r\nContent-Length: %d\r\n\r\n", house, token, ct, len(body))
	u := &rawUpload{conn: conn, body: body, cut: cut(body)}
	if _, err := conn.Write(body[:u.cut]); err != nil {
		t.Fatal(err)
	}
	return u
}

// answer waits at most within for the server's answer.
func (u *rawUpload) answer(within time.Duration) (*http.Response, []byte, error) {
	_ = u.conn.SetReadDeadline(time.Now().Add(within))
	resp, err := http.ReadResponse(bufio.NewReader(u.conn), nil)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()
	var b bytes.Buffer
	_, _ = b.ReadFrom(resp.Body)
	return resp, b.Bytes(), nil
}

// Where an upload stops: straight after its record part (and the boundary that ends it), or 200 bytes into its file.
func afterRecord(body []byte) int {
	return bytes.Index(body, []byte(`name="file"`)) - len("Content-Disposition: form-data; ")
}
func insideFile(body []byte) int { return bytes.Index(body, []byte(`name="file"`)) + 200 }
func whole(body []byte) int      { return len(body) }

func TestPhotos_Receiving(t *testing.T) {
	t.Run("SV-PHOTO-29 over a real socket: with all but one place held by uploads stalled after their record or inside their file an honest one is stored; one more stalled makes the next 503 busy; each stalled one is ended after the stall time with no file left; a slow upload that keeps sending is stored [REQ-22]", func(t *testing.T) {
		const stall = 2 * time.Second
		defer api.SetUploadStallTime(stall)()
		h := testutil.New(t, testutil.Unlimited(), testutil.WithEnv(map[string]string{"PHOTOS_ENABLED": "1", "MAX_INFLIGHT": "64"}))
		ts := httptest.NewUnstartedServer(h.Server.Handler())
		ts.Config = h.Server.HTTPServer()
		ts.Start()
		defer ts.Close()
		file := plainJPEG(t)
		var who []testutil.Device
		house := func(i int) string { return fmt.Sprintf("198.51.100.%d", 10+i) } // an address of its own for each
		const most = photo.MaxReceiving
		for i := range most + 3 {
			who = append(who, rkAccount(h, fmt.Sprintf("s%d@example.org", i)))
		}
		tmp := filepath.Join(photoDir(h), "tmp")

		var stalled []*rawUpload
		first := time.Now()
		for i := range most - 1 {
			cut := insideFile
			if i%2 == 1 {
				cut = afterRecord
			}
			stalled = append(stalled, startUpload(t, ts, house(i), who[i].Token, photoRec(100+i, file), file, cut))
		}
		time.Sleep(300 * time.Millisecond) // every stalled upload is past its record and holds its place
		started := time.Now()
		honest := startUpload(t, ts, house(most), who[most].Token, photoRec(1, file), file, whole)
		resp, raw, err := honest.answer(10 * time.Second)
		if err != nil || resp.StatusCode != 201 {
			t.Fatalf("an honest upload while all but one place is stalled: %v %v %s", resp, err, raw)
		}
		t.Logf("SV-PHOTO-29 an honest upload while all but one place is stalled: %d in %v", resp.StatusCode, time.Since(started).Round(time.Millisecond))

		stalled = append(stalled, startUpload(t, ts, house(most-1), who[most-1].Token, photoRec(150, file), file, insideFile))
		time.Sleep(300 * time.Millisecond)
		next := startUpload(t, ts, house(most+1), who[most+1].Token, photoRec(2, file), file, whole)
		resp, raw, err = next.answer(10 * time.Second)
		if err != nil || resp.StatusCode != 503 || !bytes.Contains(raw, []byte(`"busy"`)) || resp.Header.Get("Retry-After") != "30" {
			t.Fatalf("one more upload while every place is held: %v %v %s", resp, err, raw)
		}

		for i, u := range stalled {
			resp, raw, err := u.answer(stall + 5*time.Second)
			if err != nil {
				t.Errorf("stalled upload %d was not ended within %v of its stall time: %v", i, 5*time.Second, err)
				continue
			}
			if resp.StatusCode != 400 {
				t.Errorf("stalled upload %d: %d %s", i, resp.StatusCode, raw)
			}
		}
		t.Logf("SV-PHOTO-29 all the stalled uploads answered 400 by %v after the first was started (stall time %v)", time.Since(first).Round(100*time.Millisecond), stall)
		if left := dirFiles(t, tmp); len(left) != 0 {
			t.Errorf("the stalled uploads left %v", left)
		}
		if n := h.SQLInt("SELECT count(*) FROM photos"); n != 1 {
			t.Errorf("%d rows, want the honest one", n)
		}

		// A slow upload that keeps sending, a piece every 0.8 s for 4 s in all, is stored: the stall time is between
		// bytes, not for the whole body.
		slow := startUpload(t, ts, house(most+2), who[most+2].Token, photoRec(3, file), file, afterRecord)
		rest := slow.body[slow.cut:]
		for i := 0; i < 5; i++ {
			time.Sleep(800 * time.Millisecond)
			n := len(rest) / (5 - i)
			if _, err := slow.conn.Write(rest[:n]); err != nil {
				t.Fatalf("the slow upload was cut off after %d pieces: %v", i, err)
			}
			rest = rest[n:]
		}
		resp, raw, err = slow.answer(10 * time.Second)
		if err != nil || resp.StatusCode != 201 {
			t.Fatalf("a slow upload that keeps sending: %v %v %s", resp, err, raw)
		}
		if left := dirFiles(t, tmp); len(left) != 0 {
			t.Errorf("tmp holds %v", left)
		}
	})
}
