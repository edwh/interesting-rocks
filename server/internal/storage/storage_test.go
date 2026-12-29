package storage

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/mail"
	"interestingrocks/internal/store"
)

var start = time.Date(2026, 12, 29, 10, 0, 0, 0, time.UTC)

func watcher(t *testing.T, uses *[]Use) (*Watcher, *mail.Fake, *store.DB) {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "x.db"), store.Options{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	f := mail.NewFake()
	return &Watcher{DB: db, Mail: f, To: func() []string { return []string{"owner@example.org"} }, Link: "https://rocks.example.org/review",
		Uses: func(context.Context) ([]Use, error) { return *uses, nil }}, f, db
}

func disk(percent int64) Use {
	return Use{Key: "disk:/x", Kind: "disk", Where: "/x", Used: percent << 30, Total: 100 << 30, Floor: 1 << 30}
}

func TestStorageAlert(t *testing.T) {
	ctx := context.Background()
	t.Run("SV-STORAGE-01 an email at 80 per cent, at 90 and when space runs out, each once until it is due again, and none below", func(t *testing.T) {
		uses := []Use{disk(79)}
		w, f, _ := watcher(t, &uses)
		now := start
		for _, st := range []struct {
			percent int64
			after   time.Duration
			sent    int // emails in all after this check
			say     string
		}{
			{79, 0, 0, ""}, {80, time.Hour, 1, "80%"}, {80, time.Hour, 1, ""}, {79, time.Hour, 1, ""}, {80, time.Hour, 1, ""}, // to and fro across the line
			{85, 7 * 24 * time.Hour, 2, "85%"}, {90, time.Minute, 3, "90%"}, {91, time.Hour, 3, ""}, {91, 24 * time.Hour, 4, "91%"},
			{99, time.Minute, 4, ""}, {100, time.Minute, 5, "100%"}, {50, time.Hour, 5, ""}, {81, time.Hour, 6, "81%"},
		} {
			now = now.Add(st.after)
			uses = []Use{disk(st.percent)}
			if err := w.Check(ctx, now); err != nil {
				t.Fatal(err)
			}
			if f.Count() != st.sent {
				t.Fatalf("at %d%%: %d emails, want %d", st.percent, f.Count(), st.sent)
			}
			if m := f.All(); st.say != "" && !strings.Contains(m[len(m)-1].Subject, st.say) {
				t.Fatalf("subject %q", m[len(m)-1].Subject)
			}
		}
	})
	t.Run("SV-STORAGE-02 an alert about one thing never holds back one about another", func(t *testing.T) {
		uses := []Use{disk(85), {Key: "photos", Kind: "photos", Used: 10, Total: 100}}
		w, f, _ := watcher(t, &uses)
		w.Check(ctx, start)
		uses = []Use{disk(85), {Key: "photos", Kind: "photos", Used: 95, Total: 100}, {Key: "files:/x", Kind: "files", Used: 95, Total: 100}}
		w.Check(ctx, start.Add(time.Minute))
		m := f.All()
		if len(m) != 3 || !strings.Contains(m[1].Subject, "photos") || !strings.Contains(m[2].Subject, "files") {
			t.Fatalf("%d emails", len(m))
		}
	})
	t.Run("SV-STORAGE-03 an email that fails is tried again at the next check, a restart does not repeat one, and a database that cannot be written stops neither the email nor the count of it", func(t *testing.T) {
		uses := []Use{disk(85)}
		w, f, db := watcher(t, &uses)
		f.SetError(errors.New("no"))
		if w.Check(ctx, start) == nil {
			t.Fatal("no error")
		}
		f.SetError(nil)
		w.Check(ctx, start.Add(time.Minute))
		w.told = nil // a restart
		w.Check(ctx, start.Add(2*time.Minute))
		if f.Count() != 1 {
			t.Fatalf("%d emails, want 1", f.Count())
		}
		db.W.Close()
		uses = []Use{disk(100)}
		w.Check(ctx, start.Add(3*time.Minute))
		w.Check(ctx, start.Add(4*time.Minute))
		if f.Count() != 2 {
			t.Fatalf("%d emails with no database to write, want 2", f.Count())
		}
	})
	t.Run("SV-STORAGE-04 the email says what, how full, how much is left and what happens next; the test email says it is a test", func(t *testing.T) {
		uses := []Use{disk(85)}
		w, f, _ := watcher(t, &uses)
		w.Check(ctx, start)
		if err := w.Test(ctx); err != nil {
			t.Fatal(err)
		}
		m := f.All()
		for _, want := range []string{"The disk that holds /x is 85% full, with 15 GB left. If it fills up", "https://rocks.example.org/review"} {
			if !strings.Contains(m[0].Text, want) {
				t.Errorf("no %q in\n%s", want, m[0].Text)
			}
		}
		if m[0].Kind != mail.KindStorage || !strings.Contains(m[0].HTML, "85% full") || !strings.Contains(m[1].Subject, "test") || !strings.Contains(m[1].Text, "nothing is wrong") {
			t.Errorf("%q\n%s", m[1].Subject, m[1].Text)
		}
		w.To = func() []string { return nil }
		if w.Test(ctx) == nil {
			t.Error("a test with nobody to tell passed")
		}
	})
}
