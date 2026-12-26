/**
 * legaCrypt - "Something changed; write it soon", and "is it written?"
 *
 * Kept apart from lib/persistence/postgres.ts so the routes can call it
 * without loading the database driver. Does nothing unless Postgres
 * persistence is running in this process.
 */

/** What lib/persistence/postgres.ts offers while it runs. */
export interface Saving {
  /** True when a change made now could be saved. Asks the database. */
  working(): Promise<boolean>;
  /** Writes what is pending. True when it is in the database, this Owner's own records included. */
  saved(userId?: string): Promise<boolean>;
  /** How long the oldest unsaved change has waited, in milliseconds. 0: nothing is waiting. */
  waitingMs(): number;
}

// On globalThis: see lib/state/mockDatabase.ts.
const g = globalThis as { __legacryptPersist?: () => void; __legacryptSaving?: Saving };

export function requestPersist(): void {
  g.__legacryptPersist?.();
}

/** Set by lib/persistence/postgres.ts while it runs; cleared when it stops. */
export function onPersistRequest(handler: (() => void) | undefined): void {
  g.__legacryptPersist = handler;
}

export const saving = (): Saving | undefined => g.__legacryptSaving;

export function setSaving(value: Saving | undefined): void {
  g.__legacryptSaving = value;
}

/**
 * How long a change may wait before GET /api/health says so. Changes are
 * written within a second, and a database restart or a server reboot is over
 * in a minute or two. Three minutes is past both, so it means a person has
 * to look, and it still leaves the changes in memory, where they are safe
 * only as long as this process runs.
 */
export const UNSAVED_ALERT_MS = 3 * 60_000;
