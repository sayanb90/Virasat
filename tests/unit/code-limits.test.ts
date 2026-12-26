/**
 * Emailed codes: how many one address gets and how often it may be guessed,
 * whatever network the requests come from (lib/auth/codeLimits.ts), and that
 * nobody can be shut out for good.
 */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import * as flows from "@/lib/auth/flows";
import { authStore } from "@/lib/auth/store";
import { advanceClockForTesting } from "@/lib/auth/clock";
import { CODE_LIMITS } from "@/lib/auth/codeLimits";
import type { CodePurpose } from "@/lib/auth/types";
import { buildNewAccount, buildRecoveryKit, recoveryVerifier } from "@/lib/crypto/account";
import { listOutbox } from "@/lib/email/outbox";
import { replaceHandover } from "@/lib/handover/release";
import { resetVaultsForTesting, vaultFor } from "@/lib/state/mockDatabase";
import { lastCode, quietConsole, resetServer, serveApiInProcess } from "./harness";

const EMAIL = "meera@example.com";
const WITNESS = "ravi@example.com";
const LINK = "link-ravi-0123456789abcdef";
const ENOUGH_CODES = /already sent several codes/;
const ENOUGH_WRONG = /Too many wrong codes have been entered/;
const BILLING = { BILLING_DRIVER: "razorpay", RAZORPAY_KEY_ID: "k", RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "w" };

type Answer = Record<string, unknown> & { status: number; accessToken: string; error?: string };
let network = 0;
/** From a network never seen before, unless one is given. */
async function post(path: string, body: unknown, token?: string, from = `2001:db8:${(++network).toString(16)}:1::1`): Promise<Answer> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": from, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { ...(await res.json()), status: res.status };
}

let restore: () => void;
let kitCode = "";
let authKeyHex = "";
let deviceId = "";

serveApiInProcess();
beforeEach(async () => {
  restore = quietConsole();
  resetServer();
  resetVaultsForTesting();
  Object.assign(process.env, BILLING);
  await flows.startSignup(EMAIL);
  const verified = flows.verifySignupCode({ email: EMAIL, code: lastCode(EMAIL) });
  assert.ok(verified.ok);
  const account = await buildNewAccount("Mango-River-Lamp-42");
  const kit = await buildRecoveryKit(account.vaultKeyBytes);
  kitCode = kit.code;
  authKeyHex = account.send.authKeyHex;
  const made = await flows.completeSignup({ signupTicket: verified.data.signupTicket, name: "Meera", ...account.send, recovery: kit.send });
  assert.ok(made.ok);
  const { publicKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const phone = await flows.enrolDevice(flows.sessionForToken(made.data.accessToken)!, {
    name: "Phone", platform: "ios", pin: "482915", signingPublicKey: await crypto.subtle.exportKey("jwk", publicKey),
  });
  assert.ok(phone.ok);
  deviceId = phone.data.deviceId!;
  const userId = authStore.usersByEmail.get(EMAIL)!;
  vaultFor(userId).addWitness({ id: "w", name: "Ravi", email: WITNESS, linkId: LINK, createdAt: "t" } as never);
  await replaceHandover(userId, vaultFor(userId), {
    serverPiece: "a".repeat(32), witnessPieceHash: "1".repeat(64), beneficiaryPieceHash: "2".repeat(64), sealed: { ciphertextHex: "ab", ivHex: "cd" },
  });
  authStore.codeCounts.clear();
});
afterEach(() => {
  for (const k of Object.keys(BILLING)) delete process.env[k];
  restore();
});

/** One way to be sent a code, and to try one. `right` is what a right code is answered with. */
interface Way {
  email: string;
  send(from?: string): Promise<Answer>;
  guess(code: string, from?: string): Promise<Answer>;
  right: number;
}
function bySession(start: (from?: string) => Promise<Answer>): Way {
  let token = "";
  return {
    email: EMAIL,
    async send(from) {
      const r = await start(from);
      if (r.status === 200) token = r.accessToken;
      return r;
    },
    guess: (code, from) => post("/api/auth/code", { code }, token, from),
    right: 200,
  };
}
const WAYS: Record<CodePurpose, () => Way> = {
  signup: () => ({
    email: "new@example.com",
    send: (from) => post("/api/auth/signup/start", { email: "new@example.com" }, undefined, from),
    guess: (code, from) => post("/api/auth/signup/verify", { email: "new@example.com", code }, undefined, from),
    right: 200,
  }),
  billing: () => ({
    email: EMAIL,
    send: (from) => post("/api/billing/web/start", { email: EMAIL }, undefined, from),
    guess: (code, from) => post("/api/billing/web/verify", { email: EMAIL, code }, undefined, from),
    right: 200,
  }),
  confirm: () => ({
    email: WITNESS,
    send: (from) => post("/api/handover/code", { link: LINK }, undefined, from),
    guess: (code, from) => post("/api/handover/confirm", { link: LINK, code, piece: "b".repeat(32) }, undefined, from),
    right: 409, // past the code; the piece in this test is not the real one
  }),
  "new-device": () => bySession((from) => post("/api/auth/login", { email: EMAIL, authKeyHex }, undefined, from)),
  reset: () => bySession((from) => post("/api/auth/recovery/device/start", { email: EMAIL, deviceId }, undefined, from)),
  recover: () => bySession((from) => post("/api/auth/recovery/kit/start", { email: EMAIL }, undefined, from)),
};
const wrong = (email: string) => String((Number(lastCode(email)) + 1) % 1_000_000).padStart(6, "0");

/** Wrong codes, asking for a new one whenever a code is used up, until refused. */
async function guessUntilRefused(way: Way, from?: string): Promise<{ counted: number; last: Answer }> {
  let counted = 0;
  for (let i = 0; i < 100; i++) {
    if (i % 5 === 0) {
      const sent = await way.send(from);
      if (sent.status !== 200) return { counted, last: sent };
    }
    const r = await way.guess(wrong(way.email), from);
    if (r.status !== 400) return { counted, last: r };
    counted++;
  }
  throw new Error(`${counted} wrong codes and never refused`);
}
const emailsTo = (email: string) => listOutbox().filter((e) => e.to === email && e.idempotencyKey.startsWith("code:")).length;

for (const purpose of Object.keys(WAYS) as CodePurpose[]) {
  describe(`codes for "${purpose}", from ever new networks`, () => {
    test("take so many wrong guesses and no more, not even the right one, until the window ends", async () => {
      const way = WAYS[purpose]();
      const { counted, last } = await guessUntilRefused(way);
      assert.equal(counted, CODE_LIMITS.wrong);
      assert.equal(last.status, 429);
      assert.match(last.error!, ENOUGH_WRONG);
      assert.equal((await way.guess(lastCode(way.email))).status, 429, "the right code, now");
      assert.match((await way.send()).error!, ENOUGH_WRONG, "and no email with a code that could not be used");

      advanceClockForTesting(CODE_LIMITS.windowMs);
      assert.equal((await way.send()).status, 200, "open again by itself");
      assert.equal((await way.guess(lastCode(way.email))).status, way.right);
    });

    test("send so many emails and no more, and the last one still works", async () => {
      const way = WAYS[purpose]();
      const before = emailsTo(way.email);
      for (let i = 0; i < 20; i++) await way.send();
      assert.equal(emailsTo(way.email) - before, CODE_LIMITS.emails);
      assert.equal((await way.guess(lastCode(way.email))).status, way.right);
      const spent = await way.send();
      assert.equal(spent.status, 429);
      assert.match(spent.error!, ENOUGH_CODES);
      advanceClockForTesting(CODE_LIMITS.windowMs);
      assert.equal((await way.send()).status, 200);
    });

    test("are still counted after a restart", async () => {
      const way = WAYS[purpose]();
      await guessUntilRefused(way);
      authStore.restore(JSON.parse(JSON.stringify(authStore.toSnapshot())));
      assert.equal((await way.guess(lastCode(way.email))).status, 429);
    });
  });
}

describe("a stranger who knows only the address", () => {
  const strangers = ["signup", "billing", "recover"] as const;

  test("cannot use up what the Owner needs to sign in or to reset on their phone", async () => {
    for (const purpose of strangers) await guessUntilRefused(WAYS[purpose]());
    for (const purpose of ["new-device", "reset"] as const) {
      const way = WAYS[purpose]();
      assert.equal((await way.send()).status, 200, purpose);
      const r = await way.guess(lastCode(EMAIL));
      assert.equal(r.status, 200, purpose);
    }
  });

  test("on one network leaves enough emails and tries for the Owner on another", async () => {
    for (const purpose of strangers) {
      const theirs = WAYS[purpose]();
      for (let i = 0; i < 20; i++) await theirs.send("203.0.113.9");
      for (let i = 0; i < 20; i++) await theirs.guess("000000", "203.0.113.9");
      const owner = WAYS[purpose]();
      assert.equal((await owner.send("198.51.100.4")).status, 200, purpose);
      assert.equal((await owner.guess(lastCode(owner.email), "198.51.100.4")).status, 200, purpose);
    }
  });

  test("cannot fill the Owner's inbox", async () => {
    const before = listOutbox().filter((e) => e.to === EMAIL).length;
    for (let i = 0; i < 30; i++) {
      await post("/api/auth/signup/start", { email: EMAIL });
      await post("/api/auth/recovery/kit/start", { email: EMAIL });
    }
    assert.equal(listOutbox().filter((e) => e.to === EMAIL).length - before, 2 * CODE_LIMITS.emails);
  });
});

describe("what is left behind", () => {
  test("codes, sessions and counts that are over are dropped", async () => {
    for (let i = 0; i < 5; i++) await post("/api/auth/signup/start", { email: `person${i}@example.com` });
    await post("/api/auth/recovery/kit/start", { email: EMAIL });
    advanceClockForTesting(CODE_LIMITS.windowMs);
    await post("/api/auth/signup/start", { email: "later@example.com" });
    assert.deepEqual([...authStore.emailCodes.keys()], ["signup:later@example.com"]);
    assert.deepEqual([...authStore.codeCounts.keys()], ["emails|signup:later@example.com"]);
    assert.equal(authStore.sessions.size, 0);
  });
});

describe("wrong Recovery Kit codes", () => {
  async function tryKit(code: string) {
    authStore.codeCounts.clear(); // the emails are not what is counted here
    const s = await post("/api/auth/recovery/kit/start", { email: EMAIL });
    const c = await post("/api/auth/code", { code: lastCode(EMAIL) }, s.accessToken);
    return post("/api/auth/recovery/kit/begin", { verifierHex: code }, c.accessToken);
  }

  test("stop after five, and open again the next day, not only through us", async () => {
    for (let i = 0; i < 5; i++) assert.equal((await tryKit("00".repeat(32))).status, 401);
    const right = await recoveryVerifier(kitCode);
    const refused = await tryKit(right);
    assert.equal(refused.status, 429);
    assert.match(refused.error!, /try again tomorrow/);
    advanceClockForTesting(24 * 3_600_000);
    assert.equal((await tryKit(right)).status, 200);
  });

  test("counted by an older server, without a time, do not shut anyone out", async () => {
    authStore.recoveryFailures.set(authStore.usersByEmail.get(EMAIL)!, 5);
    assert.equal((await tryKit(await recoveryVerifier(kitCode))).status, 200);
  });
});
