package ratelimit

import "testing"

func TestCases(t *testing.T) {
	t.Run("SV-RATE-01 every key has its own bucket [REQ-07]", isolatedPerKey)
	t.Run("SV-RATE-02 tokens refill with the injected clock up to the capacity [REQ-07]", refillsWithTheInjectedClock)
	t.Run("SV-RATE-03 Retry-After rounds up to whole seconds [REQ-07]", retryAfterRoundsUp)
	t.Run("SV-RATE-04 a full map evicts the least recently used key [REQ-07]", evictionIsLRU)
	t.Run("SV-RATE-05 the sweeper removes keys idle for longer than a full refill [REQ-07]", sweeperRemovesIdle)
	t.Run("SV-RATE-06 a million distinct keys never grow the map past its cap or the heap past 5 MB [REQ-07]", boundedMemory)
	t.Run("SV-RATE-07 nothing on the request path scans the map [REQ-07]", nothingScansOnTheRequestPath)
}
