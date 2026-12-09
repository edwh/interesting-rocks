// The scriptable clock lives in core (advance, setOffset, setFailing); it is re-exported so every adapter has a
// fake.ts in the same place.
export { FakeClock } from '@rocks/core/ports'
