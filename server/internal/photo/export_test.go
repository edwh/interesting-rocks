package photo

// Decodes is how many pictures have been decoded since the last ResetCounters; MostAtOnce the most decodes that ran
// at the same time.
func Decodes() int64    { return decodes.Load() }
func MostAtOnce() int64 { return mostAtOnce.Load() }

func ResetCounters() {
	decodes.Store(0)
	mostAtOnce.Store(0)
}

// HoldDecodeSlot runs f while the test holds the server's one decode slot.
func HoldDecodeSlot(f func()) {
	decodeSlot <- struct{}{}
	defer func() { <-decodeSlot }()
	f()
}

// Fit is fit, for the tests.
func Fit(w, h, side int) (int, int) { return fit(w, h, side) }
