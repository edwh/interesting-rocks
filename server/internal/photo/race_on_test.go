//go:build race

package photo_test

// raceOn: the race detector slows the decoder several times over, so the decode-time budgets of SV-PHOTO-28 are only
// logged under -race; they are held by a run without it (go test ./internal/photo/).
const raceOn = true
