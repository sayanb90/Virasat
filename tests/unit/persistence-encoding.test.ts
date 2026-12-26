/** Any string there can be, in a form Postgres takes, and back unchanged. The round trip through Postgres itself is in persistence-postgres.test.ts. */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { decodeText, encodeText, fromStored, storedKey, storedValue } from "@/lib/persistence/encoding";
import { diffRows, fromRowId, rowId, unitOf, type Row } from "@/lib/persistence/rows";

const STORABLE = /^[^\u0000\p{Surrogate}]*$/u;

describe("text for Postgres", () => {
  test("every possible 16-bit unit, alone and in the middle of a word, comes back as it was", () => {
    for (let u = 0; u <= 0xffff; u++) {
      for (const s of [String.fromCharCode(u), `a${String.fromCharCode(u)}0000b`]) {
        const stored = encodeText(s);
        assert.match(stored, STORABLE, u.toString(16));
        assert.equal(decodeText(stored), s, u.toString(16));
      }
    }
  });

  test("ordinary text, in any script and with whole emoji, is stored as it is", () => {
    for (const s of ["Meera", "मीरा शर्मा", "👩‍👩‍👧", "a\tb\nc", 'say "\\u0000"', ""]) assert.equal(encodeText(s), s);
  });

  test("different strings never become the same one", () => {
    const tricky = ["\uFFFF0000", "\u0000", "\uFFFF", "\uFFFFffff", "\uFFFFffff0000", "\uFFFF\u0000", "\ud83d", "\uFFFFd83d"];
    assert.equal(new Set(tricky.map(encodeText)).size, tricky.length);
    for (const s of tricky) assert.equal(decodeText(encodeText(s)), s);
  });

  test("a whole record: values, field names, both kinds of key", () => {
    const value = { "na\u0000me": "x\ud83d", list: ["\udc00", 1, null, true, { deep: "\uFFFF" }], typed: "\\u0000" };
    for (const [store, key] of [
      ["auth.emailCodes", JSON.stringify("signup:a\u0000b\ud83d")],
      ["outbox.seen", "k\u0000\ud83d\uFFFF"],
    ]) {
      const stored = { store, key: storedKey(store, key), value: JSON.parse(storedValue(JSON.stringify(value))) };
      assert.match(stored.key + storedValue(JSON.stringify(value)), STORABLE);
      assert.doesNotMatch(stored.key + JSON.stringify(stored.value), /[^\\]\\u(0000|d[89a-f])/);
      assert.deepEqual(fromStored(stored), { store, key, value });
    }
  });
});

describe("rows the writer has to take apart", () => {
  test("a key with a NUL is deleted by its whole key", () => {
    const row = { store: "outbox.seen", key: "a\u0000b", value: true };
    assert.deepEqual(diffRows([], diffRows([row], new Map()).written).deletes, [{ store: "outbox.seen", key: "a\u0000b" }]);
    assert.deepEqual(fromRowId(rowId(row)), { store: row.store, key: row.key });
  });

  test("a record that cannot become JSON is reported to be written, and never as deleted", () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    const before = diffRows([{ store: "vault", key: "u", value: 1 }, { store: "vault", key: "v", value: 1 }], new Map()).written;
    const d = diffRows([{ store: "vault", key: "u", value: loop }, { store: "vault", key: "v", value: 2 }], before);
    assert.deepEqual(d.upserts.map((r) => r.key), ["u", "v"]);
    assert.deepEqual(d.deletes, []);
    assert.equal(d.written.has(rowId({ store: "vault", key: "u" })), false);
  });

  test("what belongs together", () => {
    const rows: Row[] = [
      { store: "auth.users", key: '"u1"', value: { id: "u1" } },
      { store: "auth.usersByEmail", key: '"a@example.com"', value: "u1" },
      { store: "auth.sessions", key: '"h1"', value: { userId: "u1" } },
      { store: "auth.refreshTokens", key: '"h2"', value: { userId: "u1" } },
      { store: "auth.recoveryFailures", key: '"u1"', value: 2 },
      { store: "vault", key: "u1", value: {} },
      { store: "billing.account", key: "u1", value: { userId: "u1", reference: "lc_1" } },
      { store: "ledger.entry", key: "0000000000", value: { eventId: "e1", reference: "lc_1" } },
      { store: "ledger.applied", key: "e1", value: true },
      { store: "ledger.applied", key: "e2", value: true },
      { store: "outbox.seen", key: "k", value: true },
    ];
    assert.deepEqual(rows.map((r) => unitOf(r, () => rows).replace("\u0000", "/")), [
      ...Array(5).fill("account:u1"),
      "vault:u1",
      ...Array(3).fill("billing:u1"),
      "row:ledger.applied/e2",
      "row:outbox.seen/k",
    ]);
  });
});
