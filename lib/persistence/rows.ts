/**
 * legaCrypt - A snapshot of every store, as database rows, and back.
 *
 * Each record is one row: (store, key, value). A change to one account,
 * vault or email touches one row, not the whole data set. The stores keep
 * working in memory; lib/persistence/postgres.ts writes the rows that
 * changed and loads them all at start.
 *
 * Pure: no database, no I/O. That is what lets the mapping be tested on its
 * own (tests/unit/persistence-rows.test.ts).
 */

import type { AuthSnapshot } from "../auth/store";
import type { ContactEntry } from "../contact/log";
import type { BillingAccount } from "../billing/accounts";
import type { Snapshot } from "./snapshot";
import { SNAPSHOT_FORMAT, SNAPSHOT_VERSION } from "./snapshot";

export interface Row {
  store: string;
  key: string;
  value: unknown;
}

/** The one string that identifies a row, for diffing. */
export const rowId = (row: Pick<Row, "store" | "key">) => `${row.store}\u0000${row.key}`;

const AUTH = "auth.";

/**
 * Lists are stored oldest first, keyed by position. These lists only ever
 * grow at the front (newest first in memory), so an entry keeps its key for
 * life and a new email or webhook adds one row.
 */
function listRows(store: string, newestFirst: unknown[]): Row[] {
  const n = newestFirst.length;
  return newestFirst.map((value, i) => ({ store, key: String(n - 1 - i).padStart(10, "0"), value }));
}

function listFrom(rows: Row[]): unknown[] {
  return [...rows].sort((a, b) => b.key.localeCompare(a.key)).map((r) => r.value);
}

export function snapshotToRows(snap: Snapshot): Row[] {
  const rows: Row[] = [];
  for (const [name, pairs] of Object.entries(snap.auth)) {
    for (const [k, v] of pairs) rows.push({ store: AUTH + name, key: JSON.stringify(k), value: v });
  }
  for (const { userId, vault } of snap.vaults) rows.push({ store: "vault", key: userId, value: vault });
  rows.push(...listRows("outbox.entry", snap.outbox.entries));
  for (const key of snap.outbox.seen) rows.push({ store: "outbox.seen", key, value: true });
  rows.push(...listRows("ledger.entry", snap.ledger.entries));
  for (const id of snap.ledger.applied) rows.push({ store: "ledger.applied", key: id, value: true });
  for (const account of snap.billing ?? []) rows.push({ store: "billing.account", key: account.userId, value: account });
  rows.push(...listRows("contact.entry", snap.contacts ?? []));
  return rows;
}

export function rowsToSnapshot(rows: Row[], savedAt = new Date().toISOString()): Snapshot {
  const by = new Map<string, Row[]>();
  for (const row of rows) {
    const list = by.get(row.store);
    if (list) list.push(row);
    else by.set(row.store, [row]);
  }
  const take = (store: string) => by.get(store) ?? [];

  const auth: Record<string, Array<[unknown, unknown]>> = {};
  for (const [store, list] of by) {
    if (!store.startsWith(AUTH)) continue;
    auth[store.slice(AUTH.length)] = list.map((r) => [JSON.parse(r.key), r.value]);
  }

  return {
    format: SNAPSHOT_FORMAT,
    version: SNAPSHOT_VERSION,
    savedAt,
    auth: auth as AuthSnapshot,
    vaults: take("vault").map((r) => ({ userId: r.key, vault: r.value as Snapshot["vaults"][number]["vault"] })),
    outbox: {
      entries: listFrom(take("outbox.entry")) as Snapshot["outbox"]["entries"],
      seen: take("outbox.seen").map((r) => r.key),
    },
    ledger: {
      entries: listFrom(take("ledger.entry")) as Snapshot["ledger"]["entries"],
      applied: take("ledger.applied").map((r) => r.key),
    },
    billing: take("billing.account").map((r) => r.value as BillingAccount),
    contacts: listFrom(take("contact.entry")) as ContactEntry[],
  };
}

export interface RowDiff {
  upserts: Row[];
  deletes: Array<Pick<Row, "store" | "key">>;
  /** The serialised value of every current row, to diff the next flush against. */
  written: Map<string, string>;
}

/** What changed since `written`: rows to write, and rows that no longer exist. */
export function diffRows(rows: Row[], written: Map<string, string>): RowDiff {
  const next = new Map<string, string>();
  const upserts: Row[] = [];
  for (const row of rows) {
    const id = rowId(row);
    const json = JSON.stringify(row.value);
    next.set(id, json);
    if (written.get(id) !== json) upserts.push(row);
  }
  const deletes: RowDiff["deletes"] = [];
  for (const id of written.keys()) {
    if (next.has(id)) continue;
    const [store, key] = id.split("\u0000");
    deletes.push({ store, key });
  }
  return { upserts, deletes, written: next };
}
