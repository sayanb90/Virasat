/**
 * legaCrypt - Send ledger.
 *
 * Two jobs:
 *
 * 1. **Stop duplicates.** The escalation ladder is recomputed from elapsed
 *    days on every read of `/api/heartbeat`, so a naive "send what the ladder
 *    says" would post the whole ladder again on every page load. Each message
 *    carries an `idempotencyKey`; a key already in this ledger is never sent
 *    twice.
 *
 * 2. **Make sends visible.** What left the building, and what failed, is
 *    shown in the security log and asserted by tests.
 *
 * In-memory, like the rest of this build's state. When persistence lands this
 * is the first thing that must move with it: a ledger that empties on restart
 * means a restart mid-ladder re-sends everything, which for this product
 * means re-sending a release notice to a grieving family. The interface is
 * narrow on purpose so that move is a small change.
 */

export interface OutboxEntry {
  idempotencyKey: string;
  to: string;
  subject: string;
  driver: string;
  /**
   * "skipped": a ladder step that fell due while an earlier run was not
   * looking (an outage of the daily job, an Owner first seen late). Only the
   * latest due step is sent; the ones it supersedes are recorded as skipped
   * and never sent later.
   */
  status: "sent" | "failed" | "skipped";
  /** Only printed, by a driver that sends nothing. Left out otherwise. */
  printed?: true;
  providerId?: string;
  error?: string;
  at: string;
}

// On globalThis: see lib/state/mockDatabase.ts.
const g = globalThis as {
  __legacryptOutbox?: { entries: OutboxEntry[]; seen: Set<string> };
  __legacryptOutboxInFlight?: Set<string>;
  __legacryptOutboxPrinted?: Set<string>;
};
const { entries, seen } = (g.__legacryptOutbox ??= { entries: [], seen: new Set<string>() });
/** Keys being sent right now. Not saved: a restart mid-send retries it. */
const inFlight = (g.__legacryptOutboxInFlight ??= new Set<string>());
/** Keys that were only printed. Read back from the entries after a restart. */
const printed = (g.__legacryptOutboxPrinted ??= new Set<string>());

/**
 * Claims a key for sending. False if it was already sent or another send of
 * it is in progress: the daily job and an Owner opening the app can both
 * reach the same step at once, and only one of them may send it. A message
 * that was only printed is free again for a driver that delivers.
 */
export function claim(idempotencyKey: string, delivers = false): boolean {
  if (inFlight.has(idempotencyKey)) return false;
  if (seen.has(idempotencyKey) && !(delivers && printed.has(idempotencyKey))) return false;
  inFlight.add(idempotencyKey);
  return true;
}

/** True when this exact message has already been handed to a driver. */
export function alreadySent(idempotencyKey: string): boolean {
  return seen.has(idempotencyKey);
}

/** True when a driver that delivers has accepted this message. Printed or under way is not enough. */
export function wasDelivered(idempotencyKey: string): boolean {
  return seen.has(idempotencyKey) && !printed.has(idempotencyKey);
}

/** The address a message was meant for, whatever inbox it was redirected to. */
export function addressSentTo(idempotencyKey: string): string | undefined {
  return entries.find((e) => e.idempotencyKey === idempotencyKey && e.status !== "skipped")?.to;
}

export function record(entry: OutboxEntry): void {
  // Only a success closes the key. A failed send stays retryable, otherwise a
  // provider outage would permanently swallow a release notice.
  if (entry.status === "sent" || entry.status === "skipped") seen.add(entry.idempotencyKey);
  if (entry.printed) printed.add(entry.idempotencyKey);
  else if (entry.status === "sent") printed.delete(entry.idempotencyKey);
  inFlight.delete(entry.idempotencyKey);
  entries.unshift(entry);
}

export function listOutbox(): OutboxEntry[] {
  return [...entries];
}

/**
 * An account was deleted: takes the addresses and the subjects, which carry
 * the Owner's name, out of the emails about it. The entries themselves stay,
 * so nothing already sent can be sent again.
 */
export function forgetInOutbox(theirs: (entry: OutboxEntry) => boolean): void {
  entries.forEach((entry, i) => {
    if (theirs(entry)) entries[i] = { ...entry, to: "(deleted)", subject: "(deleted)", error: undefined };
  });
}

/** Called by the gated test-reset route so specs do not leak into each other. */
export function resetOutbox(): void {
  entries.length = 0;
  seen.clear();
  inFlight.clear();
  printed.clear();
}

export interface OutboxSnapshot {
  entries: OutboxEntry[];
  seen: string[];
}

export function snapshotOutbox(): OutboxSnapshot {
  return { entries: [...entries], seen: [...seen] };
}

export function restoreOutbox(snap: OutboxSnapshot): void {
  resetOutbox();
  entries.push(...snap.entries);
  for (const key of snap.seen) seen.add(key);
  // Oldest first: a message printed and later really sent was sent.
  for (const e of [...snap.entries].reverse()) {
    if (e.printed) printed.add(e.idempotencyKey);
    else if (e.status === "sent") printed.delete(e.idempotencyKey);
  }
}
