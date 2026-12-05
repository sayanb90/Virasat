/**
 * Virasat - "Something changed; write it soon."
 *
 * Kept apart from lib/persistence/postgres.ts so the routes can call it
 * without loading the database driver. A no-op unless Postgres persistence
 * is running in this process.
 */

// On globalThis: see lib/state/mockDatabase.ts.
const g = globalThis as { __virasatPersist?: () => void };

export function requestPersist(): void {
  g.__virasatPersist?.();
}

/** Set by lib/persistence/postgres.ts while it runs; cleared when it stops. */
export function onPersistRequest(handler: (() => void) | undefined): void {
  g.__virasatPersist = handler;
}
