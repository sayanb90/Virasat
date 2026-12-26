/**
 * Deleting an account (SCRUM-404), through the real route, on a server full
 * of other people's data.
 */
const g = globalThis as { window?: unknown };
if (!g.window) g.window = globalThis;

import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { authStore } from "@/lib/auth/store";
import { resetClockForTesting } from "@/lib/auth/clock";
import { ensureBillingAccount, getBillingAccount, resetBillingAccounts } from "@/lib/billing/accounts";
import { loginProof } from "@/lib/crypto/account";
import { deleteAccount } from "@/lib/account/delete";
import { createStubDriver } from "@/lib/billing/drivers/stub";
import type { BillingDriver } from "@/lib/billing/types";
import { generateMockDb, type SeededAccount } from "@/lib/dev/mockDb";
import { sendMockEmails } from "@/lib/dev/mockEmails";
import { sentForTesting } from "@/lib/email";
import { listOutbox, resetOutbox } from "@/lib/email/outbox";
import { takeSnapshot } from "@/lib/persistence/snapshot";
import { existingVault, resetVaultsForTesting } from "@/lib/state/mockDatabase";
import { lastCode, quietConsole, requests, resetServer, serveApiInProcess } from "./harness";

const PASSWORD = "Mango-River-Lamp-42";
let restore: () => void;
let accounts: SeededAccount[];
let leaving: SeededAccount;

beforeEach(async () => {
  restore = quietConsole();
  resetServer();
  resetVaultsForTesting();
  resetOutbox();
  resetBillingAccounts();
  serveApiInProcess();
  accounts = (await generateMockDb({ inbox: "tester@example.com", password: PASSWORD })).accounts;
  leaving = accounts.find((a) => a.stage === "urgent")!;
});
afterEach(() => {
  delete process.env.LEGACRYPT_E2E;
  resetClockForTesting();
  restore();
});

type Answer = { status: number; error?: string; accessToken?: string };
async function post(path: string, body: unknown, token?: string): Promise<Answer> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
}
const proof = async (password: string) =>
  (await loginProof(password, authStore.userByEmail(leaving.email)!.kdf)).authKeyHex;

async function signIn(): Promise<string> {
  const pending = await post("/api/auth/login", { email: leaving.email, authKeyHex: await proof(PASSWORD) });
  const full = await post("/api/auth/code", { code: lastCode(leaving.email) }, pending.accessToken);
  assert.equal(full.status, 200, full.error);
  return full.accessToken!;
}
const remove = async (token: string, password = PASSWORD) =>
  post("/api/auth/account/delete", { currentAuthKeyHex: await proof(password) }, token);

describe("deleting an account", () => {
  test("leaves nothing of them in any store, and everyone else as they were", async () => {
    await sendMockEmails(accounts);
    const token = await signIn();
    const user = authStore.userByEmail(leaving.email)!;
    ensureBillingAccount(user.id);
    // One of everything that is not there yet.
    await post("/api/auth/recovery/kit/start", { email: leaving.email });
    await post("/api/auth/login", { email: leaving.email, authKeyHex: "00".repeat(32) });
    authStore.recoveryFailures.set(user.id, 1);
    authStore.addIdentity({ provider: "google", subject: "s-1", userId: user.id, email: leaving.email } as never);
    authStore.linkTickets.set("t", { userId: user.id, identity: { provider: "google", subject: "s-1", email: null }, expiresAt: 1 });
    authStore.devices.set("dev-x", { id: "dev-x", userId: user.id } as never);
    authStore.pushTokens.set("dev-x", { token: "push-token-x", platform: "android", updatedAt: "" });
    const vault = existingVault(user.id)!;
    const marks = [user.id, leaving.email, user.name, "dev-x", "push-token-x", ...vault.getBeneficiaries().map((b) => b.id), ...vault.getWitnesses().map((w) => w.id)];
    const before = JSON.stringify(takeSnapshot());
    for (const mark of marks) assert.ok(before.includes(mark), `the test needs ${mark} to be somewhere first`);
    const others = accounts.filter((a) => a !== leaving).map((a) => [a.userId, JSON.stringify(existingVault(a.userId)!.toSnapshot())]);

    assert.equal((await remove(token)).status, 200);

    // The keys of emails already sent stay, so that none is sent twice: they
    // hold our own ids, never a name or an address.
    const snap = takeSnapshot();
    const kept = { ...snap, outbox: { entries: snap.outbox.entries.map((e) => ({ ...e, idempotencyKey: "" })) } };
    for (const [store, value] of Object.entries({ ...kept, ...kept.auth, auth: null })) {
      for (const mark of marks) assert.ok(!JSON.stringify(value).includes(mark), `${mark} is still in ${store}`);
    }
    for (const key of snap.outbox.seen) assert.ok(!key.includes("@") && !key.includes(user.name), key);
    assert.equal(authStore.users.size, accounts.length - 1);
    for (const [id, was] of others) assert.equal(JSON.stringify(existingVault(id)!.toSnapshot()), was);
  });

  test("the last email says so, and the same address can start again", async () => {
    const token = await signIn();
    process.env.LEGACRYPT_E2E = "1"; // keeps what was sent; put back by afterEach
    sentForTesting().length = 0;
    assert.equal((await remove(token)).status, 200);
    assert.deepEqual(sentForTesting().map((m) => [m.to.email, m.subject]), [[leaving.email, "Your legaCrypt account is deleted"]]);
    assert.equal((await post("/api/auth/password/change", {}, token)).status, 401, "the session is over");
    assert.equal((await post("/api/auth/signup/start", { email: leaving.email })).status, 200);
    assert.match(lastCode(leaving.email), /^\d{6}$/);
    assert.equal(listOutbox().some((e) => e.subject.includes("already have")), false);
  });

  test("needs the password: an unlocked phone is not enough, and guessing locks it", async () => {
    const token = await signIn();
    for (let i = 0; i < 5; i += 1) assert.equal((await remove(token, `Wrong-${i}`)).status, 403);
    assert.equal((await remove(token)).status, 429);
    assert.ok(authStore.userByEmail(leaving.email));
  });

  test("not while the family is waiting for a handover, even one that begins at the last moment", async () => {
    const token = await signIn();
    const vault = existingVault(leaving.userId)!;
    const release = { id: "r", startedAt: new Date().toISOString() };
    vault.getRelease = () => release as never;
    assert.equal((await remove(token)).status, 409);

    ensureBillingAccount(leaving.userId).providerSubscriptionId = "sub_1";
    let begun = false;
    vault.getRelease = () => (begun ? (release as never) : undefined) as never;
    const slow: BillingDriver = {
      ...createStubDriver(),
      async cancelSubscription(id) {
        begun = true;
        return { ok: true, data: { providerSubscriptionId: id, status: "cancelled" } };
      },
    };
    const session = [...authStore.sessions.values()].find((s) => s.userId === leaving.userId)!;
    const r = await deleteAccount(session, await proof(PASSWORD), slow);
    assert.equal(r.ok, false);
    assert.ok(authStore.userByEmail(leaving.email));
  });

  test("a plan is stopped first; if that fails, nothing is deleted", async () => {
    await signIn();
    const session = [...authStore.sessions.values()].find((s) => s.userId === leaving.userId)!;
    const account = ensureBillingAccount(leaving.userId);
    account.providerSubscriptionId = "sub_now";
    account.replaced = ["sub_old"];
    const stopped: string[] = [];
    const driver = (works: boolean): BillingDriver => ({
      ...createStubDriver(),
      async cancelSubscription(id) {
        if (works) stopped.push(id);
        return works ? { ok: true, data: { providerSubscriptionId: id, status: "cancelled" } } : { ok: false, error: "down" };
      },
      async fetchSubscription(id) {
        return { ok: true, data: { providerSubscriptionId: id, status: "active" } };
      },
    });
    const refused = await deleteAccount(session, await proof(PASSWORD), driver(false));
    assert.equal(!refused.ok && refused.status, 502);
    assert.ok(authStore.userByEmail(leaving.email) && existingVault(leaving.userId) && getBillingAccount(leaving.userId));
    assert.equal((await deleteAccount(session, await proof(PASSWORD), driver(true))).ok, true);
    assert.deepEqual(stopped.sort(), ["sub_now", "sub_old"]);
    assert.equal(getBillingAccount(leaving.userId), undefined);
    assert.ok(requests.length > 0);
  });
});
