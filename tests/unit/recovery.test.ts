/**
 * Who may set a new password after "Forgot your password?", through the real
 * routes: only a phone and a code both proved, or a Recovery Kit recovery that
 * was proved, waited its 72 hours and was not stopped.
 */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import * as flows from "@/lib/auth/flows";
import { authStore } from "@/lib/auth/store";
import { advanceClockForTesting } from "@/lib/auth/clock";
import type { SessionPurpose, SessionRecord } from "@/lib/auth/types";
import { buildNewAccount, buildRecoveryKit, loginProof, recoveryVerifier } from "@/lib/crypto/account";
import { POST as resetRoute } from "@/app/api/auth/password/reset/route";
import { lastCode, quietConsole, resetServer, serveApiInProcess } from "./harness";

const EMAIL = "meera@example.com";
const PASSWORD = "Mango-River-Lamp-42";
const NEW_PASSWORD = "Peacock-Feather-Blue-9";
const HOUR = 3_600_000;

type Answer = Record<string, unknown> & { status: number; accessToken: string; stage: string };
async function post(path: string, body: unknown = {}, token?: string, method = "POST"): Promise<Answer> {
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
  });
  return { ...(await res.json()), status: res.status };
}

let restore: () => void;
let kitCode = "";
let ownerToken = "";
/** A new password and a new kit, as the app sends them. */
let replacement: Record<string, unknown>;

serveApiInProcess();
beforeEach(async () => {
  restore = quietConsole();
  resetServer();
  await post("/api/auth/signup/start", { email: EMAIL });
  const { signupTicket } = await post("/api/auth/signup/verify", { email: EMAIL, code: lastCode(EMAIL) });
  const account = await buildNewAccount(PASSWORD);
  const kit = await buildRecoveryKit(account.vaultKeyBytes);
  kitCode = kit.code;
  ownerToken = (await post("/api/auth/signup/complete", { signupTicket, name: "Meera", ...account.send, recovery: kit.send })).accessToken;
  const next = await buildNewAccount(NEW_PASSWORD);
  replacement = { ...next.send, recovery: (await buildRecoveryKit(next.vaultKeyBytes)).send };
});
afterEach(() => restore());

const stored = () => {
  const u = authStore.userByEmail(EMAIL)!;
  return JSON.stringify([u.authHash, u.wrappedVaultKey, u.recovery]);
};
async function canSignIn(password: string): Promise<boolean> {
  const { authKeyHex } = await loginProof(password, authStore.userByEmail(EMAIL)!.kdf);
  return (await post("/api/auth/login", { email: EMAIL, authKeyHex })).status === 200;
}
/** Email code confirmed; the Recovery Kit not yet asked for. */
async function confirmedCode(): Promise<Answer> {
  const started = await post("/api/auth/recovery/kit/start", { email: EMAIL });
  return post("/api/auth/code", { code: lastCode(EMAIL) }, started.accessToken);
}
async function begin(): Promise<{ recoveryToken: string; cancelToken: string }> {
  const s = await confirmedCode();
  const held = await post("/api/auth/recovery/kit/begin", { verifierHex: await recoveryVerifier(kitCode) }, s.accessToken);
  assert.equal(held.status, 200, JSON.stringify(held));
  return { recoveryToken: held.recoveryToken as string, cancelToken: authStore.lastCancelTokensForTesting.get(EMAIL)! };
}

describe("a Recovery Kit recovery", () => {
  test("with only the emailed code confirmed can do nothing but give the kit code", async () => {
    const before = stored();
    const s = await confirmedCode();
    assert.equal(s.stage, "pending");
    assert.deepEqual(s.needs, ["recovery-kit"]);
    assert.equal((await post("/api/auth/password/reset", replacement, s.accessToken)).status, 403);
    assert.equal((await post("/api/vault", undefined, s.accessToken, "GET")).status, 403);
    assert.equal((await post("/api/auth/code", { code: "000000" }, s.accessToken)).status, 409);
    assert.equal((await post("/api/auth/code/resend", {}, s.accessToken)).status, 409);
    assert.equal((await post("/api/auth/device/challenge", {}, s.accessToken)).status, 409);
    assert.equal(stored(), before);
    assert.equal(await canSignIn(PASSWORD), true);
  });

  test("cannot give the kit code before the emailed one", async () => {
    const s = await post("/api/auth/recovery/kit/start", { email: EMAIL });
    const r = await post("/api/auth/recovery/kit/begin", { verifierHex: await recoveryVerifier(kitCode) }, s.accessToken);
    assert.equal(r.status, 403);
    assert.equal(authStore.recoveries.size, 0);
  });

  test("is held for 72 hours, then sets the password once", async () => {
    const { recoveryToken } = await begin();
    advanceClockForTesting(72 * HOUR - 60_000);
    assert.equal((await post("/api/auth/recovery/kit/complete", { recoveryToken })).status, 425);
    advanceClockForTesting(60_000);
    const first = await post("/api/auth/recovery/kit/complete", { recoveryToken });
    const second = await post("/api/auth/recovery/kit/complete", { recoveryToken });
    assert.equal(first.stage, "reset");
    const done = await post("/api/auth/password/reset", replacement, first.accessToken);
    assert.equal(done.stage, "full", JSON.stringify(done));
    assert.equal(await canSignIn(NEW_PASSWORD), true);
    assert.equal(await canSignIn(PASSWORD), false);
    // The other copy of the same recovery is over too.
    assert.notEqual((await post("/api/auth/password/reset", replacement, second.accessToken)).status, 200);
    assert.equal((await post("/api/auth/recovery/kit/complete", { recoveryToken })).status, 410);
  });

  test("stopped after the hold, before the password is set, sets nothing", async () => {
    const { recoveryToken, cancelToken } = await begin();
    advanceClockForTesting(72 * HOUR);
    const s = await post("/api/auth/recovery/kit/complete", { recoveryToken });
    const before = stored();
    assert.equal((await post("/api/auth/recovery/kit/cancel", { cancelToken })).status, 200);
    assert.equal((await post("/api/auth/password/reset", replacement, s.accessToken)).status, 403);
    assert.equal(stored(), before);
  });

  test("stopped while the new password is still arriving, sets nothing", async () => {
    const { recoveryToken, cancelToken } = await begin();
    advanceClockForTesting(72 * HOUR);
    const s = await post("/api/auth/recovery/kit/complete", { recoveryToken });
    const before = stored();
    // The route has let the request in; its body comes in two halves.
    const bytes = new TextEncoder().encode(JSON.stringify(replacement));
    let finish = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice(0, 100));
        finish = () => {
          c.enqueue(bytes.slice(100));
          c.close();
        };
      },
    });
    const answer = resetRoute(
      new Request("http://legacrypt.test/api/auth/password/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.accessToken}` },
        body,
        duplex: "half",
      } as RequestInit)
    );
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(flows.cancelRecovery(cancelToken).ok);
    finish();
    assert.equal((await answer).status, 403);
    assert.equal(stored(), before);
  });

  test("ends when the Owner makes a new Recovery Kit", async () => {
    const { recoveryToken } = await begin();
    const kit = await buildRecoveryKit(crypto.getRandomValues(new Uint8Array(32)));
    assert.equal((await post("/api/auth/recovery-kit", kit.send, ownerToken, "PUT")).status, 200);
    advanceClockForTesting(72 * HOUR);
    assert.equal((await post("/api/auth/recovery/kit/complete", { recoveryToken })).status, 410);
  });
});

describe("the key settings of a new password", () => {
  test("are the server's: an app cannot sign up, change or reset with weaker ones", async () => {
    const weak = { ...(replacement.kdf as object), memoryKiB: 19_456 };
    await post("/api/auth/signup/start", { email: "new@example.com" });
    const { signupTicket } = await post("/api/auth/signup/verify", { email: "new@example.com", code: lastCode("new@example.com") });
    const signUp = (kdf: unknown) => post("/api/auth/signup/complete", { ...replacement, signupTicket, name: "New", kdf });
    assert.equal((await signUp(weak)).status, 400);
    assert.equal((await signUp(replacement.kdf)).status, 200);

    const { authKeyHex } = await loginProof(PASSWORD, authStore.userByEmail(EMAIL)!.kdf);
    const change = await post("/api/auth/password/change", { ...replacement, kdf: weak, currentAuthKeyHex: authKeyHex }, ownerToken);
    assert.equal(change.status, 400);

    const { recoveryToken } = await begin();
    advanceClockForTesting(72 * HOUR);
    const s = await post("/api/auth/recovery/kit/complete", { recoveryToken });
    assert.equal((await post("/api/auth/password/reset", { ...replacement, kdf: weak }, s.accessToken)).status, 400);
  });
});

describe("a session, whatever it says it still needs", () => {
  /** Puts this session in the store in the place of a real one, and returns its token. */
  async function forged(change: Partial<SessionRecord>): Promise<string> {
    const started = await flows.startKitRecovery(EMAIL);
    assert.ok(started.ok);
    const { accessToken } = started.data;
    Object.assign(flows.sessionForToken(accessToken)!, change);
    return accessToken;
  }
  const PURPOSES: SessionPurpose[] = ["login", "reset-with-device", "recover-with-kit", "reset-after-recovery"];

  test("opens nothing when nothing was proved", async () => {
    const before = stored();
    for (const purpose of [...PURPOSES, "something-new" as SessionPurpose]) {
      const token = await forged({ purpose, needs: [] });
      assert.equal(flows.stageOf(flows.sessionForToken(token)!), "pending", purpose);
      assert.equal((await post("/api/auth/password/reset", replacement, token)).status, 403, purpose);
      assert.equal((await post("/api/vault", undefined, token, "GET")).status, 403, purpose);
    }
    assert.equal(stored(), before);
  });

  test("needs both the phone and the code on the phone's path", async () => {
    for (const proved of [["device"], ["email-code"]] as const) {
      const token = await forged({ purpose: "reset-with-device", needs: [], proved: [...proved] });
      assert.equal((await post("/api/auth/password/reset", replacement, token)).status, 403, proved[0]);
    }
  });

  test("is not a recovery without a finished one of the same account", async () => {
    const { recoveryToken } = await begin();
    const record = [...authStore.recoveries.values()][0];
    const as = (r: Partial<SessionRecord>) => forged({ purpose: "reset-after-recovery", needs: [], proved: ["recovery"], ...r });
    const refused = async (token: string, why: string) =>
      assert.equal((await post("/api/auth/password/reset", replacement, token)).status, 403, why);
    await refused(await as({}), "no record");
    await refused(await as({ recoveryId: "rec-unknown" }), "an unknown record");
    await refused(await as({ recoveryId: record.id }), "still on hold");
    advanceClockForTesting(72 * HOUR);
    record.userId = "someone-else";
    await refused(await as({ recoveryId: record.id }), "another account's");
    assert.ok(recoveryToken);
  });

  test("saved by an older server, which did not say what was proved, is over", async () => {
    for (const purpose of PURPOSES) {
      const token = await forged({ purpose, needs: [] });
      const snap = JSON.parse(JSON.stringify(authStore.toSnapshot()));
      for (const [, s] of snap.sessions) delete s.proved;
      authStore.restore(snap);
      assert.equal((await post("/api/auth/password/reset", replacement, token)).status, 401, purpose);
      assert.equal(flows.sessionForToken(token), null, purpose);
    }
  });

  test("saved and loaded by this server, goes on where it was", async () => {
    const { recoveryToken } = await begin();
    advanceClockForTesting(72 * HOUR);
    const s = await post("/api/auth/recovery/kit/complete", { recoveryToken });
    authStore.restore(JSON.parse(JSON.stringify(authStore.toSnapshot())));
    assert.equal((await post("/api/auth/password/reset", replacement, s.accessToken)).status, 200);
  });

  test("ended while its request was arriving does not come back", async () => {
    const session = flows.sessionForToken(ownerToken)!;
    flows.logout(session);
    assert.equal(flows.stageOf(session), "pending");
    assert.equal(flows.extend(session).ok, false);
    const started = await post("/api/auth/recovery/kit/start", { email: EMAIL });
    const pending = flows.sessionForToken(started.accessToken)!;
    flows.logout(pending);
    assert.equal(flows.verifySessionCode(pending, lastCode(EMAIL)).ok, false);
    assert.equal(authStore.sessions.size, 0);
  });
});
