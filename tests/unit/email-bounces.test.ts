/**
 * Bounced email (lib/contact): what the provider reports, the log of every
 * attempt to reach someone, and the rule that an Owner we cannot reach is
 * not an Owner who does not answer.
 */

// The browser crypto helpers reach for window.crypto.
const g = globalThis as { window?: unknown };
if (!g.window) g.window = globalThis;

import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { authStore } from "@/lib/auth/store";
import { advanceClockForTesting, now } from "@/lib/auth/clock";
import { forgetContacts, listContacts, recordAttempt, type ContactAttempt, type ContactReport } from "@/lib/contact/log";
import { byTime, contactActivity } from "@/lib/contact/activity";
import { nextReach, notArriving } from "@/lib/contact/reach";
import { generateVaultKeyBytes, importVaultKey } from "@/lib/crypto/keys";
import { deliveryReportsWarning, deliveryWebhook, resolveDriver, sendEmail, sentForTesting } from "@/lib/email";
import { brevoWebhook } from "@/lib/email/drivers/brevoWebhook";
import { listOutbox } from "@/lib/email/outbox";
import * as templates from "@/lib/email/templates";
import type { DeliveryResult } from "@/lib/email/types";
import { confirmDeath, requestHolderCode, stopForOwner } from "@/lib/handover/release";
import { makeHandover, type HandoverSecrets } from "@/lib/handover/setup";
import { runCheckInJob } from "@/lib/jobs/daily";
import { rowsToSnapshot, snapshotToRows } from "@/lib/persistence/rows";
import { restoreSnapshot, takeSnapshot } from "@/lib/persistence/snapshot";
import { setPushDriverForTesting } from "@/lib/push";
import { ACTIVITY, type ActivityRecord } from "@/lib/state/activity";
import { newLinkId, resetVaultsForTesting, vaultFor, type MockZeroKnowledgeDatabase } from "@/lib/state/mockDatabase";
import { POST } from "@/app/api/email/webhook/route";
import { lastCode, quietConsole, resetServer } from "./harness";

const DAY = 86_400_000;
const TOKEN = "a-token-only-the-tests-know-0123456789";
const OWNER = "ramesh@example.com";

/** A report as Brevo's documentation shows it, with the fields we do not use. */
const event = (over: Record<string, unknown> = {}) => ({
  event: "delivered",
  email: OWNER,
  id: 26224,
  date: "2026-12-26 10:00:00",
  ts: 1798279200,
  "message-id": "<201798300811.5787683@relay.example.com>",
  ts_event: 1798279200,
  subject: "Please tell us you are well",
  tags: ["x"],
  ...over,
});

function post(body: unknown, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) {
  return POST(
    new Request("http://legacrypt.test/api/email/webhook", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
}

const BREVO_NAME: Record<DeliveryResult, string> = {
  delivered: "delivered", soft_bounce: "soft_bounce", hard_bounce: "hard_bounce",
  invalid_address: "invalid_email", blocked: "blocked", spam: "spam", unsubscribed: "unsubscribed",
};

/** The newest email sent to an address whose key starts so. */
function emailTo(email: string, prefix = "") {
  const found = listOutbox().find((e) => e.to === email && e.status === "sent" && e.idempotencyKey.startsWith(prefix));
  assert.ok(found?.providerId, `nothing ${prefix} was sent to ${email}`);
  return found as typeof found & { providerId: string };
}

/** Brevo reports on a message, through the real route. */
async function report(messageId: string, email: string, result: DeliveryResult, at: Date = now()) {
  const res = await post(event({ "message-id": messageId, email, event: BREVO_NAME[result], ts_event: Math.floor(at.getTime() / 1000) }));
  assert.equal(res.status, 200);
  return res.json();
}

const attempts = () => listContacts().filter((e): e is ContactAttempt => e.type === "attempt");
const reports = () => listContacts().filter((e): e is ContactReport => e.type === "report");

let restore: () => void;
let userId: string;
let vault: MockZeroKnowledgeDatabase;
let secrets: HandoverSecrets;
let phoneTakesAlerts: boolean;
let alerts: string[];

/** Ramesh, with a Witness, a Beneficiary, a code and a family copy. */
async function anOwner() {
  userId = "user-ramesh";
  authStore.users.set(userId, { id: userId, name: "Ramesh", email: OWNER } as never);
  authStore.usersByEmail.set(OWNER, userId);
  vault = vaultFor(userId);
  const made = await makeHandover(await importVaultKey(generateVaultKeyBytes()));
  const { version } = vault.setHandover(made.upload);
  secrets = { ...made.secrets, version };
  const person = (id: string, name: string) => ({ id, name, email: `${name.toLowerCase()}@example.com`, linkId: newLinkId(), createdAt: "t" });
  vault.addWitness(person("wit-1", "Priya"));
  vault.addBeneficiary({ ...person("ben-1", "Anita"), relationship: "Daughter" });
  vault.setFamilyCopy({ beneficiaryId: "ben-1", handoverVersion: version, parts: ["cGRm"], noteIds: ["n"], notesUpdatedAt: "t", uploadedAt: "t" });
}

const witness = () => vault.getWitnesses()[0];
const beneficiary = () => vault.getBeneficiaries()[0];

async function confirms(role: "witness" | "beneficiary") {
  const person = role === "witness" ? witness() : beneficiary();
  assert.ok((await requestHolderCode(person.linkId)).ok);
  const out = await confirmDeath(person.linkId, lastCode(person.email), role === "witness" ? secrets.witnessPiece : secrets.beneficiaryPiece);
  assert.ok(out.ok, out.ok ? "" : out.error);
}

async function days(n: number) {
  for (let i = 0; i < n; i++) {
    advanceClockForTesting(DAY);
    await runCheckInJob();
  }
}

const notesWentOut = () => Boolean(vault.getRelease()?.deliveredAt) || listOutbox().some((e) => /^handover-(pdf|code):/.test(e.idempotencyKey));
/** The moment meant, give or take the time the test itself takes. */
function isAbout(given: string | undefined, expected: Date) {
  assert.ok(given && Math.abs(Date.parse(given) - expected.getTime()) < 10_000, `${given} is not about ${expected.toISOString()}`);
}
const hasPhone = () => {
  authStore.devices.set("dev-1", { id: "dev-1", userId } as never);
  authStore.pushTokens.set("dev-1", { token: "t", platform: "android", updatedAt: "t" });
};

beforeEach(async () => {
  restore = quietConsole();
  resetServer();
  resetVaultsForTesting();
  process.env.LEGACRYPT_E2E = "1";
  process.env.BREVO_WEBHOOK_TOKEN = TOKEN;
  sentForTesting().length = 0;
  alerts = [];
  phoneTakesAlerts = true;
  setPushDriverForTesting({
    name: "test",
    delivers: true,
    async send(m) {
      if (!phoneTakesAlerts) return { ok: false, error: "down" };
      alerts.push(m.body);
      return { ok: true };
    },
  });
  await anOwner();
});
afterEach(() => {
  delete process.env.LEGACRYPT_E2E;
  delete process.env.BREVO_WEBHOOK_TOKEN;
  setPushDriverForTesting(null);
  restore();
});

describe("who may report", () => {
  test("only a call with the token, as a bearer token or in our own header", async () => {
    assert.equal((await post(event())).status, 200);
    assert.equal((await post(event(), { "X-Legacrypt-Webhook-Token": TOKEN })).status, 200);
    const refused: Array<Record<string, string>> = [
      {},
      { authorization: "" },
      { authorization: TOKEN },
      { authorization: `Bearer ${TOKEN}x` },
      { authorization: `Bearer ${TOKEN.slice(0, -1)}` },
      { authorization: `Bearer ${TOKEN.toUpperCase()}` },
      { authorization: `Basic ${Buffer.from(`brevo:${TOKEN}`).toString("base64")}` },
      { "X-Legacrypt-Webhook-Token": "wrong" },
    ];
    for (const headers of refused) {
      const res = await post(event({ event: "hard_bounce" }), headers);
      assert.equal(res.status, 401, JSON.stringify(headers));
      assert.equal((await res.json()).success, false);
    }
    assert.equal(vault.ownerNotReached(OWNER), false, "a refused report changes nothing");
    assert.equal(reports().filter((r) => r.result !== "delivered").length, 0);
  });

  test("nobody, when there is no token or one short enough to guess: not even with an empty one", async () => {
    for (const token of [undefined, "", "   ", "short", "x".repeat(31)]) {
      if (token === undefined) delete process.env.BREVO_WEBHOOK_TOKEN;
      else process.env.BREVO_WEBHOOK_TOKEN = token;
      for (const given of ["", "Bearer ", "Bearer undefined", `Bearer ${token}`]) {
        assert.equal((await post(event(), { authorization: given })).status, 401, `${token} / ${given}`);
      }
      assert.equal(deliveryWebhook(), undefined);
      assert.match(brevoWebhook(token).notReadyReason!, /BREVO_WEBHOOK_TOKEN is (not set|too short)/);
    }
  });

  test("a refused call's body is never read", async () => {
    let read = false;
    const req = new Request("http://legacrypt.test/api/email/webhook", { method: "POST", body: "{}" });
    req.text = async () => ((read = true), "{}");
    assert.equal((await POST(req)).status, 401);
    assert.equal(read, false);
  });

  test("a provider whose reports we do not read refuses everything; one that carries the attachments is asked too", () => {
    const env = (e: Record<string, string>) => ({ BREVO_WEBHOOK_TOKEN: TOKEN, ...e }) as unknown as NodeJS.ProcessEnv;
    for (const name of ["resend", "sendgrid", "smoke-signals"]) {
      assert.equal(resolveDriver(env({}), name).webhook, undefined, name);
      assert.equal(deliveryWebhook(env({ EMAIL_DRIVER: name })), undefined, name);
    }
    assert.ok(deliveryWebhook(env({ EMAIL_DRIVER: "brevo" }))?.ready);
    assert.ok(deliveryWebhook(env({ EMAIL_DRIVER: "resend", EMAIL_ATTACHMENT_DRIVER: "brevo" }))?.ready);
  });
});

describe("a server that cannot learn of bounces", () => {
  const warning = (e: Record<string, string>) => deliveryReportsWarning(e as unknown as NodeJS.ProcessEnv);
  test("says so when it starts in production, and never shows the token", () => {
    const live = { NODE_ENV: "production", EMAIL_DRIVER: "brevo", BREVO_API_KEY: "k" };
    assert.match(warning(live)!, /BREVO_WEBHOOK_TOKEN is not set/);
    const short = warning({ ...live, BREVO_WEBHOOK_TOKEN: "hunter2" })!;
    assert.ok(/too short/.test(short) && !short.includes("hunter2"));
    assert.match(warning({ ...live, EMAIL_DRIVER: "resend" })!, /cannot read the delivery reports of "resend"/);
    assert.equal(warning({ ...live, BREVO_WEBHOOK_TOKEN: TOKEN }), null);
    assert.equal(warning({ EMAIL_DRIVER: "brevo" }), null, "development");
  });
});

describe("Brevo's reports", () => {
  const read = (body: unknown) => brevoWebhook(TOKEN).read(JSON.stringify(body), new Date("2026-12-27T00:00:00Z"));

  test("every event we act on is understood, with its message, its time in UTC and the reason", () => {
    for (const [ours, theirs] of Object.entries(BREVO_NAME)) {
      const [r] = read(event({ event: theirs, reason: "550 no such user" }))!;
      assert.equal(r.result, ours);
      assert.equal(r.messageId, "<201798300811.5787683@relay.example.com>");
      assert.equal(r.at.toISOString(), "2026-12-26T10:00:00.000Z");
      assert.equal(r.reason, "550 no such user");
    }
  });

  test("events that say nothing about arrival, and nonsense, are left out without an error", () => {
    for (const name of ["request", "opened", "click", "deferred", "proxy_open", "constructor", "__proto__", 7, null]) {
      assert.deepEqual(read(event({ event: name })), [], String(name));
    }
    assert.deepEqual(read(event({ "message-id": undefined })), []);
    assert.deepEqual(read(event({ email: 3 })), []);
    assert.deepEqual(read([null, 1, "x"]), []);
  });

  test("a batch is a list; what is not JSON, or not an object, is no report at all", async () => {
    assert.equal(read([event(), event({ event: "opened" }), event({ event: "hard_bounce" })])!.length, 2);
    for (const body of ["", "not json", "null", "7", '"x"']) assert.equal((await post(body)).status, 400, body);
  });

  test("without a usable time, it happened when we were told", () => {
    const [r] = read(event({ ts: undefined, ts_event: "soon" }))!;
    assert.equal(r.at.toISOString(), "2026-12-27T00:00:00.000Z");
  });

  test("one about an email and an address we do not know is recorded and changes nobody", async () => {
    assert.deepEqual(await report("m-unknown", "stranger@example.com", "hard_bounce"), { success: true, recorded: 1, repeated: 0 });
    assert.equal(vault.ownerNotReached(OWNER), false);
    assert.equal(reports()[0].attemptId, undefined);
  });
});

describe("whether emails arrive at an address", () => {
  const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, n));
  const after = (...given: Array<[DeliveryResult, number, string?]>) => {
    let reach: ReturnType<typeof nextReach> | undefined;
    given.forEach(([result, n, messageId], i) => {
      reach = nextReach(reach, OWNER, { id: String(i), messageId: messageId ?? `m${i}`, email: OWNER, result, at: at(n) });
    });
    return notArriving(reach, OWNER);
  };

  test("a hard bounce, an invalid address, a block, a spam complaint or an unsubscribe: no", () => {
    for (const r of ["hard_bounce", "invalid_address", "blocked", "spam", "unsubscribed"] as const) assert.equal(after([r, 1]), true, r);
  });

  test("nothing known, or a later email that arrived: yes", () => {
    assert.equal(notArriving(undefined, OWNER), false);
    assert.equal(after(["hard_bounce", 1], ["delivered", 2]), false);
  });

  test("the provider's times decide, not the order the reports come in", () => {
    assert.equal(after(["delivered", 2], ["hard_bounce", 1]), false, "an old bounce told late");
    assert.equal(after(["hard_bounce", 2], ["delivered", 1]), true, "an old delivery told late");
    assert.equal(after(["delivered", 1], ["hard_bounce", 1]), true, "the same second: the bad news counts");
  });

  test("a soft bounce alone is only noted; three different emails in a row are an address that does not work", () => {
    assert.equal(after(["soft_bounce", 1], ["soft_bounce", 2]), false);
    assert.equal(after(["soft_bounce", 1], ["soft_bounce", 2], ["soft_bounce", 3]), true);
    assert.equal(after(["soft_bounce", 1, "m"], ["soft_bounce", 2, "m"], ["soft_bounce", 3, "m"]), false, "one email, tried three times");
    assert.equal(after(["soft_bounce", 1], ["soft_bounce", 2], ["delivered", 3], ["soft_bounce", 4]), false);
    assert.equal(after(["delivered", 3], ["soft_bounce", 1], ["soft_bounce", 2], ["soft_bounce", 4]), false, "two of them were before it");
  });

  test("another address is another matter", () => {
    const reach = nextReach(undefined, OWNER, { id: "1", messageId: "m", email: OWNER, result: "hard_bounce", at: at(1) });
    assert.equal(notArriving(reach, "Ramesh@Example.com"), true, "the same address, written differently");
    assert.equal(notArriving(reach, "new@example.com"), false);
  });
});

describe("the contact log", () => {
  test("records each attempt by kind, role and id: no name, address, words, code, piece or token", async () => {
    await confirms("witness");
    await confirms("beneficiary");
    const stopToken = vault.getRelease()!.stopToken;
    const code = lastCode("anita@example.com");
    await report(emailTo("anita@example.com", "code:").providerId, "anita@example.com", "delivered");
    await days(21);
    assert.ok(notesWentOut());

    assert.deepEqual(
      new Set(attempts().map((a) => `${a.role} ${a.id} ${a.kind}`)),
      new Set([
        "witness wit-1 code:confirm", "beneficiary ben-1 code:confirm", "beneficiary ben-1 confirm-other-side",
        "owner user-ramesh release-warning", "beneficiary ben-1 handover-pdf", "beneficiary ben-1 handover-code",
      ])
    );
    for (const a of attempts()) assert.deepEqual([a.ownerId, a.channel, a.provider, a.outcome], [userId, "email", "console", "accepted"]);

    const stored = JSON.stringify(listContacts());
    for (const secret of [stopToken, code, secrets.code, secrets.witnessPiece, secrets.beneficiaryPiece, witness().linkId, "Ramesh", "Priya", "Anita", "@example.com"]) {
      assert.ok(!stored.includes(secret), `the log holds ${secret}`);
    }
  });

  test("a report is a new entry: nothing already written changes, or can be changed", async () => {
    await sendEmail(templates.passwordChanged({ appUrl: "x", ownerId: userId }, { email: OWNER, name: "Ramesh", sendId: "1" }));
    const before = JSON.stringify(listContacts());
    const { providerId } = emailTo(OWNER);
    await report(providerId, OWNER, "soft_bounce");
    await report(providerId, OWNER, "delivered", new Date(now().getTime() + 1000));
    const all = listContacts();
    assert.equal(all.length, 3);
    assert.equal(JSON.stringify(all.slice(2)), before);
    assert.deepEqual(reports().map((r) => [r.result, r.attemptId === attempts()[0].entryId]), [["delivered", true], ["soft_bounce", true]]);
    assert.throws(() => ((all[2] as { outcome: string }).outcome = "refused"), TypeError);
    all.length = 0;
    assert.equal(listContacts().length, 3, "a reader gets a copy of the list");
  });

  test("what the provider refused is recorded too, and a quoted address is left out", async () => {
    recordAttempt({ role: "other", channel: "email", key: "code:signup:1", provider: "brevo", outcome: "refused", detail: 'Address "x.y+z@example.com" <a@b.co> is not valid' });
    assert.equal(attempts()[0].detail, 'Address "[address]" <[address]> is not valid');
    process.env.EMAIL_DRIVER = "nonsense";
    await sendEmail(templates.passwordChanged({ appUrl: "x", ownerId: userId }, { email: OWNER, name: "R", sendId: "2" }));
    assert.equal(attempts()[0].outcome, "refused");
    const [entry] = contactActivity(userId, vault);
    assert.deepEqual([entry.event, entry.arrival], ["accountByEmail", "notSent"]);
  });

  test("an email to someone with no account is recorded without saying whose", async () => {
    await sendEmail(templates.verificationCode({ appUrl: "x" }, { email: "new@example.com", code: "123456", purpose: "signup", sendId: "1" }));
    assert.deepEqual([attempts()[0].role, attempts()[0].id, attempts()[0].ownerId], ["other", undefined, undefined]);
  });

  test("a repeated report changes nothing, also after a restart, and a message keeps its reports", async () => {
    await days(300);
    const { providerId } = emailTo(OWNER, "ladder:");
    const when = now();
    assert.deepEqual(await report(providerId, OWNER, "hard_bounce", when), { success: true, recorded: 1, repeated: 0 });
    const stood = JSON.stringify(vault.toSnapshot());
    for (let i = 0; i < 3; i++) assert.deepEqual(await report(providerId, OWNER, "hard_bounce", when), { success: true, recorded: 0, repeated: 1 });
    assert.equal(JSON.stringify(vault.toSnapshot()), stood);

    const log = listContacts();
    const rows = JSON.parse(JSON.stringify(snapshotToRows(takeSnapshot())));
    resetVaultsForTesting();
    resetServer();
    assert.equal(listContacts().length, 0);
    restoreSnapshot(rowsToSnapshot(rows));
    vault = vaultFor(userId);
    assert.deepEqual(listContacts(), JSON.parse(JSON.stringify(log)));
    assert.equal(vault.ownerNotReached(OWNER), true, "still known not to arrive");
    assert.deepEqual(await report(providerId, OWNER, "hard_bounce", when), { success: true, recorded: 0, repeated: 1 });
    await report(providerId, OWNER, "delivered", new Date(when.getTime() + 60_000));
    assert.ok(reports()[0].attemptId, "the message is still known by its id");
  });

  test("a message id is the same with and without its angle brackets", async () => {
    recordAttempt({ role: "owner", id: userId, ownerId: userId, channel: "email", key: "k", provider: "brevo", messageId: "<abc@relay>", outcome: "accepted" });
    await report("abc@relay", OWNER, "delivered");
    assert.equal(reports()[0].attemptId, attempts()[0].entryId);
  });

  test("a report from the future counts from now, so that it cannot hide what follows", async () => {
    await report("m1", OWNER, "delivered", new Date(now().getTime() + 400 * DAY));
    advanceClockForTesting(DAY);
    await report("m2", OWNER, "hard_bounce");
    assert.equal(vault.ownerNotReached(OWNER), true);
  });

  test("the Owner reads it in the security log: what we sent, to whom, and whether it arrived", async () => {
    await days(300);
    await report(emailTo(OWNER, "ladder:").providerId, OWNER, "delivered");
    await confirms("witness");
    await report(emailTo("anita@example.com", "confirm-other-side:").providerId, "anita@example.com", "hard_bounce");
    vault.deleteWitness("wit-1");
    const seen = contactActivity(userId, vault).map((e) => [e.event, e.facts?.name, e.arrival]);
    assert.ok(seen.some((e) => String(e) === "askedByEmail,,arrived"), JSON.stringify(seen));
    assert.ok(seen.some((e) => String(e) === "warnedByEmail,,"), "nothing is claimed while we do not know");
    assert.ok(seen.some((e) => String(e) === "beneficiaryWrittenTo,Anita,notArrived"));
    assert.ok(seen.some((e) => String(e) === "someoneWrittenTo,,"));
    assert.deepEqual(contactActivity("someone-else", vault), [], "nobody else's");
    for (const e of contactActivity(userId, vault)) {
      const blanks = [...ACTIVITY[e.event].details.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      assert.deepEqual(blanks, Object.keys(e.facts ?? {}), e.event);
    }
    const all = byTime(vault.getAuditLogs(), contactActivity(userId, vault)) as ActivityRecord[];
    assert.deepEqual(all.map((e) => e.at), all.map((e) => e.at).sort().reverse());
  });

  test("an Owner who deletes their account leaves nothing in it, and nobody else's entries go", async () => {
    await sendEmail(templates.verificationCode({ appUrl: "x" }, { email: OWNER, code: "123456", purpose: "signup", sendId: "hers" }));
    await sendEmail(templates.verificationCode({ appUrl: "x" }, { email: "new@example.com", code: "123456", purpose: "signup", sendId: "another" }));
    await confirms("witness");
    await report(emailTo(OWNER, "release-warning:").providerId, OWNER, "delivered");
    await sendEmail(templates.checkOnOwner({ appUrl: "x", ownerId: "user-2" }, { to: "priya@example.com", name: "Priya", ownerName: "Lila", role: "witness", cycleKey: "c2", holderId: "w2", invitation: "S" }));
    const theirs = emailTo("priya@example.com", "check-on-owner:c2").providerId;
    await report(theirs, "priya@example.com", "delivered");

    forgetContacts(userId, [OWNER.toUpperCase(), "priya@example.com", "anita@example.com"]);
    assert.deepEqual(attempts().map((a) => a.key).sort(), ["check-on-owner:c2:w2", "code:signup:another"]);
    assert.deepEqual(reports().map((r) => r.messageId), [theirs]);
    assert.ok(!JSON.stringify(listContacts()).includes(userId));
  });

  test("a provider that is down all day makes one line, not one an hour", async () => {
    vault.simulatedElapsedDays = 340;
    process.env.EMAIL_DRIVER = "nonsense";
    for (let i = 0; i < 5; i++) await runCheckInJob();
    assert.equal(attempts().filter((a) => a.kind === "ladder").length, 5, "each try is in the log");
    assert.equal(contactActivity(userId, vault).filter((e) => e.event === "askedByEmail").length, 1);
  });
});

describe("the release, when our emails to the Owner bounce", () => {
  const theWarning = () => emailTo(OWNER, "release-warning:");
  const events = () => (vault.getAuditLogs() as ActivityRecord[]).map((e) => e.event);

  test("a warning that bounced is no warning: nothing is delivered, however long it takes", async () => {
    await confirms("witness");
    await confirms("beneficiary");
    assert.ok(vault.getRelease()?.ownerWarnedAt, "accepted for sending");
    await report(theWarning().providerId, OWNER, "hard_bounce");
    assert.equal(vault.getRelease()?.ownerWarnedAt, undefined);
    assert.ok(events().includes("releaseHeld"));
    await days(90);
    assert.equal(notesWentOut(), false);
    assert.ok(vault.getRelease()?.witness?.piece && vault.getHandover()?.serverPiece, "nothing is lost while it waits");
    assert.equal(events().filter((e) => e === "releaseHeld").length, 1, "said once");
  });

  test("bouncing halfway through, or on the last day, holds it just the same", async () => {
    await confirms("witness");
    await confirms("beneficiary");
    await report(theWarning().providerId, OWNER, "delivered");
    await days(20);
    assert.ok(vault.getRelease()?.ownerWarnedAt);
    await report(theWarning().providerId, OWNER, "blocked");
    await days(10);
    assert.equal(notesWentOut(), false);
  });

  test("the address is tried once a day, and accepted for sending is not enough", async () => {
    await confirms("witness");
    await confirms("beneficiary");
    await report(theWarning().providerId, OWNER, "hard_bounce");
    const sent = () => listOutbox().filter((e) => e.to === OWNER && e.status === "sent").length;
    const before = sent();
    for (let day = 0; day < 5; day++) {
      advanceClockForTesting(DAY);
      for (let hour = 0; hour < 4; hour++) await runCheckInJob();
    }
    assert.equal(sent() - before, 5);
    assert.equal(vault.getRelease()?.ownerWarnedAt, undefined);
  });

  test("once an email arrives, the Owner is warned afresh and gets all 21 days", async () => {
    await confirms("witness");
    await confirms("beneficiary");
    await report(theWarning().providerId, OWNER, "hard_bounce");
    await days(30);
    await report(theWarning().providerId, OWNER, "delivered");
    assert.equal(vault.getRelease()?.ownerWarnedAt, undefined, "not before a warning that names the new date");
    advanceClockForTesting(3_600_000);
    await runCheckInJob();
    isAbout(vault.getRelease()?.ownerWarnedAt, now());
    isAbout(vault.getRelease()?.coolingOffEndsAt, new Date(now().getTime() + 21 * DAY));
    await days(20);
    assert.equal(notesWentOut(), false);
    await days(1);
    assert.equal(notesWentOut(), true);
  });

  test("every later warning goes out again after a hold, and a second bounce holds it again", async () => {
    await confirms("witness");
    await confirms("beneficiary");
    await report(theWarning().providerId, OWNER, "hard_bounce");
    await days(1);
    await report(theWarning().providerId, OWNER, "delivered");
    await days(8);
    assert.match(theWarning().idempotencyKey, /:cool-7\.1$/);
    await report(theWarning().providerId, OWNER, "hard_bounce");
    assert.equal(vault.getRelease()?.ownerWarnedAt, undefined);
    await days(40);
    assert.equal(notesWentOut(), false);
  });

  test("the warning bounced but another email got through first: the Owner still was not warned", async () => {
    await confirms("witness");
    await confirms("beneficiary");
    const warning = theWarning().providerId;
    const bouncedAt = now();
    advanceClockForTesting(60_000);
    await report("a-sign-in-code", OWNER, "delivered");
    await report(warning, OWNER, "hard_bounce", bouncedAt);
    assert.equal(vault.ownerNotReached(OWNER), false, "the address works");
    assert.equal(vault.getRelease()?.ownerWarnedAt, undefined, "but the warning never arrived");
    await runCheckInJob();
    isAbout(vault.getRelease()?.ownerWarnedAt, now());
    assert.match(theWarning().idempotencyKey, /:cool-0\.1$/);
  });

  test("an address known not to work before anyone confirms never starts the 21 days", async () => {
    await report("m-earlier", OWNER, "hard_bounce");
    advanceClockForTesting(60_000);
    await confirms("witness");
    await confirms("beneficiary");
    assert.equal(vault.getRelease()?.ownerWarnedAt, undefined);
    await days(60);
    assert.equal(notesWentOut(), false);
  });

  test("a bounce reported while the alert to the phone is still being sent is not missed", async () => {
    hasPhone();
    await confirms("witness");
    setPushDriverForTesting({
      name: "slow",
      delivers: true,
      async send() {
        await report(theWarning().providerId, OWNER, "hard_bounce");
        return { ok: false, error: "down" };
      },
    });
    await confirms("beneficiary");
    assert.equal(vault.getRelease()?.ownerWarnedAt, undefined);
    // Cleared by another email: the bounced warning must not count as sent.
    advanceClockForTesting(60_000);
    await report("another", OWNER, "delivered");
    phoneTakesAlerts = false;
    await runCheckInJob();
    assert.match(theWarning().idempotencyKey, /:cool-0\.1$/, "a new warning");
  });

  test("a phone that took the alert is a warning: the wait goes on", async () => {
    hasPhone();
    await confirms("witness");
    await confirms("beneficiary");
    await report(theWarning().providerId, OWNER, "hard_bounce");
    assert.ok(vault.getRelease()?.ownerWarnedAt);
    await days(21);
    assert.equal(notesWentOut(), true);
    assert.ok(alerts.some((a) => /in 21 days/.test(a)));
  });

  test("a phone reached only after the bounce starts the 21 days then, not earlier", async () => {
    await confirms("witness");
    await confirms("beneficiary");
    await report(theWarning().providerId, OWNER, "hard_bounce");
    await days(10);
    hasPhone();
    await days(1);
    isAbout(vault.getRelease()?.coolingOffEndsAt, new Date(now().getTime() + 21 * DAY));
    await days(20);
    assert.equal(notesWentOut(), false);
    await days(1);
    assert.equal(notesWentOut(), true);
  });

  test("one soft bounce holds nothing", async () => {
    await confirms("witness");
    await confirms("beneficiary");
    await report(theWarning().providerId, OWNER, "soft_bounce");
    assert.ok(vault.getRelease()?.ownerWarnedAt);
    await days(21);
    assert.equal(notesWentOut(), true);
  });

  test("a bounce after some of the family have their notes does not keep the others waiting for another 21 days", async () => {
    vault.addBeneficiary({ id: "ben-2", name: "Kiran", email: "kiran@example.com", linkId: newLinkId(), createdAt: "t", relationship: "Son" });
    vault.addVaultItem({ id: "n", updatedAt: "t", assignedBeneficiaryIds: ["ben-2"] } as never);
    await confirms("witness");
    await confirms("beneficiary");
    await days(22);
    const release = vault.getRelease()!;
    assert.ok(release.sent?.["ben-1"]?.copy && !release.deliveredAt, "Anita has hers; there is no copy for Kiran yet");
    await report(emailTo(OWNER, "release-warning").providerId, OWNER, "hard_bounce");
    await days(1);
    assert.equal(vault.getRelease()!.ownerWarnedAt, release.ownerWarnedAt);
    assert.equal(vault.getRelease()!.coolingOffEndsAt, release.coolingOffEndsAt);
  });

  test("a bounce after a stop or after the delivery changes neither", async () => {
    await confirms("witness");
    await confirms("beneficiary");
    const { providerId } = theWarning();
    await stopForOwner(userId, vault, "releaseStoppedByCheckIn");
    await report(providerId, OWNER, "hard_bounce");
    assert.equal(vault.getRelease(), null);
    advanceClockForTesting(60_000);
    await report("later", OWNER, "delivered");
    await confirms("witness");
    await confirms("beneficiary");
    await days(21);
    const done = JSON.stringify(vault.getRelease());
    await report(theWarning().providerId, OWNER, "hard_bounce");
    assert.equal(JSON.stringify(vault.getRelease()), done);
  });
});

describe("the check-in ladder, when our emails to the Owner bounce", () => {
  test("the phones are alerted too, once a step, and only then", async () => {
    hasPhone();
    vault.simulatedElapsedDays = 271;
    await runCheckInJob();
    assert.deepEqual(alerts, [], "email alone, while it arrives");
    await report(emailTo(OWNER, "ladder:").providerId, OWNER, "hard_bounce");
    await runCheckInJob();
    await runCheckInJob();
    assert.equal(alerts.length, 1);
    assert.match(alerts[0], /Our emails to you are not arriving/);
    const push = attempts().find((a) => a.channel === "push")!;
    assert.deepEqual([push.kind, push.role, push.provider, push.outcome], ["push-ladder", "owner", "android", "accepted"]);
    assert.equal(contactActivity(userId, vault).find((e) => e.id === push.entryId)?.event, "askedByPhone");
  });

  test("an alert the phone refused is tried again", async () => {
    hasPhone();
    phoneTakesAlerts = false;
    await report("m", OWNER, "hard_bounce");
    vault.simulatedElapsedDays = 271;
    await runCheckInJob();
    phoneTakesAlerts = true;
    await runCheckInJob();
    assert.equal(alerts.length, 1);
  });

  test("at the end, people are told we cannot reach the Owner, not that the Owner has not answered", async () => {
    await report("m", OWNER, "hard_bounce");
    vault.simulatedElapsedDays = 365;
    await runCheckInJob();
    const asked = sentForTesting().filter((m) => m.idempotencyKey.startsWith("check-on-owner:"));
    assert.equal(asked.length, 2);
    for (const m of asked) {
      assert.equal(m.subject, "We cannot reach Ramesh");
      assert.match(m.text, /our emails to them no longer arrive/);
      assert.doesNotMatch(m.subject + m.text, /not heard from/);
    }
    assert.equal(vault.getRelease(), null, "and nothing is released by it");
  });

  test("when emails arrive, they are told what they always were", async () => {
    vault.simulatedElapsedDays = 365;
    await runCheckInJob();
    assert.equal(sentForTesting().find((m) => m.idempotencyKey.startsWith("check-on-owner:"))?.subject, "We have not heard from Ramesh");
  });
});

describe("a Witness or Beneficiary whose address does not work", () => {
  const route = (name: string) => require(`../../app/api/${name}/route`) as Record<string, (req: Request) => Promise<Response>>; // eslint-disable-line @typescript-eslint/no-require-imports
  async function signedIn() {
    const { sha256 } = await import("@/lib/auth/secrets");
    authStore.sessions.set(sha256("tok"), { id: "s", userId, deviceId: null, purpose: "login", needs: [], proved: ["email-code"], accessHash: sha256("tok"), accessExpiresAt: now().getTime() + DAY, family: "f", challenge: null, createdAt: 0 } as never);
  }
  const call = async (name: string, method: string, query = "", body?: object) => {
    const res = await route(name)[method](new Request(`http://legacrypt.test/api/${name}${query}`, { method, headers: { authorization: "Bearer tok" }, ...(body ? { body: JSON.stringify(body) } : {}) }));
    return { status: res.status, json: await res.json() };
  };

  test("is flagged to the Owner, by name, until a later email arrives", async () => {
    await signedIn();
    assert.deepEqual((await call("handover", "GET")).json.emailTrouble, { owner: false, people: [] });
    await report("m1", "Priya@example.com", "hard_bounce");
    assert.deepEqual((await call("handover", "GET")).json.emailTrouble, { owner: false, people: [{ id: "wit-1", name: "Priya", role: "witness" }] });
    const [shown] = (await call("witnesses", "GET")).json.witnesses;
    assert.equal(shown.emailNotArriving, true);
    assert.equal(shown.reach, undefined, "not each report about them");
    assert.equal((await call("beneficiaries", "GET")).json.beneficiaries[0].emailNotArriving, false);
    advanceClockForTesting(60_000);
    await report("m2", "priya@example.com", "delivered");
    assert.deepEqual((await call("handover", "GET")).json.emailTrouble.people, []);
  });

  test("the Owner is told about their own address", async () => {
    await signedIn();
    await report("m1", OWNER, "invalid_address");
    assert.equal((await call("handover", "GET")).json.emailTrouble.owner, true);
  });

  test("correcting the address clears it; the old link stops working and a new email is needed", async () => {
    await signedIn();
    vault.markHolder("wit-1", "sentAt");
    const { linkId } = witness();
    await report("m1", "priya@example.com", "hard_bounce");
    assert.equal((await call("witnesses", "PATCH", "?id=wit-1", { email: " priya@example.org " })).status, 200);
    assert.deepEqual((await call("handover", "GET")).json.emailTrouble.people, []);
    assert.equal(witness().email, "priya@example.org");
    assert.equal(witness().sentAt, undefined);
    assert.equal((await requestHolderCode(linkId)).ok, false, "whoever has the old email has nothing");
    assert.equal(vault.getHandover()?.rotateNeeded, undefined, "the same person: nobody else needs a new email");
    advanceClockForTesting(60_000);
    await report("m1b", "priya@example.com", "blocked");
    assert.deepEqual((await call("handover", "GET")).json.emailTrouble.people, [], "a late report about the old address");
  });

  test("a correction follows the same rules as naming someone", async () => {
    await signedIn();
    const fix = (email: unknown, id = "wit-1") => call("witnesses", "PATCH", `?id=${id}`, { email } as object);
    assert.equal((await fix("not an address")).status, 400);
    assert.equal((await fix(null)).status, 400);
    assert.equal((await fix(`${"x".repeat(250)}@example.com`)).status, 400);
    assert.equal((await fix(OWNER.toUpperCase())).status, 400, "the Owner's own");
    assert.equal((await fix("anita@example.com")).status, 409, "someone already named");
    assert.equal((await fix("new@example.com", "nobody")).status, 404);
    assert.equal(witness().email, "priya@example.com");
  });

  test("another Owner's people with other addresses are not touched; the same address is flagged for both", async () => {
    authStore.users.set("user-2", { id: "user-2", name: "Lila", email: "lila@example.com" } as never);
    const other = vaultFor("user-2");
    other.addWitness({ id: "w2", name: "Priya", email: "priya@example.com", linkId: newLinkId(), createdAt: "t" });
    other.addBeneficiary({ id: "b2", name: "Om", relationship: "Son", email: "om@example.com", linkId: newLinkId(), createdAt: "t" });
    await report("m1", "priya@example.com", "hard_bounce");
    assert.equal(notArriving(other.getWitnesses()[0].reach, "priya@example.com"), true);
    assert.equal(other.getBeneficiaries()[0].reach, undefined);
  });

  test("under EMAIL_REDIRECT_TO, the report counts for the person the email was meant for", async () => {
    process.env.EMAIL_REDIRECT_TO = "tester@example.com";
    try {
      await requestHolderCode(witness().linkId);
      await report(emailTo("priya@example.com", "code:").providerId, "tester@example.com", "hard_bounce");
      assert.equal(notArriving(witness().reach, "priya@example.com"), true);
      assert.equal(vault.ownerNotReached(OWNER), false);
    } finally {
      delete process.env.EMAIL_REDIRECT_TO;
    }
  });
});
