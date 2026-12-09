package status

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"time"

	"interestingrocks/internal/testutil/fixtures"
)

type scenario struct {
	Name     string `json:"name"`
	NowDay   string `json:"nowDay"`
	Place    string `json:"place"`
	MinAge   int    `json:"minAccountAgeHours"`
	Accounts []struct {
		ID       string `json:"id"`
		AgeHours int    `json:"ageHours"`
		Muted    bool   `json:"muted"`
		Sandbox  bool   `json:"sandbox"`
		Reviewer bool   `json:"reviewer"`
	} `json:"accounts"`
	Reports []struct {
		Account   string   `json:"account"`
		Day       string   `json:"day"`
		Outcome   string   `json:"outcome"`
		Band      string   `json:"band"`
		Status    string   `json:"status"`
		Condition string   `json:"condition"`
		Needs     []string `json:"needs"`
		Access    string   `json:"access"`
		Gone      bool     `json:"gone"`
	} `json:"reports"`
	Expect json.RawMessage `json:"expect"`
}

func loadScenarios(t *testing.T) []scenario {
	var f struct {
		Scenarios []scenario `json:"scenarios"`
	}
	fixtures.JSON(t, "reports/status-rollup.json", &f)
	if len(f.Scenarios) < 15 {
		t.Fatalf("only %d scenarios", len(f.Scenarios))
	}
	return f.Scenarios
}

// logsOf turns a scenario into the roll-up's input; received order gives created_at and seq.
func logsOf(t *testing.T, sc scenario) ([]Log, time.Time) {
	now, err := time.Parse(time.RFC3339, sc.NowDay+"T12:00:00Z")
	if err != nil {
		t.Fatal(err)
	}
	ids := map[string]int64{}
	acc := map[string]int{}
	for i, a := range sc.Accounts {
		ids[a.ID] = int64(i + 1)
		acc[a.ID] = i
	}
	var logs []Log
	for i, r := range sc.Reports {
		a := sc.Accounts[acc[r.Account]]
		st := r.Status
		if st == "" {
			st = "active"
		}
		logs = append(logs, Log{
			Seq: int64(i + 1), UserID: ids[r.Account], Created: now.Unix() - int64(len(sc.Reports)-i), Status: st, Band: r.Band,
			Outcome: r.Outcome, Day: r.Day, Condition: r.Condition, Needs: r.Needs, Access: r.Access, Gone: r.Gone,
			AccountCreated: now.Add(-time.Duration(a.AgeHours) * time.Hour), Muted: a.Muted, Sandbox: a.Sandbox, Exempt: a.Reviewer,
		})
	}
	return logs, now
}

// record is the public record as E15 answers it.
func record(id string, b Body) map[string]any {
	raw, _ := json.Marshal(b)
	var m map[string]any
	json.Unmarshal(raw, &m)
	m["id"] = id
	return m
}

func runScenario(t *testing.T, sc scenario) {
	t.Helper()
	logs, now := logsOf(t, sc)
	body, ok := Compute(logs, now, time.Duration(sc.MinAge)*time.Hour)
	var want map[string]any
	if string(sc.Expect) != "null" {
		if err := json.Unmarshal(sc.Expect, &want); err != nil {
			t.Fatal(err)
		}
	}
	if want == nil {
		if ok {
			t.Errorf("%s: want no status, got %s", sc.Name, body.JSON())
		}
		return
	}
	if !ok {
		t.Errorf("%s: no status, want %s", sc.Name, sc.Expect)
		return
	}
	body.Day = sc.NowDay
	if got := record(sc.Place, body); !reflect.DeepEqual(got, want) {
		gj, _ := json.Marshal(got)
		t.Errorf("%s:\n got %s\nwant %s", sc.Name, gj, sc.Expect)
	}
}

func scenariosNamed(t *testing.T, words ...string) []scenario {
	var out []scenario
	for _, sc := range loadScenarios(t) {
		for _, w := range words {
			if strings.Contains(sc.Name, w) {
				out = append(out, sc)
				break
			}
		}
	}
	if len(out) == 0 {
		t.Fatalf("no scenario named with %v", words)
	}
	return out
}

func TestRollup(t *testing.T) {
	t.Run("SV-ROLL-01 TestRollup_FixtureScenarios: every scenario of status-rollup.json gives its expected public record [REQ-08]", func(t *testing.T) {
		for _, sc := range loadScenarios(t) {
			runScenario(t, sc)
		}
	})
	named := []struct{ title, words string }{
		{"SV-ROLL-02 TestRollup_YoungAccountDoesNotCount: with a 48-hour minimum an account 47 hours old does not count [REQ-08]", "young account"},
		{"SV-ROLL-03 TestRollup_NotFoundOnlyAfterLatestFind [REQ-08]", "only after the latest find|same day as a find"},
		{"SV-ROLL-04 TestRollup_FoundBeatsEarlierNotFounds [REQ-08]", "beats their earlier"},
		{"SV-ROLL-05 TestRollup_SamePersonCountsOnce [REQ-08]", "counts once|later received"},
		{"SV-ROLL-06 TestRollup_AwayAndUnknownDoNotCount [REQ-08]", "away and unknown"},
		{"SV-ROLL-07 TestRollup_ThreeNotFoundsMayBeGone [REQ-08]", "three people|not yet may-be-gone"},
		{"SV-ROLL-08 TestRollup_TwoGoneFlagsMayBeGone [REQ-08]", "marks it gone|gone flag before"},
		{"SV-ROLL-09 TestRollup_ConditionTieBreak [REQ-08]", "condition"},
		{"SV-ROLL-10 TestRollup_NeedsClearedByLaterFound [REQ-08]", "needs:"},
		{"SV-ROLL-11 TestRollup_WindowAgeOut [REQ-08]", "windows:"},
		{"SV-ROLL-12 TestRollup_SandboxNeverCounts: withdrawn, muted and sandbox never count [REQ-08]", "sandbox|withdrawn report"},
	}
	for _, n := range named {
		t.Run(n.title, func(t *testing.T) {
			for _, sc := range scenariosNamed(t, strings.Split(n.words, "|")...) {
				runScenario(t, sc)
			}
		})
	}

	t.Run("SV-ROLL-13 TestRollup_NoPersonalDataInBody: a record holds only counts, values and days [REQ-08] [REQ-14]", func(t *testing.T) {
		allowed := regexp.MustCompile(`^[a-zA-Z_]+$`)
		dayRE := regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
		for _, sc := range loadScenarios(t) {
			logs, now := logsOf(t, sc)
			body, ok := Compute(logs, now, 0)
			if !ok {
				continue
			}
			body.Day = sc.NowDay
			var walk func(path string, v any)
			walk = func(path string, v any) {
				switch x := v.(type) {
				case map[string]any:
					for k, e := range x {
						if !allowed.MatchString(k) {
							t.Errorf("%s: key %q", sc.Name, k)
						}
						walk(path+"."+k, e)
					}
				case string:
					if !dayRE.MatchString(x) && !inList(x, ConditionOrder) {
						t.Errorf("%s: %s is the string %q, which is neither a day nor a condition", sc.Name, path, x)
					}
				case float64, bool:
				default:
					t.Errorf("%s: %s has %T", sc.Name, path, v)
				}
			}
			var m map[string]any
			json.Unmarshal([]byte(body.JSON()), &m)
			walk("", m)
			for _, k := range []string{"email", "author", "user", "id", "note", "seq", "at"} {
				if _, has := m[k]; has {
					t.Errorf("%s: body has %q", sc.Name, k)
				}
			}
		}
	})

	t.Run("SV-ROLL-15 TestRollup_MinAccountAgeIs48Hours: the production minimum account age is 48 hours and Recompute and the maturity sweep use it unless a test changes it (I-08 revised, SA-02) [REQ-08]", func(t *testing.T) {
		if MinAccountAge != 48*time.Hour {
			t.Fatalf("MinAccountAge is %v, decisions.md I-08 says 48h", MinAccountAge)
		}
		if minAccountAge != MinAccountAge {
			t.Fatalf("Recompute uses %v, not MinAccountAge %v", minAccountAge, MinAccountAge)
		}
		now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
		logs := func(age time.Duration) []Log {
			var ls []Log
			for i := int64(1); i <= 2; i++ {
				ls = append(ls, Log{Seq: i, UserID: i, Created: now.Unix(), Status: "active", Band: "at",
					Outcome: "not_found", Day: "2026-12-08", Gone: true, AccountCreated: now.Add(-age)})
			}
			return ls
		}
		for _, age := range []time.Duration{time.Second, time.Hour, 47 * time.Hour, 48*time.Hour - time.Second} {
			if body, ok := Compute(logs(age), now, minAccountAge); ok {
				t.Errorf("two accounts %v old counted: %+v", age, body)
			}
		}
		if body, ok := Compute(logs(48*time.Hour), now, minAccountAge); !ok || !body.MayBeGone {
			t.Errorf("two accounts 48h old did not count: %v %+v", ok, body)
		}
	})

	t.Run("SV-ROLL-14 TestRollup_ConstantsInOneFile: the roll-up numbers appear only in constants.go [REQ-08]", func(t *testing.T) {
		files, _ := filepath.Glob("*.go")
		lit := regexp.MustCompile(`\b(24|365|48|400)\b|"at"|"near"|"very_poor"`)
		for _, f := range files {
			if f == "constants.go" || strings.HasSuffix(f, "_test.go") {
				continue
			}
			raw, err := os.ReadFile(f)
			if err != nil {
				t.Fatal(err)
			}
			for i, line := range strings.Split(string(raw), "\n") {
				code := line
				if j := strings.Index(code, "//"); j >= 0 {
					code = code[:j]
				}
				if m := lit.FindString(code); m != "" && !strings.Contains(code, "24 * time.Hour") {
					t.Errorf("%s:%d holds %s outside constants.go: %s", f, i+1, m, strings.TrimSpace(line))
				}
			}
			for _, name := range []string{"MinAccountAge =", "LogWindowMonths =", "AttributeWindowDays =", "MayBeGoneNotFound =", "MayBeGoneGoneFlags =", "CountingBands =", "ConditionOrder ="} {
				if strings.Contains(string(raw), name) {
					t.Errorf("%s declares %s", f, name)
				}
			}
		}
	})
}
