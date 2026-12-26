/**
 * Every API route, checked from outside: who may call it, and what a caller
 * without the right session gets back.
 *
 * The routes are found on disk, so a new route.ts (or a new method in one)
 * fails here until it is added to ROUTES with the rule it follows. Nothing
 * can be added to the API open by accident.
 */

// The browser crypto helpers reach for window.crypto.
const g = globalThis as { window?: unknown };
if (!g.window) g.window = globalThis;

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import * as flows from "@/lib/auth/flows";
import { authStore } from "@/lib/auth/store";
import { buildNewAccount, buildRecoveryKit, loginProof } from "@/lib/crypto/account";
import { resetVaultsForTesting, vaultFor } from "@/lib/state/mockDatabase";
import { record as recordEmail } from "@/lib/email/outbox";
import { record as recordLedger, resetLedger } from "@/lib/billing/ledger";
import { LANGUAGES } from "@/lib/i18n/languages";
import { ensureBillingAccount, resetBillingAccounts } from "@/lib/billing/accounts";
import { effects, ENTITLEMENT_STATES } from "@/lib/billing/entitlement";
import { LIMITS } from "@/lib/auth/rateLimit";
import { quietConsole, resetServer } from "./harness";

const ROOT = path.resolve(__dirname, "..", "..");
const API = path.join(ROOT, "app", "api");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

/**
 * owner    a signed-in, unlocked Owner (requireSession's default)
 * pending  signed in, still confirming the phone (code, PIN, Face ID), or a
 *          Recovery Kit recovery that has not finished its hold
 * reset    may only set a new password: everything it needed is proved
 * session  any session at all (reading it, ending it)
 * public   no session by design; each says what it checks instead
 * test     the test harness only: 404 unless LEGACRYPT_E2E=1
 */
type Rule = "owner" | "pending" | "reset" | "session" | "public" | "test";
/** `answersAnyone`: needs nothing at all, and answers with nothing about anyone. */
type Entry = Rule | { rule: "public"; because: string; answersAnyone?: string[] };

const ROUTES: Record<string, Partial<Record<(typeof METHODS)[number], Entry>>> = {
  "/api/audit": { GET: "owner" },
  "/api/beneficiaries": { GET: "owner", POST: "owner", PATCH: "owner", DELETE: "owner" },
  "/api/billing": { GET: "owner" },
  "/api/billing/plans": { GET: "owner" },
  "/api/billing/subscription": { GET: "owner" },
  "/api/email": { GET: "owner" },
  "/api/email/webhook": { POST: { rule: "public", because: "Needs the secret we gave the email provider; without one configured, refuses everything" } },
  "/api/heartbeat": { GET: "owner", POST: "owner" },
  "/api/inherited": { GET: "owner" },
  "/api/push/register": { POST: "owner" },
  "/api/settings": { GET: "owner", PATCH: "owner" },
  "/api/witnesses": { GET: "owner", POST: "owner", PATCH: "owner", DELETE: "owner" },
  "/api/handover": { GET: "owner", PUT: "owner" },
  "/api/handover/family-copy": { PUT: "owner", DELETE: "owner" },
  "/api/vault": { GET: "owner", POST: "owner", DELETE: "owner" },
  "/api/auth/account/delete": { POST: "owner" },
  "/api/auth/devices": { GET: "owner", DELETE: "owner" },
  "/api/auth/device/enrol": { POST: "owner" },
  "/api/auth/extend": { POST: "owner" },
  "/api/auth/password/change": { POST: "owner" },
  "/api/auth/password/upgrade": { POST: "owner" },
  "/api/auth/recovery-kit": { PUT: "owner" },

  "/api/auth/code": { POST: "pending" },
  "/api/auth/code/resend": { POST: "pending" },
  "/api/auth/device/challenge": { POST: "pending" },
  "/api/auth/device/prove": { POST: "pending" },

  "/api/auth/password/reset": { POST: "reset" },
  "/api/auth/recovery/kit/begin": { POST: "pending" },

  "/api/auth/session": { GET: "session" },
  "/api/auth/logout": { POST: "session" },

  "/api/auth/prelogin": { POST: { rule: "public", because: "Answers the KDF settings for any address, real or not, so it reveals nothing" } },
  "/api/auth/login": { POST: { rule: "public", because: "Checks the password proof; a new phone still needs the emailed code" } },
  "/api/auth/signup/start": { POST: { rule: "public", because: "Sends a code to the address; nothing is created" } },
  "/api/auth/signup/verify": { POST: { rule: "public", because: "Checks the emailed code" } },
  "/api/auth/signup/complete": { POST: { rule: "public", because: "Needs the ticket from a verified code" } },
  "/api/auth/social/nonce": { POST: { rule: "public", because: "A random single-use nonce for a provider sheet, limited per network", answersAnyone: ["nonce"] } },
  "/api/auth/social": { POST: { rule: "public", because: "Checks the provider's signed token" } },
  "/api/auth/refresh": { POST: { rule: "public", because: "Needs a refresh token bound to its phone" } },
  "/api/auth/recovery/device/start": { POST: { rule: "public", because: "Emails a link to the address; reveals nothing" } },
  "/api/auth/recovery/kit/start": { POST: { rule: "public", because: "Needs the Recovery Kit code" } },
  "/api/auth/recovery/kit/status": { POST: { rule: "public", because: "Needs the recovery's own token" } },
  "/api/auth/recovery/kit/complete": { POST: { rule: "public", because: "Needs the recovery token, after the 72-hour hold" } },
  "/api/auth/recovery/kit/cancel": { POST: { rule: "public", because: "Needs the emailed cancel token; it can only delay a recovery" } },
  "/api/health": { GET: { rule: "public", because: "Says only whether the API and its database are up", answersAnyone: ["database"] } },
  "/api/billing/cancel": { POST: "owner" },
  "/api/billing/web/start": { POST: { rule: "public", because: "Emails a code to the address; every address gets the same answer" } },
  "/api/billing/web/verify": { POST: { rule: "public", because: "Checks the emailed code" } },
  "/api/billing/web/account": { GET: { rule: "public", because: "Needs a ticket from an emailed code; shows the plan, never notes" } },
  "/api/billing/web/checkout": { POST: { rule: "public", because: "Needs a ticket from an emailed code; only makes a payment page" } },
  "/api/billing/web/cancel": { POST: { rule: "public", because: "Needs a ticket from an emailed code; stops a plan" } },
  "/api/billing/webhook": { POST: { rule: "public", because: "Checks the provider's signature" } },
  "/api/handover/holder": { GET: { rule: "public", because: "A Witness or Beneficiary has no account; needs the 24-byte link id from the Owner's email" } },
  "/api/handover/code": { POST: { rule: "public", because: "Emails a code to the address the Owner gave for that link id; reveals nothing" } },
  "/api/handover/check": { POST: { rule: "public", because: "Needs the link id and the hash of the piece from the Owner's email" } },
  "/api/handover/confirm": { POST: { rule: "public", because: "Needs the link id, the emailed code and the piece from the Owner's email" } },
  "/api/handover/stop": { POST: { rule: "public", because: "Needs the emailed stop token, or the Owner's own session; it can only delay a release" } },

  "/api/scheduler": { POST: "test" },
  "/api/test/clock": { POST: "test" },
  "/api/test/codes": { GET: "test" },
  "/api/test/mail": { GET: "test" },
  "/api/test/job": { POST: "test" },
  "/api/test/reset": { GET: "test", POST: "test" },
};

type Handler = (req: Request) => Promise<Response> | Response;

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

/** Every exported method of every route.ts under app/api. */
function discovered(): Array<{ route: string; method: string; handler: Handler }> {
  return routeFiles(API).flatMap((file) => {
    const route = "/" + path.relative(path.join(ROOT, "app"), path.dirname(file)).split(path.sep).join("/");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(file) as Record<string, unknown>;
    return METHODS.filter((m) => typeof mod[m] === "function").map((method) => ({
      route,
      method,
      handler: mod[method] as Handler,
    }));
  });
}

function call(handler: Handler, route: string, method: string, token?: string, body: unknown = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  return handler(
    new Request(`http://legacrypt.test${route}?id=someone-elses`, {
      method,
      headers,
      ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
    })
  );
}

const PASSWORD = "Mango-River-Lamp-42";

/** A real account, made through the sign-up flow; signed in and unlocked. */
async function owner(email: string) {
  const started = await flows.startSignup(email);
  assert.ok(started.ok);
  const verified = flows.verifySignupCode({ email, code: authStore.lastCodesForTesting.get(email)! });
  assert.ok(verified.ok);
  const account = await buildNewAccount(PASSWORD);
  const kit = await buildRecoveryKit(account.vaultKeyBytes);
  const done = await flows.completeSignup({
    signupTicket: verified.data.signupTicket,
    name: email.split("@")[0],
    ...account.send,
    recovery: kit.send,
  });
  assert.ok(done.ok);
  assert.equal(done.data.stage, "full");
  return { userId: authStore.usersByEmail.get(email)!, token: done.data.accessToken };
}

/** The same Owner, signing in on a phone that has not been confirmed. */
async function pendingSessionFor(email: string): Promise<string> {
  const kdf = flows.prelogin(email);
  assert.ok(kdf.ok);
  const login = await flows.login({ email, authKeyHex: (await loginProof(PASSWORD, kdf.data)).authKeyHex });
  assert.ok(login.ok);
  assert.equal(login.data.stage, "pending");
  return login.data.accessToken;
}

let restore: () => void;
beforeEach(() => {
  restore = quietConsole();
  resetServer();
  resetVaultsForTesting();
  resetLedger();
  resetBillingAccounts();
  delete process.env.LEGACRYPT_E2E;
});
afterEach(() => {
  delete process.env.LEGACRYPT_E2E;
  restore();
});

describe("every API route has a rule", () => {
  test("each route and method on disk is listed, and nothing listed is gone", () => {
    const found = discovered().map((r) => `${r.method} ${r.route}`).sort();
    const listed = Object.entries(ROUTES)
      .flatMap(([route, methods]) => Object.keys(methods).map((m) => `${m} ${route}`))
      .sort();
    assert.deepEqual(
      found.filter((r) => !listed.includes(r)),
      [],
      "a route with no rule: add it to ROUTES"
    );
    assert.deepEqual(listed.filter((r) => !found.includes(r)), [], "listed in ROUTES but not on disk");
  });
});

/**
 * The routes anyone can call without being a signed-in Owner, that have no
 * limit per network, and why. Many phones can share one address (a mobile
 * network, a care home), so a limit that guards nothing only shuts people out.
 */
const NO_LIMIT: Record<string, string> = {
  "/api/auth/refresh": "Every opening of the app. The token is 256 random bits, and checking one is one quick hash",
  "/api/auth/session": "Reads the caller's own session, by its 256-bit token",
  "/api/auth/logout": "Ends the caller's own session. Must always work",
  "/api/auth/device/challenge": "A random number for the caller's own session. The proof that follows is limited",
  "/api/auth/recovery/kit/status": "Needs the recovery's 256-bit token; reads one record",
  "/api/auth/recovery/kit/cancel": "The Owner's veto, by a 256-bit token. It must never be turned away",
  "/api/billing/web/account": "Needs a ticket from an emailed code, which is limited; reads one plan",
  "/api/billing/web/cancel": "Needs the same ticket. Stopping a plan must always work",
  "/api/billing/webhook": "Called by the payment provider, signed. Turning one away loses a payment",
  "/api/email/webhook": "Called by the email provider, with a token of at least 32 characters. Turning one away hides a bounce",
  "/api/health": "Asked every few seconds by the proxy",
};

describe("limits per network", () => {
  test("every route open to more than a signed-in Owner has one, or says why not", () => {
    const without = [...new Set(discovered().map((r) => r.route))].filter((route) => {
      const rules = Object.values(ROUTES[route]);
      if (rules.every((rule) => rule === "owner" || rule === "test")) return false;
      return !readFileSync(path.join(ROOT, "app", route, "route.ts"), "utf8").includes("limitByAddress(req,");
    });
    assert.deepEqual(without.sort(), Object.keys(NO_LIMIT).sort());
  });

  test("setting a new password is limited", async () => {
    const reset = discovered().find((r) => r.route === "/api/auth/password/reset")!;
    for (let i = 0; i < LIMITS.login.max; i++) assert.equal((await call(reset.handler, reset.route, "POST")).status, 401);
    assert.equal((await call(reset.handler, reset.route, "POST")).status, 429);
  });
});

describe("without a session", () => {
  test("every route that needs one answers 401, with no token and with a made-up one", async () => {
    for (const { route, method, handler } of discovered()) {
      const rule = ROUTES[route]?.[method as (typeof METHODS)[number]];
      if (rule === "owner" || rule === "pending" || rule === "reset" || rule === "session") {
        for (const token of [undefined, "not-a-real-token"]) {
          const res = await call(handler, route, method, token);
          assert.equal(res.status, 401, `${method} ${route} (${token ? "made-up token" : "no token"})`);
          assert.equal((await res.json()).code, "unauthenticated", `${method} ${route}`);
        }
      }
    }
  });

  test("the public routes refuse a request that carries none of what they check", async () => {
    for (const { route, method, handler } of discovered()) {
      const rule = ROUTES[route]?.[method as (typeof METHODS)[number]];
      if (typeof rule !== "object") continue;
      const res = await call(handler, route, method);
      if (rule.answersAnyone) {
        assert.equal(res.status, 200, `${method} ${route}`);
        assert.deepEqual(Object.keys(await res.json()).sort(), ["success", ...rule.answersAnyone].sort(), `${method} ${route}`);
        continue;
      }
      assert.ok(res.status >= 400 && res.status < 500, `${method} ${route} answered ${res.status}`);
      assert.equal((await res.json()).success, false, `${method} ${route}`);
    }
  });

  test("the test harness's routes do not exist outside it, signed in or not", async () => {
    const { token } = await owner("meera@example.com");
    for (const { route, method, handler } of discovered()) {
      if (ROUTES[route]?.[method as (typeof METHODS)[number]] !== "test") continue;
      for (const t of [undefined, token]) {
        assert.equal((await call(handler, route, method, t)).status, 404, `${method} ${route}`);
      }
    }
  });

  test("a signed-out session's token stops working everywhere", async () => {
    const { token } = await owner("meera@example.com");
    flows.logout(flows.sessionForToken(token)!);
    for (const { route, method, handler } of discovered()) {
      if (ROUTES[route]?.[method as (typeof METHODS)[number]] !== "owner") continue;
      assert.equal((await call(handler, route, method, token)).status, 401, `${method} ${route}`);
    }
  });
});

describe("with the wrong kind of session", () => {
  test("a phone still confirming its code cannot reach an Owner's routes", async () => {
    await owner("meera@example.com");
    const pending = await pendingSessionFor("meera@example.com");
    for (const { route, method, handler } of discovered()) {
      if (ROUTES[route]?.[method as (typeof METHODS)[number]] !== "owner") continue;
      const res = await call(handler, route, method, pending);
      assert.equal(res.status, 403, `${method} ${route}`);
      assert.equal((await res.json()).code, "locked", `${method} ${route}`);
    }
  });

  test("an unlocked Owner cannot use the steps meant for confirming a phone or resetting", async () => {
    const { token } = await owner("meera@example.com");
    for (const { route, method, handler } of discovered()) {
      const rule = ROUTES[route]?.[method as (typeof METHODS)[number]];
      if (rule !== "pending" && rule !== "reset") continue;
      assert.equal((await call(handler, route, method, token)).status, 403, `${method} ${route}`);
    }
  });
});

/** A real gateway is configured, until the end of the test. */
const BILLING_ENV = { BILLING_DRIVER: "razorpay", RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "secret_x", RAZORPAY_WEBHOOK_SECRET: "whsec_x" };
const savedBilling = Object.fromEntries(Object.keys(BILLING_ENV).map((k) => [k, process.env[k]]));
const billingOn = () => Object.assign(process.env, BILLING_ENV);
afterEach(() => {
  for (const [k, v] of Object.entries(savedBilling)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("a lapsed plan", () => {
  const note = { subcategoryId: "banks.nominees", ciphertextHex: "ab", ivHex: "cd", titleCiphertextHex: "ab", titleIvHex: "cd" };
  const save = (token: string, body: object = note) =>
    discovered().find((r) => r.route === "/api/vault" && r.method === "POST")!.handler(
      new Request("http://legacrypt.test/api/vault", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    );

  test("refuses adding and changing notes in every read-only state, and in no other", async () => {
    const { token, userId } = await owner("meera@example.com");
    billingOn();
    assert.equal((await save(token, { ...note, id: "n1" })).status, 200, "never billed");
    const account = ensureBillingAccount(userId);
    for (const state of ENTITLEMENT_STATES) {
      account.state = state;
      const readOnly = effects(state).access === "read_only";
      for (const body of [note, { ...note, id: "n1" }]) {
        const res = await save(token, body);
        assert.equal(res.status, readOnly ? 403 : 200, state);
        if (readOnly) assert.equal((await res.json()).code, "read_only", state);
      }
    }
  });

  test("closes nothing else: every other thing an Owner can do still works", async () => {
    billingOn();
    let n = 0;
    let token = "";
    for (const { route, method, handler } of discovered()) {
      if (ROUTES[route]?.[method as (typeof METHODS)[number]] !== "owner") continue;
      if (route === "/api/vault" && method === "POST") continue;
      // Some routes sign the caller out; the next one needs a live session.
      if (!flows.sessionForToken(token)) {
        const next = await owner(`owner${n++}@example.com`);
        token = next.token;
        ensureBillingAccount(next.userId).state = "preserved";
      }
      const res = await call(handler, route, method, token);
      assert.notEqual((await res.json().catch(() => ({}))).code, "read_only", `${method} ${route}`);
    }
  });

  test("restricts nobody while billing is off or the gateway is misconfigured", async () => {
    const { token, userId } = await owner("meera@example.com");
    ensureBillingAccount(userId).state = "preserved";
    assert.equal((await save(token)).status, 200, "billing off");
    billingOn();
    delete process.env.RAZORPAY_KEY_SECRET;
    assert.equal((await save(token)).status, 200, "our mistake must not lock an Owner");
  });
});

describe("one Owner, another Owner's data", () => {
  async function twoOwners() {
    const meera = await owner("meera@example.com");
    const arjun = await owner("arjun@example.com");
    const vault = vaultFor(meera.userId);
    vault.addVaultItem({
      id: "note-meera",
      title: "SBI nomination",
      subcategoryId: "banks.nominees",
      mimeType: "text/plain",
      ciphertextHex: "ab",
      ivHex: "cd",
      createdAt: "t",
      updatedAt: "t",
      assignedBeneficiaryIds: [],
    });
    vault.addBeneficiary({
      id: "ben-meera",
      name: "Ravi",
      relationship: "Son",
      email: "ravi@example.com",
      linkId: "link-ravi",
      createdAt: "t",
    });
    vault.addWitness({
      id: "witness-meera",
      name: "Priya",
      email: "priya@example.com",
      linkId: "link-priya",
      createdAt: "t",
    } as never);
    return { meera, arjun };
  }

  const handler = (route: string, method: string) =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require(path.join(ROOT, "app", route, "route.ts")) as Record<string, Handler>)[method];

  async function get(route: string, token: string) {
    return (await handler(route, "GET")(new Request(`http://legacrypt.test${route}`, { headers: { authorization: `Bearer ${token}` } }))).json();
  }

  async function del(route: string, id: string, token: string) {
    const res = await handler(route, "DELETE")(
      new Request(`http://legacrypt.test${route}?id=${id}`, { method: "DELETE", headers: { authorization: `Bearer ${token}` } })
    );
    return res.json();
  }

  test("reads only their own notes, Beneficiaries and Witnesses", async () => {
    const { meera, arjun } = await twoOwners();
    assert.equal((await get("/api/vault", arjun.token)).count, 0);
    assert.deepEqual((await get("/api/beneficiaries", arjun.token)).beneficiaries, []);
    assert.deepEqual((await get("/api/witnesses", arjun.token)).witnesses, []);
    assert.equal((await get("/api/vault", meera.token)).count, 1, "the owner still sees hers");
    assert.equal((await get("/api/beneficiaries", meera.token)).beneficiaries.length, 1);
    assert.equal((await get("/api/witnesses", meera.token)).witnesses.length, 1);
  });

  test("cannot delete them by id", async () => {
    const { meera, arjun } = await twoOwners();
    assert.equal((await del("/api/vault", "note-meera", arjun.token)).success, false);
    assert.equal((await del("/api/beneficiaries", "ben-meera", arjun.token)).success, false);
    assert.equal((await del("/api/witnesses", "witness-meera", arjun.token)).success, false);
    const vault = vaultFor(meera.userId);
    assert.equal(vault.getVaultItems().length, 1);
    assert.equal(vault.getBeneficiaries().length, 1);
    assert.equal(vault.getWitnesses().length, 1);
  });

  test("never sees anyone's email or payment records", async () => {
    const { arjun } = await twoOwners();
    recordEmail({ idempotencyKey: "k", to: "ravi@example.com", subject: "Meera left something for you", driver: "console", status: "sent", at: "t" });
    recordLedger({ eventId: "evt_1", type: "payment.captured", reference: "meera", outcome: "applied", at: "t" });
    const email = await get("/api/email", arjun.token);
    const billing = await get("/api/billing", arjun.token);
    assert.ok(email.status && !("outbox" in email), JSON.stringify(email));
    assert.ok(billing.status && !("ledger" in billing), JSON.stringify(billing));

    process.env.LEGACRYPT_E2E = "1";
    const outbox = (await get("/api/email", arjun.token)).outbox as Array<{ subject: string }>;
    assert.ok(outbox.some((m) => m.subject === "Meera left something for you"), "the test harness still reads them");
    assert.equal((await get("/api/billing", arjun.token)).ledger.length, 1);
  });

  test("sees only their own subscription, and never what the bank said", async () => {
    const { meera, arjun } = await twoOwners();
    const account = ensureBillingAccount(meera.userId);
    account.state = "grace";
    billingOn();
    account.lastFailure = { at: "t", reason: "Account frozen", reading: { kind: "account_closed", concern: "strong" } };
    const hers = await get("/api/billing/subscription", meera.token);
    assert.equal(hers.subscription.state, "grace");
    assert.equal(hers.subscription.effects.access, "read_only");
    assert.ok(!/frozen|account_closed|lc_/.test(JSON.stringify(hers)));
    const his = await get("/api/billing/subscription", arjun.token);
    assert.equal(his.subscription.state, "active", "never billed means full access");
    assert.equal(his.subscription.effects.access, "full");
  });

  test("is told when it is too late to stop, and when we have started asking after them", async () => {
    const { meera } = await twoOwners();
    const vault = vaultFor(meera.userId);
    const stop = () => call(handler("/api/handover/stop", "POST"), "/api/handover/stop", "POST", meera.token);
    assert.equal((await get("/api/handover", meera.token)).checkInDue, false);
    vault.simulatedElapsedDays = 400;
    assert.equal((await get("/api/handover", meera.token)).checkInDue, true);
    vault.startVacation(new Date(Date.now() + 86_400_000));
    assert.equal((await get("/api/handover", meera.token)).checkInDue, false, "paused is not due");

    vault.recordConfirmation("witness", { id: "w", name: "Priya" }, "p1");
    assert.deepEqual(await (await stop()).json(), { success: true, stopped: true });
    vault.recordConfirmation("witness", { id: "w", name: "Priya" }, "p1");
    vault.recordConfirmation("beneficiary", { id: "b", name: "Anita" }, "p2");
    for (const b of vault.owed()) vault.markSentTo(b.id, null, new Date());
    assert.equal(vault.markDelivered(), true);
    const late = await stop();
    assert.equal(late.status, 409);
    assert.deepEqual(await late.json(), { success: false, error: "Your notes have already been sent to your family." });
  });

  test("keeps the country they choose, for their own account, and refuses one that is not in the list", async () => {
    const { meera, arjun } = await twoOwners();
    const set = (country: unknown) => call(handler("/api/settings", "PATCH"), "/api/settings", "PATCH", meera.token, { country });
    assert.equal((await get("/api/auth/session", meera.token)).user.country, null);
    assert.equal((await set("DE")).status, 200);
    for (const bad of ["XX", "toString", 7, null]) assert.equal((await set(bad)).status, 400, String(bad));
    assert.equal((await get("/api/auth/session", meera.token)).user.country, "DE");
    assert.equal((await get("/api/auth/session", arjun.token)).user.country, null);
  });

  test("can choose only a language that is switched on, for their own account", async () => {
    const { meera, arjun } = await twoOwners();
    const set = (language: unknown) =>
      handler("/api/settings", "PATCH")(
        new Request("http://legacrypt.test/api/settings", {
          method: "PATCH",
          headers: { authorization: `Bearer ${meera.token}`, "content-type": "application/json" },
          body: JSON.stringify({ language }),
        })
      );
    assert.deepEqual((await get("/api/settings", meera.token)).languages, [{ code: "en", name: "English" }]);
    assert.equal((await set("de")).status, 400, "German is not signed off");
    assert.equal((await set("en")).status, 200);
    LANGUAGES.de.signedOffBy = "a test";
    try {
      assert.equal((await set("de")).status, 200);
      assert.equal((await get("/api/settings", meera.token)).language, "de");
      assert.equal((await get("/api/settings", arjun.token)).language, "en");
    } finally {
      LANGUAGES.de.signedOffBy = null;
    }
  });

  test("is shown the plans and prices, with no gateway ids, and nothing is for sale while billing is off", async () => {
    const { arjun } = await twoOwners();
    const plans = async (query: string) =>
      (
        await handler("/api/billing/plans", "GET")(
          new Request(`http://legacrypt.test/api/billing/plans${query}`, { headers: { authorization: `Bearer ${arjun.token}` } })
        )
      ).json();

    const india = await plans("?country=IN");
    assert.equal(india.market, "india");
    assert.equal(india.basis, "declared");
    assert.deepEqual(india.plans.map((p: { price: { total: number } }) => p.price.total), [2360, 25960, 295000]);
    assert.equal(india.purchasable, false, "the stub driver sells nothing");
    assert.ok(!JSON.stringify(india).includes("plan_"), "no gateway plan id is sent");

    const abroad = await plans("?country=DE");
    assert.equal(abroad.market, "international");
    assert.deepEqual(abroad.plans.map((p: { price: { total: number } }) => p.price.total), [300, 3000, 30000]);

    assert.deepEqual(
      { market: (await plans("")).market, basis: (await plans("")).basis },
      { market: "international", basis: "default" }
    );

    // With a real gateway configured, plans become purchasable.
    billingOn();
    assert.equal((await plans("?country=IN")).purchasable, true);
  });
});
