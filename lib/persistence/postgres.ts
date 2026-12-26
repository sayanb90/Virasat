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
 * When a write is refused because of what is in it, the records are written
 * apart until the refused ones are found. Those wait, with the ones that
 * belong to them (`unitOf` in ./rows), and are tried again every minute;
 * everything else is saved as usual. When the database itself does not
 * answer, everything waits in memory and is tried again every second.
 * Meanwhile the routes do not tell anyone "saved" (`whenSaved` in
 * lib/auth/http.ts) and GET /api/health reports it.
 *
 * One server process per database. Start-up takes a Postgres advisory lock
 * and refuses to run if another process holds it, so two servers can never
 * overwrite each other's records. That fits one VPS; more than one process
 * needs the stores to query Postgres directly, behind the same seams.
 *
 * What the database holds is what the stores hold: password hashes, wrapped
 * keys and vault ciphertext, never a password or a vault key.
 */

import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { serverHmac } from "../auth/secrets";
import { restoreSnapshot, takeSnapshot } from "./snapshot";
import { diffRows, fromRowId, LIST_STORES, rowId, rowsToSnapshot, snapshotToRows, unitOf, type Row } from "./rows";
import { fromStored, storedKey, storedValue } from "./encoding";
import { migrate } from "./migrations";
import { onPersistRequest, setSaving, type Saving } from "./signal";

/** Any fixed number; it only has to be the same in every legaCrypt process. */
const LOCK_ID = 0x56495241; // "VIRA"

/** Which server process loaded this database last. Not one of the stores: ignored when loading. */
const RUN = { store: "server", key: "run" };

/** A record that was refused is tried again this often: each try costs a failed transaction. */
const RETRY_REFUSED_MS = 60_000;

/** How long a route waits for a save before it says "not saved". */
const SAVE_WAIT_MS = 10_000;

/** A write that takes longer than this has hung. The largest record Postgres takes needs a few seconds. */
const WORK_LIMIT_MS = 120_000;

/** One statement carries at most this many rows, and about this many characters. */
const BATCH_ROWS = 500;
const BATCH_CHARS = 16_000_000;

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
  /** On a signal, how long to go on trying the last write if the database does not answer. */
  lastWriteMs?: number;
  /** Milliseconds, only ever going up. Tests move it. */
  clock?: () => number;
}

/** One row to write (`json`), or to delete (`json` null). `json` undefined: it cannot be turned into JSON. */
interface Change {
  id: string;
  store: string;
  key: string;
  json: string | null | undefined;
}

/** Records that could not be saved, and those waiting with them. */
interface Waiting {
  since: number;
  retryAt: number;
}

/** The code Postgres gave the error, if the error is Postgres's own ("EPIPE" and its like are Node's). */
function sqlState(err: unknown): string | undefined {
  const code = String((err as { code?: string }).code ?? "");
  return /^(?!E[A-Z]{4}$)[0-9A-Z]{5}$/.test(code) ? code : undefined;
}

/** What to call an error in the log. Its message can quote the record, so that is never logged for one. */
const codeOf = (err: unknown) => (err as { code?: string }).code ?? (err as Error).name;

/**
 * SQLSTATE classes that say something about the database, not the record:
 * connection, read-only or broken transaction, sign-in, conflict, missing
 * table or permission, locks, shutting down, disk. Splitting the write would
 * not help. (53 is resources; 53200, out of memory, can be one huge record.)
 */
const DATABASE_WIDE = /^(08|25|28|3D|40|42|53[013]|55|57|58)/;

export async function startPostgresPersistence(
  connectionString: string,
  {
    intervalMs = 1_000,
    log = console.info,
    handleSignals = true,
    drainMs = 1_000,
    lastWriteMs = 20_000,
    clock = () => performance.now(),
  }: PostgresOptions = {}
): Promise<PostgresPersistence> {
  const pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 5_000, keepAlive: true });
  // Errors on idle connections (a database restart) must not crash the server;
  // the next flush reports and retries.
  pool.on("error", (err) => log(`[data] postgres connection error: ${err.message}`));

  /**
   * Runs `work` on a connection that may drop at any moment. A connection in
   * use reports a drop to its own listener, not the pool's; with none, Node
   * ends the process, and everything unsaved with it. A database that hangs
   * counts as one that does not answer, or it would hold up every later write.
   */
  const withClient = async <T>(work: (client: PoolClient) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
    let broken: Error | undefined;
    const onError = (err: Error) => (broken = err);
    client.on("error", onError);
    let timer: NodeJS.Timeout | undefined;
    try {
      const working = work(client);
      const hung = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          working.catch(() => {});
          reject(new Error("the database did not finish in time"));
        }, WORK_LIMIT_MS);
      });
      return await Promise.race([working, hung]);
    } catch (err) {
      // Without an SQLSTATE the connection's state is unknown: do not reuse it.
      if (!sqlState(err)) broken ??= err as Error;
      throw err;
    } finally {
      clearTimeout(timer);
      client.removeListener("error", onError);
      client.release(broken);
    }
  };

  /* --- One server per database ---------------------------------------- */

  const runId = randomUUID();
  let lockClient: PoolClient | undefined;
  let displaced = false;

  /** Takes the lock on a connection of its own, or throws. */
  const takeLock = async (): Promise<PoolClient> => {
    const client = await pool.connect();
    // The lock lives as long as this connection. When it drops, the next write takes it again.
    client.on("error", (err) => {
      if (lockClient !== client) return;
      lockClient = undefined;
      client.release(err);
    });
    try {
      const { rows } = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_ID]);
      if (!rows[0]?.ok) {
        throw new Error(
          "Another legaCrypt server is already using this database. Run one API process per database (the Runbook (Notion) §5)."
        );
      }
      return client;
    } catch (err) {
      client.release(err as Error);
      throw err;
    }
  };

  /**
   * Before every write. After the database restarted the lock is taken
   * again, but only if no other server started on this database in between:
   * then what is in memory here is out of date, and writing it would undo
   * that server's changes.
   */
  const holdLock = async () => {
    // One at a time: a second try would find the lock held, by the first.
    if (!displaced && !lockClient) await (relocking ??= lockAgain().finally(() => (relocking = undefined)));
    if (displaced) throw new Error("another legaCrypt server has used this database since. Restart this one: its unsaved changes are lost");
  };
  let relocking: Promise<void> | undefined;
  const lockAgain = async () => {
    const client = await takeLock();
    try {
      const { rows } = await client.query<{ id: string }>("SELECT value#>>'{}' AS id FROM records WHERE store = $1 AND key = $2", [RUN.store, RUN.key]);
      if (rows[0]?.id === runId) lockClient = client;
      else displaced = true;
    } finally {
      if (lockClient !== client) client.release(true);
    }
  };

  /** What the database holds: rowId → JSON. */
  let written: Map<string, string>;
  try {
    lockClient = await takeLock();
    const applied = await migrate(lockClient);
    if (applied.length) log(`[data] applied migrations: ${applied.join(", ")}`);

    const { rows: stored } = await lockClient.query<Row>("SELECT store, key, value FROM records WHERE store <> $1", [RUN.store]);
    const rows: Row[] = [];
    for (const raw of stored) {
      const row = fromStored(raw);
      // Saved by an older version under another spelling of the same key.
      const key = storedKey(row.store, row.key);
      if (key !== raw.key) await lockClient.query("UPDATE records SET key = $3 WHERE store = $1 AND key = $2", [raw.store, raw.key, key]);
      rows.push(row);
    }
    restoreSnapshot(rowsToSnapshot(rows));
    await lockClient.query(
      "INSERT INTO records (store, key, value) VALUES ($1, $2, to_jsonb($3::text)) ON CONFLICT (store, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
      [RUN.store, RUN.key, runId]
    );
    log(`[data] loaded ${rows.length} record${rows.length === 1 ? "" : "s"} from postgres`);

    written = diffRows(snapshotToRows(takeSnapshot()), new Map()).written;
    // The lists are numbered in memory. If one has a gap in the database (an
    // entry that could not be saved), the numbers differ: compare with what
    // is really there, so the first write closes it.
    for (const id of [...written.keys()]) if (LIST_STORES.has(fromRowId(id).store)) written.delete(id);
    for (const row of rows) if (LIST_STORES.has(row.store)) written.set(rowId(row), JSON.stringify(row.value));
  } catch (err) {
    const client = lockClient;
    lockClient = undefined;
    client?.release(true);
    await pool.end();
    throw err;
  }

  /* --- Writing --------------------------------------------------------- */

  const refused = new Map<string, Waiting>();
  /** Units to try again at the next write whatever the time, because someone is waiting for the answer. */
  const retryNow = new Set<string>();
  let unsavedSince: number | undefined;

  const write = async (client: PoolClient, changes: Change[]) => {
    let params: string[] = [];
    let chars = 0;
    const send = async () => {
      if (!params.length) return;
      const values = Array.from({ length: params.length / 3 }, (_, j) => `($${j * 3 + 1}, $${j * 3 + 2}, $${j * 3 + 3}::jsonb, now())`);
      await client.query(
        `INSERT INTO records (store, key, value, updated_at) VALUES ${values.join(", ")}
         ON CONFLICT (store, key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
        params
      );
      params = [];
      chars = 0;
    };
    for (const c of changes) {
      if (c.json === null) continue;
      if (c.json === undefined) throw new RangeError("This record cannot be turned into JSON.");
      const json = storedValue(c.json);
      if (chars + json.length > BATCH_CHARS) await send();
      params.push(c.store, storedKey(c.store, c.key), json);
      chars += json.length;
      if (params.length >= BATCH_ROWS * 3) await send();
    }
    await send();
    const gone = changes.filter((c) => c.json === null);
    for (let i = 0; i < gone.length; i += BATCH_ROWS) {
      const batch = gone.slice(i, i + BATCH_ROWS);
      await client.query("DELETE FROM records WHERE (store, key) IN (SELECT * FROM unnest($1::text[], $2::text[]))", [
        batch.map((d) => d.store),
        batch.map((d) => storedKey(d.store, d.key)),
      ]);
    }
  };

  /** All of these changes, or none. `keep` false: only find out whether they would be accepted. */
  const transaction = (changes: Change[], keep = true) =>
    withClient(async (client) => {
      await client.query("BEGIN");
      try {
        await write(client, changes);
        await client.query(keep ? "COMMIT" : "ROLLBACK");
      } catch (err) {
        // Without a code the connection is being dropped, which rolls back too.
        if (sqlState(err)) await client.query("ROLLBACK").catch(() => {});
        throw err;
      }
    });

  const commit = async (changes: Change[]) => {
    await transaction(changes);
    for (const c of changes) {
      if (c.json === null) written.delete(c.id);
      else written.set(c.id, c.json!);
    }
  };

  /**
   * Is it the record's fault? A record too large for Postgres ends the
   * connection without a code, just as a restart does, so then ask: a
   * database that answers has refused the record.
   */
  const refusedForContent = async (err: unknown): Promise<boolean> => {
    const code = sqlState(err);
    if (code) return !DATABASE_WIDE.test(code);
    return withClient((c) => c.query("SELECT 1")).then(() => true, () => false);
  };

  /** Writes each unit that can be written, halving until the refused ones stand alone. */
  const writeApart = async (units: Array<[string, Change[]]>, since: number): Promise<number> => {
    const changes = units.flatMap(([, c]) => c);
    try {
      await commit(changes);
      for (const [name] of units) refused.delete(name);
      return changes.length;
    } catch (err) {
      if (!(await refusedForContent(err))) throw err;
      if (units.length > 1) {
        const half = units.length >> 1;
        return (await writeApart(units.slice(0, half), since)) + (await writeApart(units.slice(half), since));
      }
      const name = units[0][0];
      await report(changes, err);
      refused.set(name, { since: refused.get(name)?.since ?? since, retryAt: clock() + RETRY_REFUSED_MS });
      return 0;
    }
  };

  /** Says which record is refused: its store and a keyed hash of its key, never the key or what is in it. */
  const report = async (changes: Change[], reason: unknown) => {
    const bad: string[] = [];
    for (const c of changes) {
      await transaction([c], false).catch((err) => bad.push(`${label(c)} (${codeOf(err)})`));
    }
    if (!bad.length) bad.push(`${changes.map(label).join(", ")} together (${codeOf(reason)})`);
    log(`[data] could not save ${bad.join(", ")}: NOT in the database, kept in memory, trying again every minute. Everything else is saved.`);
  };
  const label = (c: Change) => `${c.store} #${serverHmac("record", c.id).slice(0, 12)}`;

  const writeOnce = async (): Promise<number> => {
    const rows = snapshotToRows(takeSnapshot());
    const diff = diffRows(rows, written);
    const changes: Change[] = [
      ...diff.upserts.map((r) => ({ id: rowId(r), store: r.store, key: r.key, json: diff.written.get(rowId(r)) })),
      ...diff.deletes.map((d) => ({ id: rowId(d), ...d, json: null })),
    ];
    if (!changes.length) {
      refused.clear();
      unsavedSince = undefined;
      return 0;
    }
    unsavedSince ??= clock();

    const values = new Map(diff.upserts.map((r) => [rowId(r), r.value]));
    const unit = (c: Change) =>
      unitOf({ store: c.store, key: c.key, value: c.json === null ? JSON.parse(written.get(c.id)!) : values.get(c.id) }, () => rows);

    // The usual case: nothing is set aside, and everything goes in one transaction.
    let ready = changes;
    const due: Array<[string, Change[]]> = [];
    if (refused.size) {
      const held = Map.groupBy(changes, unit);
      ready = [];
      for (const [name, theirs] of held) {
        const w = refused.get(name);
        if (!w) ready.push(...theirs);
        else if (retryNow.has(name) || clock() >= w.retryAt) due.push([name, theirs]);
      }
      for (const name of refused.keys()) if (!held.has(name)) refused.delete(name);
    }

    await holdLock();
    let total = 0;
    if (ready.length) {
      try {
        await commit(ready);
        total += ready.length;
      } catch (err) {
        if (!(await refusedForContent(err))) throw err;
        const units = [...Map.groupBy(ready, unit)];
        // The whole has just been refused, so start with its halves.
        const half = units.length >> 1;
        for (const part of half ? [units.slice(0, half), units.slice(half)] : [units]) total += await writeApart(part, unsavedSince);
      }
    }
    unsavedSince = undefined;
    for (const one of due) total += await writeApart([one], clock());
    return total;
  };

  // One write at a time; a request that arrives during a write runs one more
  // write after it, so nothing changed meanwhile is left behind.
  let inFlight: Promise<number> | undefined;
  let again = false;
  let stopped = false;
  let failingSince: number | undefined;
  let lastLogged = 0;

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
        if (failingSince !== undefined) log("[data] writing to postgres again; everything that waited is saved");
        failingSince = undefined;
      } catch (err) {
        unsavedSince ??= clock();
        // Every second for hours would fill the log: the first, then one a minute.
        if (failingSince === undefined || clock() - lastLogged >= 60_000) {
          lastLogged = clock();
          log(`[data] write to postgres failed, will retry: ${(err as Error).message || codeOf(err)}`);
        }
        failingSince ??= clock();
        throw err;
      } finally {
        inFlight = undefined;
      }
      return total;
    })();
    return inFlight;
  };

  const safeFlush = () => void flush().catch(() => {});

  /* --- What the routes and the health check ask ------------------------- */

  const inTime = (answer: Promise<boolean>): Promise<boolean> => {
    let timer: NodeJS.Timeout;
    const late = new Promise<boolean>((resolve) => (timer = setTimeout(resolve, SAVE_WAIT_MS, false)));
    return Promise.race([answer.catch(() => false), late]).finally(() => clearTimeout(timer));
  };

  const api: Saving = {
    working: () =>
      stopped || failingSince !== undefined
        ? Promise.resolve(false)
        : inTime(holdLock().then(() => withClient((c) => c.query("SELECT 1"))).then(() => true)),
    saved: (userId) => {
      const own = ["vault", "account", "billing"].map((unit) => `${unit}:${userId}`);
      for (const name of own) if (refused.has(name)) retryNow.add(name);
      return inTime(
        flush()
          .finally(() => own.forEach((name) => retryNow.delete(name)))
          .then(() => !own.some((name) => refused.has(name)))
      );
    },
    waitingMs: () => {
      const since = [...refused.values()].map((w) => w.since);
      if (unsavedSince !== undefined) since.push(unsavedSince);
      return since.length ? clock() - Math.min(...since) : 0;
    },
  };
  setSaving(api);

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

  const close = async (tryForMs: number) => {
    if (stopped) return;
    // From here `working` says no, so nobody is told "saved" for a change
    // that would come after the last write.
    stopped = true;
    clearInterval(timer);
    onPersistRequest(undefined);
    process.removeListener("SIGTERM", onSignal);
    process.removeListener("SIGINT", onSignal);
    try {
      const giveUpAt = Date.now() + tryForMs;
      for (const name of refused.keys()) retryNow.add(name);
      // Until a write finds nothing new: a request that finished during the
      // previous write is in the next one.
      for (;;) {
        try {
          if ((await flush()) === 0) break;
        } catch (err) {
          if (Date.now() >= giveUpAt || displaced) throw err;
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }
      if (refused.size) throw new Error(`${refused.size} record(s) could not be saved and are lost; they are named above`);
    } finally {
      const client = lockClient;
      lockClient = undefined;
      await client?.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]).catch(() => {});
      client?.release(true);
      await pool.end();
      setSaving(undefined);
    }
  };
  const stop = () => close(0);

  const onSignal = () => {
    log("[data] stopping: writing pending changes to postgres");
    new Promise((resolve) => setTimeout(resolve, drainMs))
      .then(() => close(lastWriteMs))
      .then(
        () => {
          log("[data] last write to postgres done");
          process.exit(0);
        },
        (err: Error) => {
          log(`[data] last write to postgres FAILED, changes are lost: ${err.message}`);
          process.exit(1);
        }
      );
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
