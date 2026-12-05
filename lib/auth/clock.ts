/**
 * The time sign-in decisions are made against.
 *
 * Holds and expiries (the 72-hour recovery hold, five-minute pending
 * sessions) cannot be tested by waiting. The offset is moved only by the
 * VIRASAT_E2E-gated test route and by the Cucumber steps; nothing else
 * touches it.
 */

// On globalThis so every bundled copy of this module reads the same offset
// (see lib/state/mockDatabase.ts).
const g = globalThis as { __virasatClockOffsetMs?: number };
const offset = () => g.__virasatClockOffsetMs ?? 0;

export function now(): Date {
  return new Date(Date.now() + offset());
}

export function nowMs(): number {
  return Date.now() + offset();
}

export function advanceClockForTesting(ms: number): void {
  g.__virasatClockOffsetMs = offset() + ms;
}

export function resetClockForTesting(): void {
  g.__virasatClockOffsetMs = 0;
}
