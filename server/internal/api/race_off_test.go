//go:build !race

package api_test

// raceOn is false without the race detector: the sizing budgets apply as written in server.md section 15.
const raceOn = false
