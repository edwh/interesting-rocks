package status

import (
	"encoding/json"
	"sort"
	"time"
)

// Log is one report of a place with the facts about its account that the roll-up needs.
type Log struct {
	Seq       int64
	UserID    int64
	Created   int64 // the report's created_at (Unix seconds)
	Status    string
	Band      string
	Outcome   string
	Day       string
	Condition string // "" when none
	Needs     []string
	Access    string // "" when none
	Gone      bool

	AccountCreated time.Time
	Muted          bool
	Sandbox        bool
	// Exempt is an account whose address is on the reviewer allow-list: MinAccountAge does not apply to it, so the
	// owner's own first report rolls up at once (decisions.md I-08 revised).
	Exempt bool
}

// Count is a number of people and the latest day.
type Count struct {
	N    int    `json:"n"`
	Last string `json:"last"`
}

// Condition is the most common condition.
type Condition struct {
	Value string `json:"value"`
	N     int    `json:"n"`
	Of    int    `json:"of"`
}

// Body is the public record without its id (api.md section 9). It holds numbers and dates only.
type Body struct {
	Found     *Count         `json:"found,omitempty"`
	NotFound  *Count         `json:"notFound,omitempty"`
	Condition *Condition     `json:"condition,omitempty"`
	Needs     map[string]int `json:"needs,omitempty"`
	Access    map[string]int `json:"access,omitempty"`
	MayBeGone bool           `json:"mayBeGone,omitempty"`
	Day       string         `json:"day,omitempty"`
}

// JSON is the stored text of the body (keys in a fixed order, maps sorted by key).
func (b Body) JSON() string {
	raw, err := json.Marshal(b)
	if err != nil {
		panic(err)
	}
	return string(raw)
}

func inList(s string, list []string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// later is true when log a is later than b by (day, created_at, seq).
func later(a, b Log) bool {
	if a.Day != b.Day {
		return a.Day > b.Day
	}
	if a.Created != b.Created {
		return a.Created > b.Created
	}
	return a.Seq > b.Seq
}

// Compute is the roll-up of design server.md 7.2: a pure function of the place's reports, the instant and the
// minimum account age. It returns false when the place has no status. Body.Day is left empty: the caller sets it
// to the day of the recompute that changed the body.
func Compute(logs []Log, now time.Time, minAccountAge time.Duration) (Body, bool) {
	today := now.UTC().Truncate(oneDay)
	logFrom := today.AddDate(0, -LogWindowMonths, 0).Format("2006-01-02")
	attrFrom := today.AddDate(0, 0, -AttributeWindowDays).Format("2006-01-02")

	// 1. Keep the logs that count.
	var kept []Log
	for _, l := range logs {
		if l.Status != "active" || l.Muted || l.Sandbox || (!l.Exempt && now.Sub(l.AccountCreated) < minAccountAge) {
			continue
		}
		if !inList(l.Band, CountingBands) || (l.Outcome != "found" && l.Outcome != "not_found") || l.Day < logFrom {
			continue
		}
		kept = append(kept, l)
	}
	// 10. No kept log: no status.
	if len(kept) == 0 {
		return Body{}, false
	}
	var b Body

	// 2, 3. Finds.
	lastFound := ""
	finders := map[int64]bool{}
	for _, l := range kept {
		if l.Outcome == "found" {
			finders[l.UserID] = true
			if l.Day > lastFound {
				lastFound = l.Day
			}
		}
	}
	if len(finders) > 0 {
		b.Found = &Count{N: len(finders), Last: lastFound}
	}

	// 4, 5, 9. Each account's latest log.
	latest := map[int64]Log{}
	for _, l := range kept {
		if cur, ok := latest[l.UserID]; !ok || later(l, cur) {
			latest[l.UserID] = l
		}
	}
	nf, goneFlags, nfLast := 0, 0, ""
	for _, l := range latest {
		if l.Outcome == "not_found" && l.Day > lastFound {
			nf++
			if l.Day > nfLast {
				nfLast = l.Day
			}
			if l.Gone {
				goneFlags++
			}
		}
	}
	if nf > 0 {
		b.NotFound = &Count{N: nf, Last: nfLast}
	}
	b.MayBeGone = nf >= MayBeGoneNotFound || goneFlags >= MayBeGoneGoneFlags

	// latestWhere is each account's latest log inside the attribute window that passes a test.
	latestWhere := func(ok func(Log) bool) map[int64]Log {
		m := map[int64]Log{}
		for _, l := range kept {
			if l.Day < attrFrom || !ok(l) {
				continue
			}
			if cur, have := m[l.UserID]; !have || later(l, cur) {
				m[l.UserID] = l
			}
		}
		return m
	}

	// 6. Condition.
	conds := latestWhere(func(l Log) bool { return l.Condition != "" && l.Condition != "cant_tell" })
	if len(conds) > 0 {
		tally := map[string]int{}
		lastDay := map[string]string{}
		for _, l := range conds {
			tally[l.Condition]++
			if l.Day > lastDay[l.Condition] {
				lastDay[l.Condition] = l.Day
			}
		}
		rank := func(v string) int {
			for i, x := range ConditionOrder {
				if x == v {
					return i
				}
			}
			return -1
		}
		values := make([]string, 0, len(tally))
		for v := range tally {
			values = append(values, v)
		}
		sort.Slice(values, func(i, j int) bool {
			a, c := values[i], values[j]
			if tally[a] != tally[c] {
				return tally[a] > tally[c]
			}
			if lastDay[a] != lastDay[c] {
				return lastDay[a] > lastDay[c]
			}
			return rank(a) > rank(c)
		})
		b.Condition = &Condition{Value: values[0], N: tally[values[0]], Of: len(conds)}
	}

	// 7. Needs: each account's latest find inside the window.
	finds := latestWhere(func(l Log) bool { return l.Outcome == "found" })
	for _, l := range finds {
		for _, n := range l.Needs {
			if b.Needs == nil {
				b.Needs = map[string]int{}
			}
			b.Needs[n]++
		}
	}

	// 8. Access.
	for _, l := range latestWhere(func(l Log) bool { return l.Access != "" }) {
		if b.Access == nil {
			b.Access = map[string]int{}
		}
		b.Access[l.Access]++
	}
	return b, true
}
