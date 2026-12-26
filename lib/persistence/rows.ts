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

/** The stores kept as numbered lists. A missing number would shift the later ones. */
export const LIST_STORES: ReadonlySet<string> = new Set(["outbox.entry", "ledger.entry", "contact.entry"]);

/** `{store, key}` back from a rowId. A key may hold any character; a store's name never has a NUL. */
export function fromRowId(id: string): Pick<Row, "store" | "key"> {
  const at = id.indexOf("\u0000");
  return { store: id.slice(0, at), key: id.slice(at + 1) };
}

export interface RowDiff {
  /** A row that cannot even be turned into JSON is here too, and is not in `written`. */
  upserts: Row[];
  deletes: Array<Pick<Row, "store" | "key">>;
  /** The serialised value of every current row, to diff the next flush against. */
  written: Map<string, string>;
}

/** What changed since `written`: rows to write, and rows that no longer exist. */
export function diffRows(rows: Row[], written: Map<string, string>): RowDiff {
  const next = new Map<string, string>();
  const current = new Set<string>();
  const upserts: Row[] = [];
  for (const row of rows) {
    const id = rowId(row);
    current.add(id);
    let json: string;
    try {
      json = JSON.stringify(row.value);
    } catch {
      // Longer than a string can be, or nested too deep. One such record must
      // not stop the others: the writer sets it aside like any other it cannot save.
      upserts.push(row);
      continue;
    }
    next.set(id, json);
    if (written.get(id) !== json) upserts.push(row);
  }
  const deletes: RowDiff["deletes"] = [];
  for (const id of written.keys()) if (!current.has(id)) deletes.push(fromRowId(id));
  return { upserts, deletes, written: next };
}

/**
 * The records that must be saved together or not at all, as a name they
 * share. Only used when a write is refused, to decide what waits with the
 * record that cannot be saved:
 *
 * - `account:<user>`: the Owner, the email they sign in with, their phones,
 *   sessions, refresh tokens and recoveries. Half of a sign-in would be a
 *   used refresh token without the one it was exchanged for, a new password
 *   with the old sessions alive, or an account no email leads to.
 * - `billing:<user>`: the account's plan, and which payments were applied to
 *   it. A payment marked as applied to a plan that was not saved would be
 *   refused when the provider sends it again, and lost.
 * - Everything else stands alone. The whole vault is one row, so a release,
 *   its pieces, the people named and the notes can never be half written.
 *   The record of emails sent does not wait for the vault: if the server
 *   dies in between, a warning or a family copy counted as sent is not sent
 *   twice, and the release goes on from the vault's last saved state.
 */
export function unitOf(row: Row, all: () => Row[]): string {
  const own = `row:${rowId(row)}`;
  const userId = (row.value as { userId?: unknown } | undefined)?.userId;
  switch (row.store) {
    case "vault":
      return `vault:${row.key}`;
    case "auth.users":
    case "auth.recoveryFailures":
      return `account:${JSON.parse(row.key)}`;
    case "auth.usersByEmail":
      return `account:${row.value}`;
    case "auth.identities":
    case "auth.devices":
    case "auth.sessions":
    case "auth.refreshTokens":
    case "auth.linkTickets":
    case "auth.recoveries":
      return userId ? `account:${userId}` : own;
    case "billing.account":
      return `billing:${row.key}`;
    case "ledger.applied":
    case "ledger.entry": {
      const rows = all();
      const eventId = row.store === "ledger.applied" ? row.key : (row.value as { eventId?: string }).eventId;
      const references = rows.filter((r) => r.store === "ledger.entry" && (r.value as { eventId?: string }).eventId === eventId).map((r) => (r.value as { reference?: string }).reference);
      const account = rows.find((r) => r.store === "billing.account" && references.includes((r.value as { reference?: string }).reference));
      return account ? `billing:${account.key}` : own;
    }
    default:
      return own;
  }
}
