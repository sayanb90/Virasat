import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { diffRows, rowsToSnapshot, snapshotToRows, rowId } from "@/lib/persistence/rows";
import { SNAPSHOT_FORMAT, SNAPSHOT_VERSION, type Snapshot } from "@/lib/persistence/snapshot";
import type { BillingAccount } from "@/lib/billing/accounts";

function snapshot(): Snapshot {
  return {
    format: SNAPSHOT_FORMAT,
    version: SNAPSHOT_VERSION,
    savedAt: "2026-12-04T00:00:00.000Z",
    auth: {
      users: [["user-1", { id: "user-1", email: "meera@example.com" }]],
      usersByEmail: [["meera@example.com", "user-1"]],
      socialNonces: [["nonce-1", 123]],
      recoveryFailures: [["user-1", 2]],
    } as unknown as Snapshot["auth"],
    vaults: [{ userId: "user-1", vault: { vaultItems: [], lastCheckInDate: "t" } as never }],
    outbox: {
      entries: [
        { idempotencyKey: "b", to: "x", subject: "newest", driver: "console", status: "sent", at: "2" },
        { idempotencyKey: "a", to: "x", subject: "oldest", driver: "console", status: "failed", at: "1" },
      ],
      seen: ["b"],
    },
    ledger: { entries: [{ eventId: "evt-1", type: "t", outcome: "applied", at: "1" }], applied: ["evt-1"] },
    contacts: [
      { type: "report", entryId: "c-2", at: "2", occurredAt: "2", reportId: "r-1", attemptId: "c-1", messageId: "m-1", result: "delivered" },
      { type: "attempt", entryId: "c-1", at: "1", role: "owner", id: "user-1", ownerId: "user-1", channel: "email", kind: "ladder", key: "b", provider: "console", messageId: "m-1", outcome: "accepted" },
    ],
    billing: [{ userId: "user-1", reference: "lc_1", state: "past_due" } as unknown as BillingAccount],
  };
}

describe("snapshot ↔ rows", () => {
  test("round-trips every store", () => {
    const snap = snapshot();
    const back = rowsToSnapshot(snapshotToRows(snap), snap.savedAt);
    assert.deepEqual(back, snap);
  });

  test("one record is one row", () => {
    const rows = snapshotToRows(snapshot());
    const stores = rows.map((r) => r.store).sort();
    assert.deepEqual(stores, [
      "auth.recoveryFailures",
      "auth.socialNonces",
      "auth.users",
      "auth.usersByEmail",
      "billing.account",
      "contact.entry",
      "contact.entry",
      "ledger.applied",
      "ledger.entry",
      "outbox.entry",
      "outbox.entry",
      "outbox.seen",
      "vault",
    ]);
  });

  test("an email added later gets a new row and leaves the earlier rows' keys alone", () => {
    const snap = snapshot();
    const before = snapshotToRows(snap).filter((r) => r.store === "outbox.entry");
    snap.outbox.entries.unshift({ idempotencyKey: "c", to: "x", subject: "newer", driver: "console", status: "sent", at: "3" });
    const after = snapshotToRows(snap).filter((r) => r.store === "outbox.entry");
    for (const row of before) {
      assert.deepEqual(after.find((r) => r.key === row.key)?.value, row.value);
    }
    assert.equal(after.length, before.length + 1);
  });

  test("keys keep their type: a number key comes back a number", () => {
    const back = rowsToSnapshot(snapshotToRows(snapshot()));
    assert.deepEqual(back.auth.socialNonces, [["nonce-1", 123]]);
  });

  test("an empty data set is an empty snapshot", () => {
    const back = rowsToSnapshot([]);
    assert.deepEqual(back.vaults, []);
    assert.deepEqual(back.outbox, { entries: [], seen: [] });
    assert.deepEqual(back.ledger, { entries: [], applied: [] });
  });
});

describe("diffRows", () => {
  test("writes only what changed, and deletes what is gone", () => {
    const snap = snapshot();
    const first = diffRows(snapshotToRows(snap), new Map());
    assert.equal(first.upserts.length, snapshotToRows(snap).length);
    assert.equal(first.deletes.length, 0);

    // Nothing changed: nothing to write.
    const same = diffRows(snapshotToRows(snap), first.written);
    assert.equal(same.upserts.length + same.deletes.length, 0);

    // One record changed and one removed.
    (snap.auth as unknown as Record<string, Array<[unknown, unknown]>>).recoveryFailures = [["user-1", 3]];
    (snap.auth as unknown as Record<string, Array<[unknown, unknown]>>).socialNonces = [];
    const next = diffRows(snapshotToRows(snap), first.written);
    assert.deepEqual(next.upserts.map(rowId), [rowId({ store: "auth.recoveryFailures", key: '"user-1"' })]);
    assert.deepEqual(next.deletes, [{ store: "auth.socialNonces", key: '"nonce-1"' }]);
  });
});
