package clock

import "testing"

func TestCases(t *testing.T) {
	t.Run("SV-CLOCK-01 a fake clock starts where told and moves only when asked [REQ-15]", fakeStartsWhereToldAndMovesOnlyWhenAsked)
	t.Run("SV-CLOCK-02 the real clock is the system clock [REQ-15]", realIsNearTheSystemClock)
	t.Run("SV-CLOCK-03 the test clock file moves time and bad content falls back [REQ-15]", fileClockReadsUnixSecondsAndRFC3339FromTheFile)
}
