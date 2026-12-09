package api_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"interestingrocks/internal/testutil"
)

// The sizing checks of design server.md section 15 (D-SRV-27), with the 120,000 places of the real data: they load
// a full-size database, time the community status and the review queue through the whole request pipeline, and
// print the numbers (go test -v, or make verify-server, shows them). The numbers are measurements on the build
// machine, not promises for the deployed one.
const (
	sizingPlaces  = 120000 // place_status rows: every place of the real snapshot has a status record
	sizingReports = 5000   // active reports, three in five with four parts (position, access, detail, note), the rest one (gone)
	sizingUsers   = 500    // accounts the reports come from
	sizingRuns    = 15     // timed runs of each request; the median is held to the budget

	budgetChanges  = 50 * time.Millisecond // a changes page of 1,000 (server.md 15)
	budgetByIDs    = 20 * time.Millisecond // a status lookup of 100 ids (server.md 15)
	budgetQueue    = time.Second           // the review queue, JSON or page (server.md 15 gives no figure: chosen here, a reviewer's page load; about 6 times the 160 ms measured on a quiet machine, as the others allow for a busy one)
	budgetResident = 150 << 20             // resident memory after the load (server.md 15)
	concurrent     = 50                    // requests at once with no "database is locked" (server.md 15)
)

// sizingLoad fills a harness with the full-size data set and returns it with a reviewer's device.
func sizingLoad(t *testing.T) (*testutil.Harness, testutil.Device) {
	t.Helper()
	anyAge(t) // the template reports below must roll up at once
	start := time.Now()
	h, rv := reviewHarness(t, testutil.Unlimited(), testutil.WithEnv(map[string]string{"MAX_INFLIGHT": "64"}))
	a := rkAccount(h, "alice@example.org")
	// Two template reports through the API: their canonical bodies and parts are copied below.
	full := rkFixture(t, "reports/valid/full.json")
	full["id"] = rkRep("x", "x").id()
	rkPost(t, h, a, rep(full), 201)
	gone := rkRep("plaques-1202", "plaques").with("outcome", "not_found", "gone", true)
	rkPost(t, h, a, gone, 201)
	tFull := h.SQLInt(`SELECT seq FROM reports WHERE outcome = 'found'`)
	tGone := h.SQLInt(`SELECT seq FROM reports WHERE outcome = 'not_found'`)
	statusBody := ""
	if err := h.DB.R.QueryRow(`SELECT body FROM place_status WHERE place_id = 'plaques-1201'`).Scan(&statusBody); err != nil {
		t.Fatal(err)
	}
	now := h.Clock.Now().Unix()
	h.MustExec(`INSERT INTO users(email, created_at, sync_id)
		WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
		SELECT printf('sz%d@example.org', i), ? - 86400 * 30, printf('s%07d', i) FROM n`, sizingUsers, now)
	h.MustExec(`INSERT INTO place_status(place_id, seq, removed, body, changed_at)
		WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
		SELECT printf('sizing-%06d', i), 100 + i, 0, ?, ? FROM n`, sizingPlaces, statusBody, now)
	h.MustExec(`UPDATE counters SET value = ? WHERE name = 'status'`, 100+sizingPlaces)
	maxSeq := h.SQLInt(`SELECT max(seq) FROM reports`)
	// Reports at places spread over the 120,000 (some places get several, so corroboration has work to do).
	h.MustExec(`INSERT INTO reports(id, user_id, place_id, layer, day, outcome, band, condition, access, gone, needs, body, body_hash, flags, status, created_at)
		WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
		SELECT printf('01a25518-8500-7c3a-9d4e-%012x', 1000 + i), (SELECT id FROM users WHERE email = printf('sz%d@example.org', 1 + i % ?)),
		  printf('sizing-%06d', 1 + (i * 7919) % 2000 * 60), t.layer, t.day, t.outcome, t.band, t.condition, t.access, t.gone, t.needs, t.body, t.body_hash,
		  t.flags, 'active', t.created_at - i
		FROM n JOIN reports t ON t.seq = CASE WHEN i % 5 < 3 THEN ? ELSE ? END`, sizingReports, sizingUsers, tFull, tGone)
	h.MustExec(`INSERT INTO report_parts(report_seq, part, review, created_at)
		SELECT r.seq, p.part, 'pending', r.created_at FROM reports r
		JOIN report_parts p ON p.report_seq = CASE WHEN r.outcome = 'found' THEN ? ELSE ? END
		WHERE r.seq > ?`, tFull, tGone, maxSeq)
	h.MustExec(`ANALYZE`)
	t.Logf("sizing: loaded %d status records, %d reports with %d parts pending, %d accounts in %v",
		h.SQLInt(`SELECT count(*) FROM place_status`), h.SQLInt(`SELECT count(*) FROM reports`),
		h.SQLInt(`SELECT count(*) FROM report_parts WHERE review = 'pending'`), h.SQLInt(`SELECT count(*) FROM users`), time.Since(start).Round(time.Millisecond))
	return h, rv
}

// timeRuns runs f sizingRuns times and returns the median and the slowest.
func timeRuns(t *testing.T, f func(i int)) (median, worst time.Duration) {
	t.Helper()
	f(-1) // a first run outside the timing warms the caches, as on a server that has been running
	d := make([]time.Duration, sizingRuns)
	for i := range d {
		s := time.Now()
		f(i)
		d[i] = time.Since(s)
	}
	slices.Sort(d)
	return d[len(d)/2], d[len(d)-1]
}

func checkBudget(t *testing.T, what string, median, worst, budget time.Duration) {
	t.Helper()
	held := "held"
	if raceOn {
		held = "logged only under -race"
	}
	t.Logf("sizing: %s: median %v, slowest %v of %d runs; budget %v (%s)", what,
		median.Round(10*time.Microsecond), worst.Round(10*time.Microsecond), sizingRuns, budget, held)
	if !raceOn && median > budget {
		t.Errorf("%s: median %v over the budget %v", what, median, budget)
	}
}

// residentBytes is the process's resident set size (Linux), or the Go runtime's total from the system elsewhere.
func residentBytes() (uint64, string) {
	if b, err := os.ReadFile("/proc/self/status"); err == nil {
		for _, line := range strings.Split(string(b), "\n") {
			if f := strings.Fields(line); len(f) >= 2 && f[0] == "VmRSS:" {
				if kb, err := strconv.ParseUint(f[1], 10, 64); err == nil {
					return kb << 10, "VmRSS"
				}
			}
		}
	}
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return m.Sys, "runtime Sys"
}

func TestSizing(t *testing.T) {
	h, rv := sizingLoad(t)
	anon := h.NewDevice()

	t.Run("SV-SIZE-01 TestSizing_StatusChangesPage: with 120,000 status records a changes page of 1,000 answers within 50 ms [REQ-08][REQ-17]", func(t *testing.T) {
		median, worst := timeRuns(t, func(i int) {
			since := (i + 1) * 7000 % sizingPlaces
			r := h.Do("GET", "/v1/status/changes?limit=1000&since="+strconv.Itoa(since), anon.Token, nil)
			if r.Status != 200 || len(r.JSON()["items"].([]any)) != 1000 {
				t.Fatalf("changes since %d: %d", since, r.Status)
			}
		})
		checkBudget(t, "status changes page of 1,000", median, worst, budgetChanges)
	})

	t.Run("SV-SIZE-02 TestSizing_StatusByIds: with 120,000 status records a lookup of 100 ids answers within 20 ms [REQ-08][REQ-17]", func(t *testing.T) {
		median, worst := timeRuns(t, func(i int) {
			ids := make([]string, 100)
			for k := range ids {
				ids[k] = fmt.Sprintf("sizing-%06d", 1+(k*1193+(i+1)*31337)%sizingPlaces)
			}
			r := h.Do("GET", "/v1/status?ids="+strings.Join(ids, ","), anon.Token, nil)
			if r.Status != 200 || len(r.JSON()["status"].([]any)) != 100 {
				t.Fatalf("by ids: %d %s", r.Status, r.Raw[:min(len(r.Raw), 200)])
			}
		})
		checkBudget(t, "status lookup of 100 ids", median, worst, budgetByIDs)
	})

	t.Run("SV-SIZE-03 TestSizing_ReviewQueue: with 5,000 reports pending at places among 120,000 the queue answers within its budget, as JSON and as the page [REQ-10][REQ-17]", func(t *testing.T) {
		median, worst := timeRuns(t, func(int) {
			r := h.Do("GET", "/v1/review/queue?limit=50", rv.Token, nil)
			if r.Status != 200 || len(r.JSON()["items"].([]any)) != 50 {
				t.Fatalf("queue: %d", r.Status)
			}
		})
		checkBudget(t, "review queue (E22, 50 of the 300 window)", median, worst, budgetQueue)
		c := reviewSession(t, h, owner)
		median, worst = timeRuns(t, func(int) {
			if r := h.Do("GET", "/review", "", nil, cookie(c)); r.Status != 200 {
				t.Fatalf("page: %d", r.Status)
			}
		})
		checkBudget(t, "review queue page", median, worst, budgetQueue)
	})

	t.Run("SV-SIZE-04 TestSizing_NoLockedErrors: 50 requests at once, half of them writing reports, all answered with no database-is-locked error [REQ-08][REQ-17]", func(t *testing.T) {
		writers := make([]testutil.Device, concurrent/2)
		for i := range writers {
			writers[i] = rkAccount(h, fmt.Sprintf("writer%d@example.org", i))
		}
		reports := make([]rep, len(writers))
		for i := range reports {
			reports[i] = rkRep(fmt.Sprintf("sizing-%06d", 1+i*4000), "plaques")
		}
		statuses := make([]int, concurrent)
		var wg sync.WaitGroup
		gate := make(chan struct{})
		for i := 0; i < concurrent; i++ {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				var req *http.Request
				if i%2 == 0 {
					req = httptest.NewRequest("POST", "/v1/reports", strings.NewReader(rkJSON(reports[i/2])))
					req.Header.Set("Content-Type", "application/json")
					req.Header.Set("Authorization", "Bearer "+writers[i/2].Token)
				} else {
					req = httptest.NewRequest("GET", "/v1/status/changes?limit=1000&since="+strconv.Itoa(i*1000), nil)
					req.Header.Set("Authorization", "Bearer "+anon.Token)
				}
				req.RemoteAddr = fmt.Sprintf("192.0.2.%d:4000", 1+i)
				rec := httptest.NewRecorder()
				<-gate
				h.Server.Handler().ServeHTTP(rec, req)
				statuses[i] = rec.Code
			}(i)
		}
		s := time.Now()
		close(gate)
		wg.Wait()
		took := time.Since(s)
		for i, st := range statuses {
			want := 200
			if i%2 == 0 {
				want = 201
			}
			if st != want {
				t.Errorf("request %d: %d, want %d", i, st, want)
			}
		}
		if strings.Contains(strings.ToLower(h.Logs.String()), "locked") || strings.Contains(h.Logs.String(), "SQLITE_BUSY") {
			t.Fatal("the log shows a locked database")
		}
		t.Logf("sizing: %d requests at once (%d report writes, %d changes pages of 1,000) all answered in %v", concurrent, concurrent/2, concurrent/2, took.Round(time.Millisecond))
	})

	t.Run("SV-SIZE-05 TestSizing_MemoryUnderLoad: resident memory after the load and the requests stays under 150 MB [REQ-17]", func(t *testing.T) {
		runtime.GC()
		rss, how := residentBytes()
		var m runtime.MemStats
		runtime.ReadMemStats(&m)
		t.Logf("sizing: resident %d MB (%s), Go heap in use %d MB; budget %d MB (held: %v)", rss>>20, how, m.HeapInuse>>20, budgetResident>>20, !raceOn)
		if !raceOn && rss > budgetResident {
			t.Errorf("resident %d MB over %d MB", rss>>20, budgetResident>>20)
		}
	})
}
