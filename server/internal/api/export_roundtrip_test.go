package api_test

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"interestingrocks/internal/export"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

func writeJSON(t *testing.T, path string, v any) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o644); err != nil {
		t.Fatal(err)
	}
}

func node(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("node", args...)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("node %s: %v\n%s", strings.Join(args, " "), err, out)
	}
	return string(out)
}

func TestExport_RoundTripThroughApplyCorrectionsAndBuild(t *testing.T) {
	t.Run("SV-EXP-20 TestExport_RoundTripThroughApplyCorrectionsAndBuild: reports in, review decisions, export, apply-corrections with --overrides on a copy, the build; again changes nothing [REQ-10] [REQ-08]", func(t *testing.T) {
		if _, err := exec.LookPath("node"); err != nil {
			t.Fatal("node is needed for the round trip (it runs scripts/layers/apply-corrections.mjs and scripts/build-layers.mjs)")
		}
		var fx struct {
			Reviewer string `json:"reviewer"`
			Reports  []struct {
				Account string          `json:"account"`
				Report  json.RawMessage `json:"report"`
			} `json:"reports"`
			Decisions []map[string]any `json:"decisions"`
		}
		fixtures.JSON(t, "reports/export/accepted.json", &fx)
		h := testutil.New(t, testutil.Unlimited(), testutil.WithEnv(map[string]string{"REVIEWER_EMAILS": fx.Reviewer}))
		if got := h.Clock.Now().Format("2006-01-02T15:04:05Z"); got != "2026-12-08T10:15:00Z" {
			t.Fatalf("clock %s", got)
		}
		rv := rkAccount(h, fx.Reviewer)
		devices := map[string]testutil.Device{}
		for _, r := range fx.Reports {
			d, ok := devices[r.Account]
			if !ok {
				d = rkAccount(h, r.Account)
				devices[r.Account] = d
			}
			if res := h.Do("POST", "/v1/reports", d.Token, []byte(r.Report)); res.Status != 201 {
				t.Fatalf("report: %d %s", res.Status, res.Raw)
			}
		}
		var ds []any
		var want []string
		for _, d := range fx.Decisions {
			want = append(want, d["part"].(string)+"="+d["expect"].(string))
			delete(d, "expect")
			ds = append(ds, d)
		}
		res := h.Do("POST", "/v1/review/decisions", rv.Token, map[string]any{"decisions": ds})
		var got []string
		for _, x := range res.JSON()["results"].([]any) {
			m := x.(map[string]any)
			got = append(got, m["part"].(string)+"="+rkStr(m["review"])+rkStr(m["error"]))
		}
		if strings.Join(got, ",") != strings.Join(want, ",") {
			t.Fatalf("decisions %v, want %v", got, want)
		}

		// 3. Export: byte for byte.
		tmp := t.TempDir()
		file := filepath.Join(tmp, "corrections.json")
		if _, err := export.Run(t.Context(), h.DB, h.Clock.Now(), export.Options{Out: file, Site: testutil.PublicURL}, nil); err != nil {
			t.Fatal(err)
		}
		gotFile, _ := os.ReadFile(file)
		if wantFile := fixtures.Read(t, "reports/export/corrections.expected.json"); string(gotFile) != string(wantFile) {
			t.Fatalf("corrections file:\n%s\nwant:\n%s", gotFile, wantFile)
		}

		// 4. apply-corrections on a copy of a minimal tree.
		var src struct {
			Config  any            `json:"config"`
			Sources map[string]any `json:"sources"`
		}
		fixtures.JSON(t, "reports/export/layer-source.json", &src)
		tree := filepath.Join(tmp, "tree")
		writeJSON(t, filepath.Join(tree, "scripts", "layers.config.json"), src.Config)
		for k, v := range src.Sources {
			writeJSON(t, filepath.Join(tree, "scripts", "work", "layers", k+".json"), v)
		}
		overrides := filepath.Join(tree, "scripts", "layers", "overrides.json")
		writeJSON(t, overrides, map[string]any{})
		if err := os.MkdirAll(filepath.Join(tree, "data", "layers"), 0o755); err != nil {
			t.Fatal(err)
		}
		repo := filepath.Dir(filepath.Dir(fixtures.Root(t)))
		apply := filepath.Join(repo, "scripts", "layers", "apply-corrections.mjs")
		// The layers are built first, as the operator does (handover.md): apply-corrections finds each record by its id
		// there, checks a src and a move against it, and skips a move of a place it cannot find (decision I-80).
		node(t, tree, filepath.Join(repo, "scripts", "build-layers.mjs"))
		node(t, tree, apply, file, "--write", "--publish-notes", "--overrides", overrides)
		var gotO, wantO any
		raw, _ := os.ReadFile(overrides)
		json.Unmarshal(raw, &gotO)
		fixtures.JSON(t, "reports/export/overrides.expected.json", &wantO)
		if !reflect.DeepEqual(gotO, wantO) {
			t.Fatalf("overrides:\n%s", raw)
		}

		// 5. The build reads the overrides.
		node(t, tree, filepath.Join(repo, "scripts", "build-layers.mjs"))
		var built struct {
			Files map[string]any `json:"files"`
		}
		fixtures.JSON(t, "reports/export/built.expected.json", &built)
		entries, _ := os.ReadDir(filepath.Join(tree, "data", "layers"))
		if len(entries) != len(built.Files) {
			t.Fatalf("%d built files, want %d", len(entries), len(built.Files))
		}
		for name, want := range built.Files {
			var gotB any
			b, err := os.ReadFile(filepath.Join(tree, "data", "layers", name))
			if err != nil {
				t.Fatal(err)
			}
			json.Unmarshal(b, &gotB)
			if !reflect.DeepEqual(gotB, want) {
				t.Errorf("%s:\n%s", name, b)
			}
		}

		// 6. The export again: nothing new, no file.
		again := filepath.Join(tmp, "again.json")
		if _, err := export.Run(t.Context(), h.DB, h.Clock.Now(), export.Options{Out: again, Site: testutil.PublicURL}, nil); !errors.Is(err, export.ErrNothing) {
			t.Fatalf("second export: %v", err)
		}
		if _, err := os.Stat(again); err == nil {
			t.Fatal("the second export wrote a file")
		}

		// 7. apply-corrections a second time: the overrides do not change.
		node(t, tree, apply, file, "--write", "--publish-notes", "--overrides", overrides)
		if raw2, _ := os.ReadFile(overrides); string(raw2) != string(raw) {
			t.Fatalf("second apply changed the overrides:\n%s", raw2)
		}
	})
}

func rkStr(v any) string {
	s, _ := v.(string)
	return s
}
