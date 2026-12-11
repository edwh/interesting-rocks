//go:build !race

package photo_test

// raceOn is false without the race detector: the decode-time budgets of SV-PHOTO-28 are held as written.
const raceOn = false
