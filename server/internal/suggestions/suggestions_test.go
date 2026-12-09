package suggestions

import (
	"context"
	"errors"
	"go/parser"
	"go/token"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/store"
)

var t0 = time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)

// uuid7 makes a canonical lower-case UUIDv7 whose time is ms and whose random part is n.
func uuid7(ms int64, n int) string {
	h := strconv.FormatInt(ms, 16)
	for len(h) < 12 {
		h = "0" + h
	}
	tail := strconv.Itoa(n)
	for len(tail) < 12 {
		tail = "0" + tail
	}
	return h[:8] + "-" + h[8:12] + "-7abc-9def-" + tail
}

func str(s string) *string { return &s }
func boolp(b bool) *bool   { return &b }

func valid(n int) Input {
	return Input{
		ID: str(uuid7(t0.UnixMilli(), n)), Name: str("County sculpture trail register"), URL: str("https://example.org/sculpture-trail"),
		Covers: str("Public sculpture in Devon"), Layer: str("artwork"), Size: str("about 300 records"), Format: str("csv"),
		Licence: str("ogl"), Why: str("Has dated photos and exact positions."), IRunIt: boolp(false), ContactOK: boolp(false),
	}
}

func openDB(t *testing.T) *store.DB {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "rocks.db"), store.Options{Now: func() time.Time { return t0 }})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if _, err := db.W.Exec("INSERT INTO users(id, email, created_at, sync_id) VALUES (1, 'a@example.org', 0, 'AAAAAAAA'), (2, 'b@example.org', 0, 'BBBBBBBB')"); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestValidate(t *testing.T) {
	t.Run("SV-SUG-01 a full valid suggestion is accepted and normalised (trimmed, empty optional text dropped) [REQ-11]", func(t *testing.T) {
		in := valid(1)
		in.Name = str("  County register  ")
		in.Size = str("")
		s, ferr := Validate(in, t0)
		if ferr != nil {
			t.Fatal(ferr)
		}
		if s.Name != "County register" || s.Size != "" || s.URL != "https://example.org/sculpture-trail" || s.Format != "csv" || s.Licence != "ogl" {
			t.Fatalf("%+v", s)
		}
		min := Input{ID: str(uuid7(t0.UnixMilli(), 2)), Name: str("x"), Covers: str("y"), Format: str("unknown"), Licence: str("unknown")}
		if _, ferr := Validate(min, t0); ferr != nil {
			t.Fatalf("the minimal suggestion: %v", ferr)
		}
	})

	t.Run("SV-SUG-02 every field rule of api.md 10.1 is enforced with its field and reason; missing required fields are 400 [REQ-11]", func(t *testing.T) {
		long := func(n int) *string { return str(strings.Repeat("a", n)) }
		cases := []struct {
			name    string
			mod     func(*Input)
			field   string
			missing bool
		}{
			{"no id", func(i *Input) { i.ID = nil }, "id", true},
			{"upper-case id", func(i *Input) { i.ID = str(strings.ToUpper(*i.ID)) }, "id", false},
			{"uuid v4", func(i *Input) { i.ID = str("0193f0c2-7b1e-4c3a-9d4e-5a1b2c3d4e60") }, "id", false},
			{"bad variant", func(i *Input) { i.ID = str(uuid7(t0.UnixMilli(), 1)[:19] + "1def" + uuid7(t0.UnixMilli(), 1)[23:]) }, "id", false},
			{"id before 2026", func(i *Input) { i.ID = str(uuid7(time.Date(2025, 12, 31, 0, 0, 0, 0, time.UTC).UnixMilli(), 1)) }, "id", false},
			{"id over a day ahead", func(i *Input) { i.ID = str(uuid7(t0.Add(25*time.Hour).UnixMilli(), 1)) }, "id", false},
			{"no name", func(i *Input) { i.Name = nil }, "name", true},
			{"blank name", func(i *Input) { i.Name = str("   ") }, "name", false},
			{"name 121", func(i *Input) { i.Name = long(121) }, "name", false},
			{"name with a control character", func(i *Input) { i.Name = str("a\u0007b") }, "name", false},
			{"ftp url", func(i *Input) { i.URL = str("ftp://example.org/x") }, "url", false},
			{"url with userinfo", func(i *Input) { i.URL = str("https://me:pw@example.org/") }, "url", false},
			{"url with no host", func(i *Input) { i.URL = str("https:///path") }, "url", false},
			{"url 301", func(i *Input) { i.URL = str("https://example.org/" + strings.Repeat("a", 281)) }, "url", false},
			{"url not a url", func(i *Input) { i.URL = str("not a url") }, "url", false},
			{"no covers", func(i *Input) { i.Covers = nil }, "covers", true},
			{"covers 201", func(i *Input) { i.Covers = long(201) }, "covers", false},
			{"bad layer", func(i *Input) { i.Layer = str("Art Work") }, "layer", false},
			{"size 61", func(i *Input) { i.Size = long(61) }, "size", false},
			{"no format", func(i *Input) { i.Format = nil }, "format", true},
			{"bad format", func(i *Input) { i.Format = str("xlsx") }, "format", false},
			{"no licence", func(i *Input) { i.Licence = nil }, "licence", true},
			{"bad licence", func(i *Input) { i.Licence = str("gpl") }, "licence", false},
			{"why 501", func(i *Input) { i.Why = long(501) }, "why", false},
		}
		for _, c := range cases {
			in := valid(1)
			c.mod(&in)
			_, ferr := Validate(in, t0)
			if ferr == nil {
				t.Errorf("%s: accepted", c.name)
				continue
			}
			if ferr.Field != c.field || ferr.Missing != c.missing || (!c.missing && ferr.Reason == "") {
				t.Errorf("%s: got %+v, want field %s missing %v", c.name, ferr, c.field, c.missing)
			}
		}
		ok := []func(*Input){
			func(i *Input) { i.Layer = str("new") },
			func(i *Input) {
				i.URL, i.Layer, i.Size, i.Why, i.IRunIt, i.ContactOK = nil, nil, nil, nil, nil, nil
			},
			func(i *Input) { i.Name = long(120); i.Covers = long(200); i.Size = long(60); i.Why = long(500) },
			func(i *Input) { i.URL = str("http://example.org/" + strings.Repeat("a", 281)) },
			func(i *Input) { i.ID = str(uuid7(t0.Add(23*time.Hour).UnixMilli(), 1)) },
		}
		for n, mod := range ok {
			in := valid(1)
			mod(&in)
			if _, ferr := Validate(in, t0); ferr != nil {
				t.Errorf("ok case %d refused: %+v", n, ferr)
			}
		}
		for _, f := range Formats {
			in := valid(1)
			in.Format = str(f)
			if _, ferr := Validate(in, t0); ferr != nil {
				t.Errorf("format %s refused", f)
			}
		}
		for _, l := range Licences {
			in := valid(1)
			in.Licence = str(l)
			if _, ferr := Validate(in, t0); ferr != nil {
				t.Errorf("licence %s refused", l)
			}
		}
	})
}

func TestCreate(t *testing.T) {
	ctx := context.Background()

	t.Run("SV-SUG-03 TestSuggestions_CreateAndReplay: first call creates, the same content again is a replay, different content under the same id is a conflict [REQ-11]", func(t *testing.T) {
		db := openDB(t)
		s, _ := Validate(valid(1), t0)
		res, err := Create(ctx, db, t0, 1, s)
		if err != nil || !res.Created || res.Suggestion.Status != "new" || res.Suggestion.CreatedDay != "2026-12-08" {
			t.Fatalf("%+v %v", res, err)
		}
		res, err = Create(ctx, db, t0.Add(time.Hour), 1, s)
		if err != nil || res.Created || res.Suggestion.ID != s.ID {
			t.Fatalf("replay: %+v %v", res, err)
		}
		s2 := s
		s2.Covers = "Something else"
		if _, err := Create(ctx, db, t0, 1, s2); !errors.Is(err, ErrIDConflict) {
			t.Fatalf("different content: %v", err)
		}
		// The same id from another person is that person's own suggestion.
		if res, err := Create(ctx, db, t0, 2, s2); err != nil || !res.Created {
			t.Fatalf("other account: %+v %v", res, err)
		}
		var n int
		db.R.QueryRow("SELECT count(*) FROM suggestions").Scan(&n)
		if n != 2 {
			t.Fatalf("%d rows", n)
		}
	})

	t.Run("SV-SUG-04 TestSuggestions_Limits: 5 a day per account, counted in the database; the sixth waits until the oldest is a day old; a replay is still answered [REQ-11]", func(t *testing.T) {
		db := openDB(t)
		now := t0
		for i := 0; i < 5; i++ {
			s, _ := Validate(valid(10+i), now)
			if _, err := Create(ctx, db, now, 1, s); err != nil {
				t.Fatalf("%d: %v", i, err)
			}
			now = now.Add(time.Hour)
		}
		s, _ := Validate(valid(20), now)
		_, err := Create(ctx, db, now, 1, s)
		var lim *LimitError
		if !errors.As(err, &lim) || lim.RetryAfterS != int((24*time.Hour - 5*time.Hour).Seconds()) {
			t.Fatalf("sixth in a day: %v", err)
		}
		first, _ := Validate(valid(10), t0)
		if res, err := Create(ctx, db, now, 1, first); err != nil || res.Created {
			t.Fatalf("replay at the limit: %+v %v", res, err)
		}
		if _, err := Create(ctx, db, now, 2, s); err != nil {
			t.Fatalf("another account is not limited: %v", err)
		}
		later := t0.Add(24*time.Hour + time.Second)
		if _, err := Create(ctx, db, later, 1, s); err != nil {
			t.Fatalf("a day later: %v", err)
		}
	})

	t.Run("SV-SUG-05 TestSuggestions_Limits: at most 20 unclosed (new or seen) per account; a decided one frees a place [REQ-11]", func(t *testing.T) {
		db := openDB(t)
		now := t0
		for i := 0; i < 20; i++ {
			s, _ := Validate(valid(100+i), now)
			if _, err := Create(ctx, db, now, 1, s); err != nil {
				t.Fatalf("%d: %v", i, err)
			}
			now = now.Add(5 * time.Hour) // never 5 in one day
		}
		s, _ := Validate(valid(200), now)
		var lim *LimitError
		if _, err := Create(ctx, db, now, 1, s); !errors.As(err, &lim) || lim.RetryAfterS < 1 {
			t.Fatalf("21st unclosed: %v", err)
		}
		db.W.Exec("UPDATE suggestions SET status = 'declined' WHERE seq = (SELECT min(seq) FROM suggestions)")
		if _, err := Create(ctx, db, now, 1, s); err != nil {
			t.Fatalf("after one was declined: %v", err)
		}
	})

	t.Run("SV-SUG-06 List gives the caller's own suggestions only, newest first, at most 50 [REQ-11]", func(t *testing.T) {
		db := openDB(t)
		now := t0
		for i := 0; i < 55; i++ {
			s, _ := Validate(valid(300+i), now)
			s.Name = "S" + strconv.Itoa(i)
			if _, err := db.W.Exec(`INSERT INTO suggestions(id, user_id, name, covers, format, licence, body_hash, created_at, updated_at)
				VALUES (?, 1, ?, 'c', 'csv', 'ogl', x'00', ?, ?)`, s.ID, s.Name, now.Unix(), now.Unix()); err != nil {
				t.Fatal(err)
			}
			now = now.Add(time.Minute)
		}
		other, _ := Validate(valid(999), t0)
		Create(ctx, db, t0, 2, other)
		list, err := List(ctx, db.R, 1)
		if err != nil || len(list) != 50 || list[0].Name != "S54" || list[49].Name != "S5" {
			t.Fatalf("%d %v %+v", len(list), err, list[:1])
		}
		for _, s := range list {
			if s.ID == other.ID {
				t.Fatal("another account's suggestion listed")
			}
		}
	})
}

func TestNoNetwork(t *testing.T) {
	t.Run("SV-SUG-07 TestSuggestions_UrlNeverFetched: the suggestions package imports nothing that can reach the network [REQ-11][REQ-14]", func(t *testing.T) {
		fset := token.NewFileSet()
		files, _ := filepath.Glob("*.go")
		for _, f := range files {
			if strings.HasSuffix(f, "_test.go") {
				continue
			}
			af, err := parser.ParseFile(fset, f, nil, parser.ImportsOnly)
			if err != nil {
				t.Fatal(err)
			}
			for _, imp := range af.Imports {
				p, _ := strconv.Unquote(imp.Path.Value)
				if p == "net" || strings.HasPrefix(p, "net/http") || p == "net/rpc" || p == "net/smtp" || p == "os/exec" {
					t.Errorf("%s imports %s", f, p)
				}
			}
		}
	})
}
