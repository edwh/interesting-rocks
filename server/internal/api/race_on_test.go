//go:build race

package api_test

// raceOn: the race detector instruments the pure-Go SQLite driver and slows it by 10 to 20 times depending on the
// machine's load, and its shadow memory multiplies the resident size. Under -race the sizing tests still load the
// full data set and check every answer, but only log their times and memory: the budgets are held by the run
// without -race (make verify-server runs the sizing tests that way too).
const raceOn = true
