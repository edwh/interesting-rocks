package api_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/mail"
	"interestingrocks/internal/notice"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/webtext"
)

// The review notice (design server.md 8.6, decision I-40): an email to every reviewer when something new waits
// for review, no more than once an hour, and none when nothing new has come in.

const second = "second@example.org"

// noticeHarness is a server with two reviewers (the owner signed in, so a review session exists) and the notice on.
func noticeHarness(t *testing.T, opts ...testutil.Option) (*testutil.Harness, testutil.Device) {
	t.Helper()
	return reviewHarness(t, append([]testutil.Option{testutil.WithEnv(map[string]string{"REVIEWER_EMAILS": owner + "," + second})}, opts...)...)
}

// notices are the review notices the fake mailer has received.
func notices(h *testutil.Harness) []mail.Message {
	var out []mail.Message
	for _, m := range h.Mail.All() {
		if m.Kind == mail.KindNotice {
			out = append(out, m)
		}
	}
	return out
}

// check runs one check of the review notice at the fake clock's time.
func check(t *testing.T, h *testutil.Harness) {
	t.Helper()
	if err := h.Server.ReviewNotice(context.Background()); err != nil {
		t.Fatalf("review notice: %v", err)
	}
}

// wantNotices fails unless n notices have been sent in all.
func wantNotices(t *testing.T, h *testutil.Harness, n int, when string) {
	t.Helper()
	if got := len(notices(h)); got != n {
		t.Fatalf("%s: %d notices in all, want %d", when, got, n)
	}
}

// intro is what a notice says about the counts, in the catalogue's words.
func intro(newItems, newSugg, items, sugg int) string {
	return mail.ReviewNotice("x@example.org", "https://x.example/review", mail.NoticeCounts{NewItems: newItems, NewSuggestions: newSugg, Items: items, Suggestions: sugg}).Text
}

func noteRep(place string) rep {
	return rkRep(place, "plaques").with("note", "Moss on the lower half.")
}

func TestReviewNotice(t *testing.T) {
	t.Run("SV-NOTICE-01 a new pending part brings one notice to each reviewer at the next check: the counts, the link to the review page, the kind of its own in the mail log [REQ-10]", func(t *testing.T) {
		h, _ := noticeHarness(t)
		check(t, h)
		wantNotices(t, h, 0, "an empty queue")
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		check(t, h)
		got := notices(h)
		if len(got) != 2 || got[0].To == got[1].To || (got[0].To != owner && got[0].To != second) || (got[1].To != owner && got[1].To != second) {
			t.Fatalf("notices %+v", got)
		}
		for _, m := range got {
			if m.Subject != webtext.Plural("mail.notice.subject", 1) || !strings.Contains(m.Text, strings.Split(intro(1, 0, 1, 0), "\n\n")[2]) {
				t.Errorf("notice to %s:\n%s\n%s", m.To, m.Subject, m.Text)
			}
			if !strings.Contains(m.Text, "\n"+testutil.PublicURL+"/review/session?t=") {
				t.Errorf("no sign-in link of its own (decision I-93):\n%s", m.Text)
			}
		}
		if n := h.SQLInt(`SELECT count(*) FROM mail_log WHERE kind = 'review_notice'`); n != 2 {
			t.Fatalf("%d mail_log rows of kind review_notice, want one per reviewer", n)
		}
		check(t, h)
		wantNotices(t, h, 2, "a second check at once")
	})

	t.Run("SV-NOTICE-02 the running server checks once a minute on the injected clock, so the first new part after a quiet hour is told within a minute; it stops when the server stops [REQ-10]", func(t *testing.T) {
		wait, timers := fakeWait()
		h, _ := noticeHarness(t, testutil.WithWait(wait))
		a := rkAccount(h, "alice@example.org")
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		go func() { h.Server.RunReviewNotice(ctx); close(done) }()
		tm := nextTimer(t, timers)
		for i := 0; i < 3; i++ {
			if tm.d != notice.CheckEvery || notice.CheckEvery != time.Minute {
				t.Fatalf("wait %v, want a minute", tm.d)
			}
			h.Clock.Advance(tm.d)
			tm.ch <- h.Clock.Now()
			tm = nextTimer(t, timers)
		}
		wantNotices(t, h, 0, "quiet")
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		h.Clock.Advance(tm.d)
		tm.ch <- h.Clock.Now()
		tm = nextTimer(t, timers)
		wantNotices(t, h, 2, "one minute after the part came in")
		cancel()
		select {
		case tm.ch <- h.Clock.Now():
		default:
		}
		<-done
	})

	t.Run("SV-NOTICE-03 a second part ten minutes after a notice brings none until the hour is up, then one notice that counts it as new and both in all [REQ-10]", func(t *testing.T) {
		h, _ := noticeHarness(t)
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		check(t, h)
		wantNotices(t, h, 2, "the first part")
		start := h.Clock.Now()
		h.Clock.Advance(10 * time.Minute)
		rkPost(t, h, a, noteRep("plaques-1202"), 201)
		for h.Clock.Now().Before(start.Add(59*time.Minute + 59*time.Second)) {
			check(t, h)
			h.Clock.Advance(time.Minute)
		}
		wantNotices(t, h, 2, "within the hour")
		h.Clock.Set(start.Add(time.Hour))
		check(t, h)
		got := notices(h)
		wantNotices(t, h, 4, "at the hour")
		if m := got[3]; m.Subject != webtext.Plural("mail.notice.subject", 1) || !strings.Contains(m.Text, strings.Split(intro(1, 0, 2, 0), "\n\n")[2]) {
			t.Fatalf("the second notice:\n%s\n%s", m.Subject, m.Text)
		}
	})

	t.Run("SV-NOTICE-04 nothing new brings no notice, however long the queue waits: it is not an hourly reminder [REQ-10]", func(t *testing.T) {
		h, _ := noticeHarness(t)
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		rkPost(t, h, a, noteRep("plaques-1202"), 201)
		check(t, h)
		wantNotices(t, h, 2, "the parts came in")
		for i := 0; i < 48; i++ {
			h.Clock.Advance(time.Hour)
			check(t, h)
		}
		wantNotices(t, h, 2, "two days later with two parts still waiting")
	})

	t.Run("SV-NOTICE-05 a sandbox account's report and a muted account's report bring no notice: the review queue's own rule decides what counts [REQ-10]", func(t *testing.T) {
		const store = "store-reviewer-account-01@review.invalid"
		h, rv := noticeHarness(t, testutil.WithEnv(map[string]string{"REVIEW_EMAIL": store}))
		s := h.NewDevice()
		h.Do("POST", "/v1/auth/start", s.Token, map[string]string{"email": store})
		rkPost(t, h, s, noteRep("plaques-1201"), 201)
		check(t, h)
		wantNotices(t, h, 0, "a sandbox report")
		m := rkAccount(h, "mallory@example.org")
		rkPost(t, h, m, noteRep("plaques-1202"), 201)
		author := queueOf(t, h, rv, "")["items"].([]any)[0].(map[string]any)["author"]
		if res := h.Do("POST", "/v1/review/mute", rv.Token, map[string]any{"author": author}); res.Status != 200 {
			t.Fatalf("mute %d %s", res.Status, res.Raw)
		}
		check(t, h)
		wantNotices(t, h, 0, "a muted account's report")
		rkPost(t, h, m, noteRep("plaques-1203"), 201)
		check(t, h)
		wantNotices(t, h, 0, "a muted account's later report")
	})

	t.Run("SV-NOTICE-06 a part withdrawn before the send is not counted: alone it leaves nothing to send, beside another it is left out of the counts [REQ-10]", func(t *testing.T) {
		h, _ := noticeHarness(t)
		a := rkAccount(h, "alice@example.org")
		r1 := noteRep("plaques-1201")
		rkPost(t, h, a, r1, 201)
		h.Do("DELETE", "/v1/reports/"+r1.id(), a.Token, nil)
		check(t, h)
		wantNotices(t, h, 0, "the only part was withdrawn")
		r2, r3 := noteRep("plaques-1202"), noteRep("plaques-1203")
		rkPost(t, h, a, r2, 201)
		rkPost(t, h, a, r3, 201)
		h.Do("DELETE", "/v1/reports/"+r3.id(), a.Token, nil)
		check(t, h)
		got := notices(h)
		wantNotices(t, h, 2, "one part left")
		if got[0].Subject != webtext.Plural("mail.notice.subject", 1) || !strings.Contains(got[0].Text, strings.Split(intro(1, 0, 1, 0), "\n\n")[2]) {
			t.Fatalf("counts:\n%s\n%s", got[0].Subject, got[0].Text)
		}
	})

	t.Run("SV-NOTICE-07 a new data-source suggestion brings one notice that names it as a suggestion; report items and suggestions are counted apart [REQ-10][REQ-11]", func(t *testing.T) {
		h, _ := noticeHarness(t)
		a := rkAccount(h, "alice@example.org")
		sendSuggestion(t, h, a, 1)
		check(t, h)
		got := notices(h)
		wantNotices(t, h, 2, "a suggestion")
		if got[0].Subject != webtext.Plural("mail.notice.subject", 1) || !strings.Contains(got[0].Text, strings.Split(intro(0, 1, 0, 1), "\n\n")[2]) {
			t.Fatalf("suggestion notice:\n%s\n%s", got[0].Subject, got[0].Text)
		}
		h.Clock.Advance(time.Hour)
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		sendSuggestion(t, h, a, 2)
		check(t, h)
		got = notices(h)
		if m := got[len(got)-1]; m.Subject != webtext.Plural("mail.notice.subject", 2) || !strings.Contains(m.Text, strings.Split(intro(1, 1, 1, 2), "\n\n")[2]) {
			t.Fatalf("both kinds:\n%s\n%s", m.Subject, m.Text)
		}
	})

	t.Run("SV-NOTICE-08 the state is in the database: a new server on the same database neither repeats a notice nor loses one that came in before the restart [REQ-10]", func(t *testing.T) {
		h, _ := noticeHarness(t)
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		check(t, h)
		wantNotices(t, h, 2, "before the restart")
		h.Clock.Advance(5 * time.Minute)
		rkPost(t, h, a, noteRep("plaques-1202"), 201)
		h.Restart()
		check(t, h)
		wantNotices(t, h, 2, "at once after the restart")
		h.Clock.Advance(55 * time.Minute)
		h.Restart()
		check(t, h)
		got := notices(h)
		wantNotices(t, h, 4, "an hour after the first, after another restart")
		if !strings.Contains(got[3].Text, strings.Split(intro(1, 0, 2, 0), "\n\n")[2]) {
			t.Fatalf("the part from before the restart was not counted as new:\n%s", got[3].Text)
		}
	})

	t.Run("SV-NOTICE-09 a send that fails is not recorded as sent and is tried again after five minutes, not before [REQ-10]", func(t *testing.T) {
		h, _ := noticeHarness(t, testutil.WithEnv(map[string]string{"REVIEWER_EMAILS": owner}))
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		attempts := func() int64 { return h.SQLInt(`SELECT count(*) FROM mail_log WHERE kind = 'review_notice'`) }
		h.Mail.SetError(errors.New("relay refused"))
		check(t, h)
		if attempts() != 1 || len(notices(h)) != 0 {
			t.Fatalf("attempts %d, notices %d", attempts(), len(notices(h)))
		}
		if n := h.SQLInt(`SELECT count(*) FROM meta WHERE key = 'review_notice_sent'`); n != 0 {
			t.Fatal("a failed send was recorded as sent")
		}
		if !strings.Contains(h.Logs.String(), "review notice not sent") || strings.Contains(h.Logs.String(), owner) {
			t.Fatalf("the failure is not logged, or the log names the address:\n%s", h.Logs.String())
		}
		h.Mail.SetError(nil)
		h.Clock.Advance(4*time.Minute + 59*time.Second)
		check(t, h)
		if attempts() != 1 || len(notices(h)) != 0 {
			t.Fatalf("tried again before five minutes: attempts %d", attempts())
		}
		h.Clock.Advance(time.Second)
		check(t, h)
		if attempts() != 2 || len(notices(h)) != 1 {
			t.Fatalf("not tried again at five minutes: attempts %d, notices %d", attempts(), len(notices(h)))
		}
		if !strings.Contains(notices(h)[0].Text, strings.Split(intro(1, 0, 1, 0), "\n\n")[2]) {
			t.Fatalf("counts after the retry:\n%s", notices(h)[0].Text)
		}
	})

	t.Run("SV-NOTICE-10 the notice holds counts only: no reporter's address or handle, no note text, no place name or position, in the subject or either part [REQ-10][REQ-14]", func(t *testing.T) {
		h, rv := noticeHarness(t)
		const reporter = "zanzibar.quillfeather@example.org"
		const note = "Quillfeather saw a striped quartzite boulder by the gate"
		a := rkAccount(h, reporter)
		r := rkRep("plaques-1201", "plaques").with("note", note, "position", map[string]any{"lat": 51.50741, "lon": -0.12771, "method": "map"},
			"place", map[string]any{"id": "plaques-1201", "layer": "plaques", "name": "Gatepost of Oddington", "pos": []float64{51.5073, -0.1276}})
		rkPost(t, h, a, r, 201)
		sendSuggestion(t, h, a, 1, "name", "Quillfeather county register", "contactOk", true)
		handle := queueOf(t, h, rv, "")["items"].([]any)[0].(map[string]any)["author"].(string)
		check(t, h)
		got := notices(h)
		if len(got) != 2 {
			t.Fatalf("%d notices", len(got))
		}
		for _, m := range got {
			for _, part := range []string{m.Subject, m.Text, m.HTML} {
				for _, secret := range []string{reporter, "zanzibar", "Quillfeather", note, handle, "Oddington", "plaques-1201", "51.507", "-0.127", "Moss"} {
					if strings.Contains(strings.ToLower(part), strings.ToLower(secret)) {
						t.Errorf("the notice to %s holds %q", m.To, secret)
					}
				}
			}
		}
		if strings.Contains(h.Logs.String(), reporter) || strings.Contains(h.Logs.String(), owner) {
			t.Error("the log names an address")
		}
	})

	t.Run("SV-NOTICE-11 the mail ceiling: a notice must fit in the part of the hourly ceiling that sign-in mail may not use, so it never starves sign-in; held back it waits like a failed send; sent it is recorded under its own kind [REQ-10][REQ-07]", func(t *testing.T) {
		// 10 an hour, sign-in may use 8: everything else has 2.
		h, _ := noticeHarness(t, testutil.WithEnv(map[string]string{"RATE_MAIL_PER_HOUR": "10", "RATE_MAIL_SIGNIN_SHARE": "80"}))
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		h.MustExec(`INSERT INTO mail_log(at, kind) VALUES (?, 'deletion')`, h.Clock.Now().Unix())
		check(t, h)
		wantNotices(t, h, 0, "two reviewers and room for one")
		if n := h.SQLInt(`SELECT count(*) FROM mail_log WHERE kind = 'review_notice'`); n != 0 {
			t.Fatalf("a held-back notice was logged as sent: %d", n)
		}
		if !strings.Contains(h.Logs.String(), "review notice held back by the mail ceiling") {
			t.Fatalf("no line about the ceiling:\n%s", h.Logs.String())
		}
		// Sign-in still has its whole share.
		rkAccount(h, "bob@example.org")
		// The deletion mail leaves the hour; at the next allowed try the notice fits, and not before.
		h.Clock.Advance(4 * time.Minute)
		h.MustExec(`DELETE FROM mail_log WHERE kind = 'deletion'`)
		check(t, h)
		wantNotices(t, h, 0, "four minutes after being held back")
		h.Clock.Advance(time.Minute)
		check(t, h)
		wantNotices(t, h, 2, "five minutes after being held back")
		if n := h.SQLInt(`SELECT count(*) FROM mail_log WHERE kind = 'review_notice'`); n != 2 {
			t.Fatalf("%d review_notice rows", n)
		}
		// Notices never take sign-in's share: with every other slot used, sign-in mail still goes.
		h.Clock.Advance(2 * time.Hour)
		h.MustExec(`INSERT INTO mail_log(at, kind) VALUES (?, 'review_notice'), (?, 'review_notice')`, h.Clock.Now().Unix(), h.Clock.Now().Unix())
		rkAccount(h, "carol@example.org")
		rkPost(t, h, a, noteRep("plaques-1202"), 201)
		check(t, h)
		wantNotices(t, h, 2, "no room left outside sign-in's share")
	})

	t.Run("SV-NOTICE-12 the setting: 0 sends nothing and runs no check; 90 waits 90 minutes between notices; the default 60 an hour [REQ-10]", func(t *testing.T) {
		h, _ := noticeHarness(t, testutil.WithEnv(map[string]string{"REVIEW_NOTICE_MINUTES": "0"}))
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		check(t, h)
		wantNotices(t, h, 0, "notices off")
		ran := make(chan struct{})
		go func() { h.Server.RunReviewNotice(context.Background()); close(ran) }()
		select {
		case <-ran:
		case <-time.After(10 * time.Second):
			t.Fatal("with notices off the loop did not return at once")
		}

		h, _ = noticeHarness(t, testutil.WithEnv(map[string]string{"REVIEW_NOTICE_MINUTES": "90"}))
		a = rkAccount(h, "alice@example.org")
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		check(t, h)
		start := h.Clock.Now()
		rkPost(t, h, a, noteRep("plaques-1202"), 201)
		h.Clock.Set(start.Add(89 * time.Minute))
		check(t, h)
		wantNotices(t, h, 2, "89 minutes with 90 set")
		h.Clock.Set(start.Add(90 * time.Minute))
		check(t, h)
		wantNotices(t, h, 4, "90 minutes with 90 set")
		if h.Cfg.ReviewNoticeMinutes != 90 {
			t.Fatal("setting not read")
		}
	})

	t.Run("SV-NOTICE-13 the first run after an upgrade: with no notice state, what already waits is told once, as new; an empty queue gets nothing, and nobody is mailed about nothing [REQ-10]", func(t *testing.T) {
		h, _ := noticeHarness(t)
		check(t, h)
		wantNotices(t, h, 0, "empty queue, no state")
		if n := h.SQLInt(`SELECT count(*) FROM meta WHERE key LIKE 'review_notice%'`); n != 0 {
			t.Fatalf("state written although nothing was sent: %d rows", n)
		}
		h2, _ := noticeHarness(t, testutil.WithEnv(map[string]string{"REVIEW_NOTICE_MINUTES": "0"}))
		a := rkAccount(h2, "alice@example.org")
		rkPost(t, h2, a, noteRep("plaques-1201"), 201)
		rkPost(t, h2, a, noteRep("plaques-1202"), 201)
		sendSuggestion(t, h2, a, 1)
		// The upgrade: the same database, a server with the notice on.
		h2.Cfg.ReviewNoticeMinutes = 60
		h2.Restart()
		check(t, h2)
		got := notices(h2)
		wantNotices(t, h2, 2, "the first check after the upgrade")
		if got[0].Subject != webtext.Plural("mail.notice.subject", 3) || !strings.Contains(got[0].Text, strings.Split(intro(2, 1, 2, 1), "\n\n")[2]) {
			t.Fatalf("the backlog notice:\n%s\n%s", got[0].Subject, got[0].Text)
		}
		h2.Clock.Advance(2 * time.Hour)
		check(t, h2)
		wantNotices(t, h2, 2, "the backlog is told once")
	})

	t.Run("SV-NOTICE-14 with no reviewer address, or with no mailer, nothing is sent and the loop does not run [REQ-10]", func(t *testing.T) {
		h := testutil.New(t)
		a := rkAccount(h, "alice@example.org")
		rkPost(t, h, a, noteRep("plaques-1201"), 201)
		check(t, h)
		wantNotices(t, h, 0, "no reviewers")
		h = testutil.New(t, testutil.WithEnv(map[string]string{"REVIEWER_EMAILS": owner}), testutil.WithMailer(mail.Unconfigured()))
		ran := make(chan struct{})
		go func() { h.Server.RunReviewNotice(context.Background()); close(ran) }()
		select {
		case <-ran:
		case <-time.After(10 * time.Second):
			t.Fatal("with no mailer the loop did not return at once")
		}
		if !strings.Contains(h.Logs.String(), "review notices off") {
			t.Fatalf("no line saying why:\n%s", h.Logs.String())
		}
	})
}
