/**
 * legaCrypt - Every store, kept in Postgres.
 *
 * The stores (lib/auth/store.ts, lib/state/mockDatabase.ts, the email outbox,
 * the contact log and the billing ledger) stay in memory as the working set.
 * This module loads them from Postgres at start and writes back each record that
 * changed: after every API response (`requestPersist` in ./signal, called
 * from lib/auth/http.ts), once a second as a backstop, and once more on SIGTERM.
 * A write is one transaction, so the database is never half a change.
 *
 * One server process per database. Start-up takes a Postgres advisory lock
 * and refuses to run if another process holds it, so two servers can never
 * overwrite each other's records. That fits one VPS; more than one process
 * needs the stores to query Postgres directly, behind the same seams.
 *
 * What the database holds is what the stores hold: password hashes, wrapped
 * keys and vault ciphertext, never a password or a vault key.
 */

import { Pool, type PoolClient } from "pg";
import { restoreSnapshot, takeSnapshot } from "./snapshot";
import { diffRows, rowsToSnapshot, snapshotToRows, type Row } from "./rows";
import { migrate } from "./migrations";
import { onPersistRequest } from "./signal";

/** Any fixed number; it only has to be the same in every legaCrypt process. */
const LOCK_ID = 0x56495241; // "VIRA"

export interface PostgresPersistence {
  /** Writes every record changed since the last write. Resolves to the number of rows touched. */
  flush(): Promise<number>;
  /** Stops the timer, writes what is pending and releases the lock and the pool. */
  stop(): Promise<void>;
}

export interface PostgresOptions {
  intervalMs?: number;
  log?: (line: string) => void;
  /** Exit the process on SIGTERM/SIGINT after the last write (the server); tests pass false. */
  handleSignals?: boolean;
  /** On a signal, how long requests already in progress get to finish before the last write. */
  drainMs?: number;
}

export async function startPostgresPersistence(
  connectionString: string,
  { intervalMs = 1_000, log = console.info, handleSignals = true, drainMs = 1_000 }: PostgresOptions = {}
): Promise<PostgresPersistence> {
  const pool = new Pool({ connectionString, max: 4 });
  // Errors on idle connections (a database restart) must not crash the server;
  // the next flush reports and retries.
  pool.on("error", (err) => log(`[data] postgres connection error: ${err.message}`));

  let lockClient: PoolClient | undefined;
  try {
    lockClient = await pool.connect();
    const { rows: lock } = await lockClient.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_ID]);
    if (!lock[0]?.ok) {
      throw new Error(
        "Another legaCrypt server is already using this database. Run one API process per database (the Runbook (Notion) §5)."
      );
    }
    const applied = await migrate(lockClient);
    if (applied.length) log(`[data] applied migrations: ${applied.join(", ")}`);

    const { rows } = await lockClient.query<Row>("SELECT store, key, value FROM records");
    restoreSnapshot(rowsToSnapshot(rows));
    log(`[data] loaded ${rows.length} record${rows.length === 1 ? "" : "s"} from postgres`);
  } catch (err) {
    lockClient?.release();
    await pool.end();
    throw err;
  }

  let written = diffRows(snapshotToRows(takeSnapshot()), new Map()).written;
  let inFlight: Promise<number> | undefined;
  let again = false;
  let stopped = false;

  const writeOnce = async (): Promise<number> => {
    const diff = diffRows(snapshotToRows(takeSnapshot()), written);
    if (!diff.upserts.length && !diff.deletes.length) return 0;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // In batches, so one statement never carries an unbounded parameter list.
      for (let i = 0; i < diff.upserts.length; i += 500) {
        const batch = diff.upserts.slice(i, i + 500);
        const params: unknown[] = [];
        const values = batch.map((r, j) => {
          params.push(r.store, r.key, JSON.stringify(r.value));
          return `($${j * 3 + 1}, $${j * 3 + 2}, $${j * 3 + 3}::jsonb, now())`;
        });
        await client.query(
          `INSERT INTO records (store, key, value, updated_at) VALUES ${values.join(", ")}
           ON CONFLICT (store, key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
          params
        );
      }
      for (let i = 0; i < diff.deletes.length; i += 500) {
        const batch = diff.deletes.slice(i, i + 500);
        await client.query(
          "DELETE FROM records WHERE (store, key) IN (SELECT * FROM unnest($1::text[], $2::text[]))",
          [batch.map((d) => d.store), batch.map((d) => d.key)]
        );
      }
      await client.query("COMMIT");
      written = diff.written;
      return diff.upserts.length + diff.deletes.length;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  };

  // One write at a time; a request that arrives during a write runs one more
  // write after it, so nothing changed meanwhile is left behind.
  const flush = (): Promise<number> => {
    if (inFlight) {
      again = true;
      return inFlight;
    }
    inFlight = (async () => {
      let total = 0;
      try {
        do {
          again = false;
          total += await writeOnce();
        } while (again);
      } finally {
        inFlight = undefined;
      }
      return total;
    })();
    return inFlight;
  };

  const safeFlush = () => {
    flush().catch((err: Error) => log(`[data] write to postgres failed, will retry: ${err.message}`));
  };

  let scheduled = false;
  onPersistRequest(() => {
    if (scheduled || stopped) return;
    scheduled = true;
    setImmediate(() => {
      scheduled = false;
      safeFlush();
    });
  });

  const timer = setInterval(safeFlush, intervalMs);
  timer.unref();

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    onPersistRequest(undefined);
    process.removeListener("SIGTERM", onSignal);
    process.removeListener("SIGINT", onSignal);
    try {
      // Until a write finds nothing new: a request that finished during the
      // previous write is in the next one.
      while ((await flush()) > 0);
    } finally {
      await lockClient.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]).catch(() => {});
      lockClient.release();
      await pool.end();
    }
  };

  const onSignal = () => {
    log("[data] stopping: writing pending changes to postgres");
    new Promise((resolve) => setTimeout(resolve, drainMs))
      .then(stop)
      .then(() => log("[data] last write to postgres done"))
      .catch((err: Error) => log(`[data] last write to postgres failed: ${err.message}`))
      .finally(() => process.exit(0));
  };
  if (handleSignals) {
    process.once("SIGTERM", onSignal);
    process.once("SIGINT", onSignal);
    // Next's own handler exits as soon as the HTTP server closes, which can be
    // before the write above finishes and lose the last second of changes.
    // NEXT_MANUAL_SIG_HANDLE turns it off (deploy/Dockerfile sets it).
    if (!process.env.NEXT_MANUAL_SIG_HANDLE) {
      log(
        "[data] WARNING: NEXT_MANUAL_SIG_HANDLE is not set, so stopping the server " +
          "can lose changes made in its last second. Set NEXT_MANUAL_SIG_HANDLE=true (the Runbook (Notion) §5)."
      );
    }
  }

  return { flush, stop };
}

/** True when Postgres answers. For GET /api/health. */
export async function databaseReachable(connectionString: string, timeoutMs = 2_000): Promise<boolean> {
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: timeoutMs });
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  } finally {
    await pool.end().catch(() => {});
  }
}
