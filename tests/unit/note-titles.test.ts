/**
 * Note titles are encrypted on the device (SCRUM-39): the server refuses a
 * plaintext title, a note saved before the change is re-encrypted on the
 * Owner's next unlock, and no stored audit entry quotes a title.
 *
 * The client helpers (lib/vault/notes.ts) run against the real routes,
 * in-process, as a signed-in Owner.
 */
// The browser crypto helpers reach for window.crypto.
const g = globalThis as { window?: unknown };
if (!g.window) g.window = globalThis;

import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import * as flows from "@/lib/auth/flows";
import { authStore } from "@/lib/auth/store";
import { buildNewAccount, buildRecoveryKit } from "@/lib/crypto/account";
import { generateChestKey as generateVaultKey } from "@/lib/crypto/aes-gcm";
import { MockZeroKnowledgeDatabase, resetVaultsForTesting, vaultFor, type VaultItemRecord } from "@/lib/state/mockDatabase";
import {
  fetchNotes,
  fetchStoredNotes,
  NoteRefused,
  restoreNote,
  saveNote,
  UNREADABLE_TITLE,
} from "@/lib/vault/notes";
import { ensureBillingAccount, resetBillingAccounts } from "@/lib/billing/accounts";
import { quietConsole, resetServer } from "./harness";

const ROOT = path.resolve(__dirname, "..", "..");
type Handler = (req: Request) => Promise<Response> | Response;

const realFetch = globalThis.fetch;
let restoreConsole: () => void;
let userId: string;
let vaultKey: CryptoKey;

/** fetch, answered by the route handlers, as this Owner. */
function serveAs(token: string): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://legacrypt.test");
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${token}`);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(path.join(ROOT, "app", url.pathname, "route.ts")) as Record<string, Handler>;
    return mod[method](new Request(url, { ...init, headers }));
  }) as typeof fetch;
}

beforeEach(async () => {
  restoreConsole = quietConsole();
  resetServer();
  resetVaultsForTesting();
  const email = "meera@example.com";
  assert.ok((await flows.startSignup(email)).ok);
  const verified = flows.verifySignupCode({ email, code: authStore.lastCodesForTesting.get(email)! });
  assert.ok(verified.ok);
  const account = await buildNewAccount("Mango-River-Lamp-42");
  const done = await flows.completeSignup({
    signupTicket: verified.data.signupTicket,
    name: "Meera",
    ...account.send,
    recovery: (await buildRecoveryKit(account.vaultKeyBytes)).send,
  });
  assert.ok(done.ok);
  userId = authStore.usersByEmail.get(email)!;
  serveAs(done.data.accessToken);
  vaultKey = await generateVaultKey();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  restoreConsole();
});

/** A note as an app from before SCRUM-39 stored it: the title in plaintext. */
function legacyNote(id: string, title: string): VaultItemRecord {
  return {
    id,
    title,
    subcategoryId: "banks.nominees",
    mimeType: "text/plain",
    ciphertextHex: "ab",
    ivHex: "cd",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    assignedBeneficiaryIds: ["ben-1"],
  };
}

const stored = () => JSON.stringify(vaultFor(userId).toSnapshot());

describe("note titles", () => {
  test("a saved note's title reaches the server only as ciphertext, and reads back on the device", async () => {
    await saveNote({ title: "HDFC locker", subcategoryId: "banks.nominees", body: "Key with Ravi" }, vaultKey);
    assert.ok(!stored().includes("HDFC locker"), "the plaintext title reached the server");
    const [note] = await fetchNotes(vaultKey);
    assert.equal(note.title, "HDFC locker");
  });

  test("when a plan has ended, the note screen is given the reason, not a vague failure", async () => {
    const keys = ["BILLING_DRIVER", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"];
    const before = keys.map((k) => process.env[k]);
    keys.forEach((k, i) => (process.env[k] = i ? "x" : "razorpay"));
    ensureBillingAccount(userId).state = "grace";
    try {
      await assert.rejects(
        saveNote({ title: "New", subcategoryId: "banks.nominees", body: "" }, vaultKey),
        (err: unknown) => err instanceof NoteRefused && /Your plan has ended/.test(err.message)
      );
    } finally {
      resetBillingAccounts();
      keys.forEach((k, i) => {
        if (before[i] === undefined) delete process.env[k];
        else process.env[k] = before[i];
      });
    }
  });

  test("the server refuses a plaintext title, and a note without an encrypted one", async () => {
    const post = (body: unknown) =>
      fetch("/api/vault", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const base = { subcategoryId: "banks.nominees", ciphertextHex: "ab", ivHex: "cd" };
    assert.equal((await post({ ...base, title: "HDFC locker", titleCiphertextHex: "ef", titleIvHex: "01" })).status, 400);
    assert.equal((await post(base)).status, 400);
    assert.equal(vaultFor(userId).getVaultItems().length, 0);
  });

  test("the first unlock after the upgrade re-encrypts every legacy title and the server drops the plaintext", async () => {
    vaultFor(userId).addVaultItem(legacyNote("note-1", "SBI nomination"));
    vaultFor(userId).addVaultItem(legacyNote("note-2", "Will — Mr Sharma"));
    assert.ok(stored().includes("SBI nomination"));

    const notes = await fetchNotes(vaultKey);
    assert.deepEqual(notes.map((n) => n.title).sort(), ["SBI nomination", "Will — Mr Sharma"]);
    assert.ok(!stored().includes("SBI nomination"), "a plaintext title is still stored");
    assert.ok(!stored().includes("Mr Sharma"), "a plaintext title is still stored");

    // The rest of the note is untouched.
    const item = vaultFor(userId).getVaultItem("note-1")!;
    assert.equal(item.title, undefined);
    assert.equal(item.ciphertextHex, "ab");
    assert.deepEqual(item.assignedBeneficiaryIds, ["ben-1"]);

    // And the next unlock reads the encrypted title.
    assert.equal((await fetchNotes(vaultKey))[0].title.length > 0, true);
  });

  test("a backup never carries a plaintext title", async () => {
    vaultFor(userId).addVaultItem(legacyNote("note-1", "SBI nomination"));
    const records = await fetchStoredNotes(vaultKey);
    assert.ok(!JSON.stringify(records).includes("SBI nomination"));
    assert.ok(records.every((r) => !("title" in r) && r.titleCiphertextHex));
  });

  test("restoring a backup made before titles were encrypted seals them before upload", async () => {
    assert.equal(await restoreNote(legacyNote("note-9", "Locker 447"), vaultKey), true);
    assert.ok(!stored().includes("Locker 447"));
    assert.equal((await fetchNotes(vaultKey))[0].title, "Locker 447");
  });

  test("a title that will not decrypt reads as untitled instead of breaking the list", async () => {
    await saveNote({ title: "Mutual funds", subcategoryId: "assets.savings", body: "" }, vaultKey);
    const other = await generateVaultKey();
    assert.equal((await fetchNotes(other))[0].title, UNREADABLE_TITLE);
  });

  test("stored audit entries from before the change lose the titles they quoted", () => {
    const vault = new MockZeroKnowledgeDatabase();
    const snap = vault.toSnapshot();
    const old = { id: "a", action: "Ciphertext Blob Uploaded", category: "ZeroKnowledgeSync", timestamp: "9:00:00 AM 1/1/2026" };
    snap.auditLogs = [
      { ...old, details: "Stored note 'HDFC locker' (banks.nominees) as AES-256-GCM ciphertext." },
      { ...old, details: "Re-encrypted note 'Will — Mr Sharma's' and replaced the stored ciphertext." },
      { ...old, details: "Purged ciphertext record 'SBI nomination'" },
      { ...old, details: "Safety timer resumed." },
    ];
    const loaded = JSON.stringify(MockZeroKnowledgeDatabase.fromSnapshot(snap).toSnapshot().auditLogs);
    for (const title of ["HDFC locker", "Mr Sharma", "SBI nomination"]) assert.ok(!loaded.includes(title), title);
    assert.ok(loaded.includes("Safety timer resumed."));
  });
});
