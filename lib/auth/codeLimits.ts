/**
 * legaCrypt - How many emailed codes one address gets, and how many wrong
 * ones it may be tried with.
 *
 * Counted per address and purpose (signing in on a new phone, a recovery, a
 * Witness confirming, ...), whatever network the requests come from. The
 * limits in rateLimit.ts are per network, which someone with many networks
 * does not feel.
 *
 * What it gives. In each six hours an address gets at most 6 codes and 12
 * wrong guesses per purpose. A code is one of a million, so someone guessing
 * without pause gets 48 guesses a day: 1 chance in about 20,000 a day (60 in
 * the worst 24 hours, where five windows touch: 1 in about 16,000). And a
 * code is never enough by itself: a new phone also needs the password, a
 * reset the phone, a recovery the Recovery Kit and 72 hours, a Witness's
 * confirmation the link and piece from the Owner's email.
 *
 * What it costs. A count that anyone can fill is also a way to keep the
 * Owner out, so:
 *   - every window opens again by itself. Nothing here ends in "contact us";
 *   - each purpose is counted apart. A stranger who knows only an address can
 *     fill sign-up, recovery and the plans page. Signing in on a new phone
 *     takes the password, and a reset takes the phone, before either gives a
 *     code, so a stranger can never use those up;
 *   - for the three a stranger can reach, one network may use only a part
 *     (`network` below), so one person at one computer cannot use it all;
 *   - with the emails used up, a code already sent still works, whoever asked
 *     for it: it is in the Owner's inbox, not the stranger's.
 * What is left: someone with several networks who comes back every six hours
 * can hold up a Recovery Kit recovery for as long as they keep at it. The
 * Owner sees it, from the codes nobody asked for, and can still sign in.
 * Fewer guesses would hold the Owner up longer; more emails would fill the
 * inbox. These numbers are where the two meet.
 *
 * The counts are kept with the accounts (`codeCounts` in store.ts), so a restart does not hand out a new
 * set. Like a wrong password, a right code does not say who guessed before,
 * so it does not clear the count.
 */

import { nowMs } from "./clock";

const HOUR = 3_600_000;

export const CODE_LIMITS = {
  windowMs: 6 * HOUR,
  emails: 6,
  wrong: 12,
  /** One network's part, in the same six hours (http.ts, `limitCodeShare`). */
  network: { emails: 4, tries: 7 },
} as const;

/** A count that starts again `windowMs` after its first entry. */
export interface CountWindow {
  count: number;
  windowStart: number;
}

/** How many are in the window now. A bare number was saved by an older server, without its time: that window is over. */
export function countIn(map: Map<string, CountWindow | number>, key: string, windowMs: number): number {
  const w = map.get(key);
  return w && typeof w === "object" && nowMs() - w.windowStart < windowMs ? w.count : 0;
}

export function addTo(map: Map<string, CountWindow | number>, key: string, windowMs: number): void {
  const count = countIn(map, key, windowMs);
  const windowStart = count ? (map.get(key) as CountWindow).windowStart : nowMs();
  map.set(key, { count: count + 1, windowStart });
}

type Kind = "emails" | "wrong";
type Counts = Map<string, CountWindow>;

export function codeLimitReached(counts: Counts, kind: Kind, codeKey: string): boolean {
  return countIn(counts, `${kind}|${codeKey}`, CODE_LIMITS.windowMs) >= CODE_LIMITS[kind];
}

export function countCode(counts: Counts, kind: Kind, codeKey: string): void {
  addTo(counts, `${kind}|${codeKey}`, CODE_LIMITS.windowMs);
}
