package api_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/export"
	"interestingrocks/internal/testutil"
	"interestingrocks/internal/testutil/fixtures"
)

// Into the map's data, build step 4 of docs/app/design/new-places.md (section 5): the export's places and removed,
// and the round trip through apply-corrections.mjs and build-layers.mjs.

func exportDry(t *testing.T, h *testutil.Harness) []byte {
	t.Helper()
	var out bytes.Buffer
	if _, err := export.Run(t.Context(), h.DB, h.Clock.Now(), export.Options{Site: testutil.PublicURL, DryRun: true}, &out); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func exportTo(t *testing.T, h *testutil.Harness, file string) export.Result {
	t.Helper()
	res, err := export.Run(t.Context(), h.DB, h.Clock.Now(), export.Options{Out: file, Site: testutil.PublicURL}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func TestPlaceExport(t *testing.T) {
	t.Run("SV-PLACE-13 the export: places and removed as section 5.1, version 3; a file with neither is byte-identical to before; no handle, note, fix or account in it [REQ-23][REQ-14]", func(t *testing.T) {
		h, rv := placeReviewHarness(t)
		a := rkAccount(h, alice)
		rep := rkRep("plaques-1201", "plaques").with("details", []any{map[string]any{"field": "name", "text": "Ada plaque"}})
		rkPost(t, h, a, rep, 201)
		q := queueOf(t, h, rv, "")
		decide(t, h, rv, dec(rep.id(), q["items"].([]any)[0].(map[string]any)["part"].(string), "accept"))
		before := exportDry(t, h)

		// Proposals pending, rejected or taken down before any export change nothing in the file.
		proposed(t, h, a, 1, "name", "Harbour wall plaque")
		proposed(t, h, a, 2, "name", "Lifeboat bell", "layer", nil)
		proposed(t, h, a, 3, "name", "Old milestone", "note", "Seen by alice, a private note.")
		proposed(t, h, a, 4, "name", "Taken down early")
		i1, i2, i3, i4 := itemOf(t, h, rv, 1, "pending"), itemOf(t, h, rv, 2, "pending"), itemOf(t, h, rv, 3, "pending"), itemOf(t, h, rv, 4, "pending")
		decidePlace(t, h, rv, map[string]any{"item": i3, "decision": "reject", "reason": "exists"})
		decidePlace(t, h, rv, map[string]any{"item": i4, "decision": "accept"})
		decidePlace(t, h, rv, map[string]any{"item": i4, "decision": "take_down", "reason": "rules"})
		if after := exportDry(t, h); !bytes.Equal(before, after) || !bytes.Contains(before, []byte(`"version": 2`)) || bytes.Contains(before, []byte(`"places"`)) {
			t.Fatalf("a file with no places changed:\n%s\n%s", before, after)
		}

		decidePlace(t, h, rv, map[string]any{"item": i1, "decision": "accept", "about": "Brass plaque left of the harbour steps."})
		h.Clock.Advance(time.Hour)
		decidePlace(t, h, rv, map[string]any{"item": i2, "decision": "accept", "layer": "museums", "name": "Lifeboat bell museum", "lat": 54.124, "lon": -3.235})
		tmp := t.TempDir()
		file := filepath.Join(tmp, "c1.json")
		res := exportTo(t, h, file)
		raw, _ := os.ReadFile(file)
		var f struct {
			Version int              `json:"version"`
			Changes []any            `json:"changes"`
			Places  []map[string]any `json:"places"`
			Removed []any            `json:"removed"`
		}
		if err := json.Unmarshal(raw, &f); err != nil {
			t.Fatal(err)
		}
		if f.Version != 3 || len(f.Changes) != 1 || f.Removed != nil || len(f.Places) != 2 {
			t.Fatalf("file %s", raw)
		}
		want := []map[string]any{
			{"id": "ir-" + placeID(1), "layer": "plaques", "name": "Harbour wall plaque", "ll": []any{54.12345, -3.23456}, "about": "Brass plaque left of the harbour steps.", "added": "2026-12-08"},
			{"id": "ir-" + placeID(2), "layer": "museums", "name": "Lifeboat bell museum", "ll": []any{54.124, -3.235}, "added": "2026-12-08"},
		}
		if !reflect.DeepEqual(f.Places, want) {
			t.Fatalf("places %v", f.Places)
		}
		if !strings.Contains(string(raw), `"changes": [`) || strings.Index(string(raw), `"places"`) < strings.Index(string(raw), `"changes"`) {
			t.Fatalf("key order %s", raw)
		}
		for _, never := range []string{"Seen by alice", "Brass plaque on the harbour wall", alice, "54.12361", "accuracyM", "nearby", "author", "Taken down early", "Old milestone"} {
			if strings.Contains(string(raw), never) {
				t.Errorf("the file holds %q", never)
			}
		}
		if !strings.Contains(res.Summary.String(), "places added 2, places removed 0") {
			t.Errorf("summary %q", res.Summary.String())
		}
		if n := h.SQLInt("SELECT count(*) FROM proposals WHERE exported_in = ?", res.Batch); n != 2 {
			t.Fatalf("%d rows marked", n)
		}
		if _, err := export.Run(t.Context(), h.DB, h.Clock.Now(), export.Options{Out: filepath.Join(tmp, "none.json"), Site: testutil.PublicURL}, nil); !errors.Is(err, export.ErrNothing) {
			t.Fatalf("second export: %v", err)
		}
		// Exported: no undo; the sender's removal releases it and the place stays exported.
		if got := decidePlace(t, h, rv, map[string]any{"item": i1, "decision": "undo"}); got["error"] != "cannot_undo" {
			t.Fatalf("undo after export %v", got)
		}
		if r := h.Do("DELETE", "/v1/places/"+placeID(1), a.Token, nil); r.Str("removed") != "released" {
			t.Fatalf("removal after export %s", r.Raw)
		}

		// Take one down: the next file has it in removed only, version 3, no changes.
		decidePlace(t, h, rv, map[string]any{"item": i2, "decision": "take_down", "reason": "private"})
		file2 := filepath.Join(tmp, "c2.json")
		res2 := exportTo(t, h, file2)
		raw2, _ := os.ReadFile(file2)
		var f2 map[string]any
		json.Unmarshal(raw2, &f2)
		if f2["version"] != 3.0 || len(f2["changes"].([]any)) != 0 || f2["places"] != nil || !reflect.DeepEqual(f2["removed"], []any{map[string]any{"id": "ir-" + placeID(2), "layer": "museums"}}) {
			t.Fatalf("second file %s", raw2)
		}
		if n := h.SQLInt("SELECT count(*) FROM proposals WHERE removed_in = ?", res2.Batch); n != 1 {
			t.Fatal("removed_in not set")
		}
		// --redo writes a batch again from its rows.
		var redo bytes.Buffer
		if _, err := export.Run(t.Context(), h.DB, h.Clock.Now(), export.Options{Site: testutil.PublicURL, DryRun: true, Redo: res.Batch}, &redo); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(redo.String(), `"id": "ir-`+placeID(1)+`"`) || !strings.Contains(redo.String(), `"version": 3`) {
			t.Fatalf("redo %s", redo.String())
		}
	})

	t.Run("SV-PLACE-14 round trip: proposals accepted through the API, exported, applied by apply-corrections.mjs, built by build-layers.mjs: the place is in its layer under its ir- id with the CC0 attribution; an account deleted changes nothing in it; a take-down then removes it [REQ-23][REQ-13]", func(t *testing.T) {
		if _, err := exec.LookPath("node"); err != nil {
			t.Fatal("node is needed for the round trip (it runs scripts/layers/apply-corrections.mjs and scripts/build-layers.mjs)")
		}
		h, rv := placeReviewHarness(t)
		a := rkAccount(h, alice)
		proposed(t, h, a, 1, "name", "Harbour wall plaque")
		proposed(t, h, a, 2, "name", "Lifeboat bell", "layer", nil)
		decidePlace(t, h, rv, map[string]any{"item": itemOf(t, h, rv, 1, "pending"), "decision": "accept", "about": "Brass plaque left of the harbour steps."})
		decidePlace(t, h, rv, map[string]any{"item": itemOf(t, h, rv, 2, "pending"), "decision": "accept", "layer": "writers", "name": "Lifeboat bell"})
		tmp := t.TempDir()
		file := filepath.Join(tmp, "c1.json")
		exportTo(t, h, file)

		var src struct {
			Config  any            `json:"config"`
			Sources map[string]any `json:"sources"`
		}
		fixtures.JSON(t, "reports/export/layer-source.json", &src)
		// The round trip's tree, with its curated layer "trail" under the key of a curated layer of the map, writers,
		// since the reviewer may accept only into a layer of the map.
		for _, l := range src.Config.([]any) {
			if l.(map[string]any)["key"] == "trail" {
				l.(map[string]any)["key"] = "writers"
			}
		}
		src.Sources["writers"] = src.Sources["trail"]
		delete(src.Sources, "trail")
		tree := filepath.Join(tmp, "tree")
		writeJSON(t, filepath.Join(tree, "scripts", "layers.config.json"), src.Config)
		for k, v := range src.Sources {
			writeJSON(t, filepath.Join(tree, "scripts", "work", "layers", k+".json"), v)
		}
		overrides := filepath.Join(tree, "scripts", "layers", "overrides.json")
		appPlaces := filepath.Join(tree, "scripts", "layers", "app-places.json")
		writeJSON(t, overrides, map[string]any{})
		writeJSON(t, appPlaces, map[string]any{})
		os.MkdirAll(filepath.Join(tree, "data", "layers"), 0o755)
		repo := filepath.Dir(filepath.Dir(fixtures.Root(t)))
		apply := filepath.Join(repo, "scripts", "layers", "apply-corrections.mjs")
		build := filepath.Join(repo, "scripts", "build-layers.mjs")
		out := node(t, tree, apply, file, "--write", "--overrides", overrides, "--app-places", appPlaces)
		if !strings.Contains(out, "+ app place ir-"+placeID(1)) || !strings.Contains(out, "+ app place ir-"+placeID(2)) {
			t.Fatalf("apply printed:\n%s", out)
		}
		node(t, tree, build)

		find := func(layer, id string) map[string]any {
			for _, tier := range []string{"1", "2"} {
				b, err := os.ReadFile(filepath.Join(tree, "data", "layers", layer+"-"+tier+".json"))
				if err != nil {
					continue
				}
				var recs []map[string]any
				json.Unmarshal(b, &recs)
				for _, r := range recs {
					if r["id"] == id {
						return r
					}
				}
			}
			return nil
		}
		manifest := func() map[string]map[string]any {
			var m []map[string]any
			b, _ := os.ReadFile(filepath.Join(tree, "data", "layers.json"))
			json.Unmarshal(b, &m)
			out := map[string]map[string]any{}
			for _, l := range m {
				out[l["key"].(string)] = l
			}
			return out
		}
		p1 := find("plaques", "ir-"+placeID(1))
		if p1 == nil || p1["name"] != "Harbour wall plaque" || p1["about"] != "Brass plaque left of the harbour steps." || p1["tier"] != 2.0 ||
			!reflect.DeepEqual(p1["ll"], []any{54.12345, -3.23456}) {
			t.Fatalf("the plaque in the built data: %v", p1)
		}
		if p2 := find("writers", "ir-"+placeID(2)); p2 == nil || p2["tier"] != 1.0 {
			t.Fatalf("the curated layer's place: %v", p2)
		}
		m := manifest()
		for _, k := range []string{"plaques", "writers"} {
			if attr, _ := m[k]["attribution"].(string); !strings.HasSuffix(attr, "Places added through Interesting Rocks (CC0).") {
				t.Errorf("%s attribution %q", k, attr)
			}
		}
		built1, _ := os.ReadFile(filepath.Join(tree, "data", "layers", "plaques-2.json"))

		// The account deleted: nothing in the data changes (the places are released, already exported).
		h.Do("POST", "/v1/me/deletion", a.Token, nil)
		code, _ := deletionMail(t, h)
		if r := h.Do("POST", "/v1/me/delete", a.Token, map[string]string{"code": code}); r.Status != 200 {
			t.Fatalf("delete %d", r.Status)
		}
		if _, err := export.Run(t.Context(), h.DB, h.Clock.Now(), export.Options{Out: filepath.Join(tmp, "none.json"), Site: testutil.PublicURL}, nil); !errors.Is(err, export.ErrNothing) {
			t.Fatalf("an export after the deletion: %v", err)
		}
		node(t, tree, apply, file, "--write", "--overrides", overrides, "--app-places", appPlaces)
		node(t, tree, build)
		if built2, _ := os.ReadFile(filepath.Join(tree, "data", "layers", "plaques-2.json")); !bytes.Equal(built1, built2) {
			t.Fatalf("the data changed after the deletion:\n%s\n%s", built1, built2)
		}

		// A take-down: the next export removes it, apply deletes it, the build leaves it out.
		decidePlace(t, h, rv, map[string]any{"item": itemOf(t, h, rv, 1, "accepted"), "decision": "take_down", "reason": "private"})
		file2 := filepath.Join(tmp, "c2.json")
		exportTo(t, h, file2)
		if out := node(t, tree, apply, file2, "--write", "--overrides", overrides, "--app-places", appPlaces); !strings.Contains(out, "- app place ir-"+placeID(1)+": removed") {
			t.Fatalf("apply printed:\n%s", out)
		}
		node(t, tree, build)
		if p := find("plaques", "ir-"+placeID(1)); p != nil {
			t.Fatalf("taken down but still built: %v", p)
		}
		if find("writers", "ir-"+placeID(2)) == nil {
			t.Fatal("the other place went too")
		}
	})
}
