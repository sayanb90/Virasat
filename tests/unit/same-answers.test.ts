/**
 * Nobody can find out who has an account. Every step someone can take knowing
 * only an address is answered the same for one with an account and one
 * without: the same bytes (tokens and times aside), the same status, the same
 * slow work, and the email only after the answer has gone.
 */
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import nodeCrypto from "node:crypto";
import * as flows from "@/lib/auth/flows";
import { authStore } from "@/lib/auth/store";
import { CODE_LIMITS } from "@/lib/auth/codeLimits";
import { buildNewAccount } from "@/lib/crypto/account";
import { listOutbox } from "@/lib/email/outbox";
import { lastCode, quietConsole, resetServer, serveApiInProcess } from "./harness";

const KNOWN = "meera@example.com";
const UNKNOWN = "nobod@example.com";
const BILLING = { BILLING_DRIVER: "razorpay", RAZORPAY_KEY_ID: "k", RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "w" };

let network = 0;
let restore: () => void;
serveApiInProcess();
beforeEach(async () => {
  restore = quietConsole();
  resetServer();
  Object.assign(process.env, BILLING);
  await flows.startSignup(KNOWN);
  const v = flows.verifySignupCode({ email: KNOWN, code: lastCode(KNOWN) });
  assert.ok(v.ok);
  const account = await buildNewAccount("Mango-River-Lamp-42");
  assert.ok((await flows.completeSignup({ signupTicket: v.data.signupTicket, name: "Meera", ...account.send })).ok);
  authStore.codeCounts.clear();
});
afterEach(() => {
  mock.restoreAll();
  for (const k of Object.keys(BILLING)) delete process.env[k];
  restore();
});

interface Said {
  status: number;
  /** The body as sent, with tokens, salts and times blanked. */
  text: string;
  token: string;
}
async function ask(path: string, body: unknown, token?: string, method = "POST"): Promise<Said> {
  const res = await fetch(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": `2001:db8:${(++network).toString(16)}:1::1`,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return {
    status: res.status,
    text: text
      .replace(/"accessToken":"[\w-]{43}"/, '"accessToken":"…"')
      .replace(/"accessExpiresAt":\d{13}/, '"accessExpiresAt":…')
      .replace(/"saltHex":"[0-9a-f]{32}"/, '"saltHex":"…"'),
    token: (JSON.parse(text) as { accessToken: string }).accessToken,
  };
}

/** Takes the same steps with both addresses, and compares every answer and how much slow hashing it took. */
async function same(steps: (email: string, say: (what: string, said: Promise<Said>) => Promise<Said>) => Promise<void>) {
  const take = async (email: string) => {
    const heard: unknown[] = [];
    await steps(email, async (what, said) => {
      const slow = mock.method(nodeCrypto, "scryptSync");
      const answer = await said;
      heard.push({ what, status: answer.status, text: answer.text, slowHashes: slow.mock.callCount() });
      slow.mock.restore();
      return answer;
    });
    return heard;
  };
  const known = await take(KNOWN);
  assert.deepEqual(await take(UNKNOWN), known);
  return known as Array<{ what: string; status: number; text: string; slowHashes: number }>;
}
// Started inside `say`'s argument, so the count has to begin before the call: a lazy request.
const later = (go: () => Promise<Said>): Promise<Said> => new Promise((ok, no) => setImmediate(() => go().then(ok, no)));

describe("with an account or without one, the same answer to", () => {
  test("asking for the salt", async () => {
    const [said] = await same(async (email, say) => {
      await say("prelogin", later(() => ask("/api/auth/prelogin", { email })));
    });
    assert.equal(said.status, 200);
  });

  test("a wrong password, a malformed one and none at all, up to the lock", async () => {
    const heard = await same(async (email, say) => {
      await say("wrong", later(() => ask("/api/auth/login", { email, authKeyHex: "00".repeat(32) })));
      await say("malformed", later(() => ask("/api/auth/login", { email, authKeyHex: "zz" })));
      for (let i = 0; i < 4; i++) await say("none", later(() => ask("/api/auth/login", { email })));
    });
    assert.deepEqual(heard.map((h) => h.status), [401, 401, 401, 401, 401, 429]);
    assert.ok(heard.slice(0, 5).every((h) => h.slowHashes === 1));
  });

  test("every step of a Recovery Kit recovery, up to every limit", async () => {
    const heard = await same(async (email, say) => {
      const { token } = await say("start", later(() => ask("/api/auth/recovery/kit/start", { email })));
      await say("session", later(() => ask("/api/auth/session", undefined, token, "GET")));
      await say("kit too early", later(() => ask("/api/auth/recovery/kit/begin", { verifierHex: "00".repeat(32) }, token)));
      await say("password too early", later(() => ask("/api/auth/password/reset", {}, token)));
      await say("the notes", later(() => ask("/api/vault", undefined, token, "GET")));
      await say("a phone", later(() => ask("/api/auth/device/challenge", {}, token)));
      await say("a phone's proof", later(() => ask("/api/auth/device/prove", { method: "pin", pin: "123456" }, token)));
      await say("resend", later(() => ask("/api/auth/code/resend", {}, token)));
      await say("not a code", later(() => ask("/api/auth/code", { code: "x" }, token)));
      for (let i = 0; i < 7; i++) await say("wrong code", later(() => ask("/api/auth/code", { code: "00000" + i }, token)));
      for (let i = 0; i < CODE_LIMITS.emails; i++) await say("resend", later(() => ask("/api/auth/code/resend", {}, token)));
      await say("start again", later(() => ask("/api/auth/recovery/kit/start", { email })));
      await say("sign out", later(() => ask("/api/auth/logout", {}, token)));
      await say("signed out", later(() => ask("/api/auth/code/resend", {}, token)));
    });
    assert.deepEqual(heard.slice(0, 9).map((h) => h.status), [200, 200, 403, 403, 403, 409, 409, 200, 400]);
    assert.ok(!heard.some((h) => /Meera|meera@/.test(h.text)), "an address alone is told nothing about the account");
  });

  test("signing up, and trying a code", async () => {
    const heard = await same(async (email, say) => {
      for (let i = 0; i < CODE_LIMITS.emails + 1; i++) await say("start", later(() => ask("/api/auth/signup/start", { email })));
      for (let i = 0; i < 6; i++) await say("wrong code", later(() => ask("/api/auth/signup/verify", { email, code: "00000" + i })));
      await say("start", later(() => ask("/api/auth/signup/start", { email })));
    });
    assert.equal(heard.at(-1)!.status, 429);
  });

  test("the plans page, and trying a code there", async () => {
    await same(async (email, say) => {
      for (let i = 0; i < CODE_LIMITS.emails + 1; i++) await say("start", later(() => ask("/api/billing/web/start", { email })));
      for (let i = 0; i < 6; i++) await say("wrong code", later(() => ask("/api/billing/web/verify", { email, code: "00000" + i })));
    });
  });

  test("a reset on a phone that is not the account's", async () => {
    const [said] = await same(async (email, say) => {
      await say("start", later(() => ask("/api/auth/recovery/device/start", { email, deviceId: "dev-0123456789abcdef" })));
    });
    assert.equal(said.status, 404);
  });
});

test("the email is sent after the answer, so sending one does not take the caller longer", async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const next = require("next/server") as { after: (job: unknown) => void };
  const jobs: Array<() => Promise<void>> = [];
  mock.method(next, "after", (job: () => Promise<void>) => void jobs.push(job));
  for (const path of ["/api/auth/recovery/kit/start", "/api/auth/signup/start", "/api/billing/web/start"]) {
    const before = listOutbox().length;
    assert.equal((await ask(path, { email: KNOWN })).status, 200);
    assert.equal(listOutbox().length, before, `${path} waited for its email`);
    assert.ok(jobs.length > 0);
    for (const job of jobs.splice(0)) await job();
    assert.equal(listOutbox().length, before + 1, path);
  }
});

test("no email goes to an address without an account, but the sign-up code", async () => {
  for (const path of ["/api/auth/recovery/kit/start", "/api/billing/web/start"]) await ask(path, { email: UNKNOWN });
  assert.ok(!listOutbox().some((e) => e.to === UNKNOWN));
  await ask("/api/auth/signup/start", { email: UNKNOWN });
  assert.equal(listOutbox().filter((e) => e.to === UNKNOWN).length, 1);
});
