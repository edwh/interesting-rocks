package api_test

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/export"
	"interestingrocks/internal/places"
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
	t.Run("SV-PLACE-13 places are published by places-current and places-published, never by the export: the export holds the corrections only; current lists accepted places with the owner's values and nothing of the sender; published marks exactly the list; a take-down leaves current and the next list removes it [REQ-23][REQ-14]", func(t *testing.T) {
		h, rv := placeReviewHarness(t)
		a := rkAccount(h, alice)
		rep := rkRep("plaques-1201", "plaques").with("details", []any{map[string]any{"field": "name", "text": "Ada plaque"}})
		rkPost(t, h, a, rep, 201)
		q := queueOf(t, h, rv, "")
		decide(t, h, rv, dec(rep.id(), q["items"].([]any)[0].(map[string]any)["part"].(string), "accept"))

		proposed(t, h, a, 1, "name", "Harbour wall plaque")
		proposed(t, h, a, 2, "name", "Lifeboat bell", "layer", nil)
		proposed(t, h, a, 3, "name", "Old milestone", "note", "Seen by alice, a private note.")
		proposed(t, h, a, 4, "name", "Taken down early")
		i1, i2, i3, i4 := itemOf(t, h, rv, 1, "pending"), itemOf(t, h, rv, 2, "pending"), itemOf(t, h, rv, 3, "pending"), itemOf(t, h, rv, 4, "pending")
		decidePlace(t, h, rv, map[string]any{"item": i3, "decision": "reject", "reason": "exists"})
		decidePlace(t, h, rv, map[string]any{"item": i4, "decision": "accept"})
		decidePlace(t, h, rv, map[string]any{"item": i4, "decision": "take_down", "reason": "rules"})
		decidePlace(t, h, rv, map[string]any{"item": i1, "decision": "accept", "about": "Brass plaque left of the harbour steps."})
		h.Clock.Advance(time.Hour)
		decidePlace(t, h, rv, map[string]any{"item": i2, "decision": "accept", "layer": "museums", "name": "Lifeboat bell museum", "lat": 54.124, "lon": -3.235})

		// The export holds the corrections only, and marks no place.
		tmp := t.TempDir()
		file := filepath.Join(tmp, "c1.json")
		res := exportTo(t, h, file)
		raw, _ := os.ReadFile(file)
		if !bytes.Contains(raw, []byte(`"version": 2`)) || bytes.Contains(raw, []byte(`"places"`)) || bytes.Contains(raw, []byte(`"removed"`)) ||
			strings.Contains(res.Summary.String(), "places added") || h.SQLInt("SELECT count(*) FROM proposals WHERE exported_in IS NOT NULL") != 0 {
			t.Fatalf("the export wrote or marked places: %s", raw)
		}

		cur := currentOf(t, h)
		b, _ := json.Marshal(cur)
		want := `[{"id":"ir-` + placeID(1) + `","layer":"plaques","name":"Harbour wall plaque","ll":[54.12345,-3.23456],"about":"Brass plaque left of the harbour steps.","added":"2026-12-08"},` +
			`{"id":"ir-` + placeID(2) + `","layer":"museums","name":"Lifeboat bell museum","ll":[54.124,-3.235],"added":"2026-12-08"}]`
		if string(b) != want {
			t.Fatalf("current\n got %s\nwant %s", b, want)
		}
		for _, never := range []string{"Seen by alice", alice, "54.12361", "accuracyM", "nearby", "author", "Taken down early", "Old milestone"} {
			if strings.Contains(string(b), never) {
				t.Errorf("current holds %q", never)
			}
		}
		if h.SQLInt("SELECT count(*) FROM proposals WHERE exported_in IS NOT NULL") != 0 {
			t.Fatal("places-current marked something")
		}
		publish(t, h, "ir-"+placeID(1), "ir-"+placeID(2))
		if h.SQLInt("SELECT count(*) FROM proposals WHERE exported_in IS NOT NULL AND removed_in IS NULL") != 2 {
			t.Fatal("published did not mark the two")
		}
		// Published: no undo; the sender's removal releases it and it stays on the map.
		if got := decidePlace(t, h, rv, map[string]any{"item": i1, "decision": "undo"}); got["error"] != "cannot_undo" {
			t.Fatalf("undo after publishing %v", got)
		}
		if r := h.Do("DELETE", "/v1/places/"+placeID(1), a.Token, nil); r.Str("removed") != "released" {
			t.Fatalf("removal after publishing %s", r.Raw)
		}
		if len(currentOf(t, h)) != 2 {
			t.Fatal("a released place left the list")
		}
		// Taken down: it leaves the list, and the next published list without it removes it.
		decidePlace(t, h, rv, map[string]any{"item": i2, "decision": "take_down", "reason": "private"})
		if cur := currentOf(t, h); len(cur) != 1 || cur[0].ID != "ir-"+placeID(1) {
			t.Fatalf("after the take-down %v", cur)
		}
		publish(t, h, "ir-"+placeID(1))
		if h.SQLInt("SELECT count(*) FROM proposals WHERE removed_in IS NOT NULL") != 1 {
			t.Fatal("removed_in not set")
		}
	})

	t.Run("SV-PLACE-14 round trip: proposals accepted through the API, listed by places-current as the weekly run writes them, built by build-layers.mjs: the place is in its layer under its ir- id with the CC0 attribution; an account deleted changes nothing in it; a take-down then leaves the list and the build [REQ-23][REQ-13]", func(t *testing.T) {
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
		// The weekly run replaces its whole list with places-current, keyed by id as build-layers.mjs reads it.
		writeCurrent := func() {
			t.Helper()
			m := map[string]any{}
			for _, p := range currentOf(t, h) {
				e := map[string]any{"layer": p.Layer, "name": p.Name, "ll": p.LL, "added": p.Added}
				if p.About != "" {
					e["about"] = p.About
				}
				m[p.ID] = e
			}
			writeJSON(t, appPlaces, m)
		}
		writeCurrent()
		_ = apply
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
		if p1 == nil || p1["name"] != "Harbour wall plaque" || p1["about"] != "Brass plaque left of the harbour steps." || p1["tier"] != 1.0 ||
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
		publish(t, h, "ir-"+placeID(1), "ir-"+placeID(2))
		writeCurrent()
		node(t, tree, build)
		if built2, _ := os.ReadFile(filepath.Join(tree, "data", "layers", "plaques-2.json")); !bytes.Equal(built1, built2) {
			t.Fatalf("the data changed after the deletion:\n%s\n%s", built1, built2)
		}

		// A take-down: the next export removes it, apply deletes it, the build leaves it out.
		decidePlace(t, h, rv, map[string]any{"item": itemOf(t, h, rv, 1, "accepted"), "decision": "take_down", "reason": "private"})
		writeCurrent()
		node(t, tree, build)
		if p := find("plaques", "ir-"+placeID(1)); p != nil {
			t.Fatalf("taken down but still built: %v", p)
		}
		if find("writers", "ir-"+placeID(2)) == nil {
			t.Fatal("the other place went too")
		}
	})
}

// currentOf is what places-current prints.
func currentOf(t *testing.T, h *testutil.Harness) []places.CurrentPlace {
	t.Helper()
	cur, err := places.Current(t.Context(), h.DB.R)
	if err != nil {
		t.Fatal(err)
	}
	return cur
}

// publish is places-published with ids.
func publish(t *testing.T, h *testutil.Harness, ids ...string) places.PublishedResult {
	t.Helper()
	res, err := places.Published(t.Context(), h.DB, h.Clock.Now(), ids, false)
	if err != nil {
		t.Fatal(err)
	}
	return res
}
