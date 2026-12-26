import { Given, When, Then } from "@cucumber/cucumber";
import assert from "assert";

import {
  billingConcern,
  safetyCheckIn,
  checkOnOwner,
  confirmOtherSide,
  releaseWarning,
  releaseStopped,
  familyPdf,
  handoverCode,
  verificationCode,
  alreadyRegistered,
  newDeviceSignedIn,
  passwordChanged,
  recoveryStarted,
  type TemplateContext,
} from "../../lib/email/templates";
import { parseFrom, resolveDriver, sendEmail } from "../../lib/email";
import { listOutbox, resetOutbox, alreadySent } from "../../lib/email/outbox";
import type { EmailMessage } from "../../lib/email/types";

const CTX: TemplateContext = { appUrl: "https://legacrypt.test" };

/*
 * Stand-ins for the secrets that must never appear. These are the exact
 * shapes the real values take: a 64-char hex master key, a PEM private key,
 * the user's passphrase, and a note body.
 */
const MASTER_KEY_HEX = "ec8d2eb65ff27afb1122334455667788990011223344556677889900aabbccdd";
const RECOVERY_KEY_PEM =
  "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQ\n-----END PRIVATE KEY-----";
const PASSPHRASE = "LegacryptMaster2026!#";
const NOTE_BODY = "Bank locker 447, Canara Bank Jayanagar. Key is in the almirah.";
/** The handover code: in exactly one email, the one that carries nothing else. */
const HANDOVER_CODE = "7KQ2M9XRT4VBH8NC";

let message: EmailMessage;
let lastDriverName = "";

function build(template: string): EmailMessage {
  switch (template) {
    case "gentle":
    case "urgent":
    case "critical":
      return safetyCheckIn(CTX, {
        ownerName: "Mr Sharma",
        ownerEmail: "sharma@example.com",
        tone: template,
        daysUntilRelease: 20,
        notificationId: `notif-${template}-1`,
        cycleKey: "cycle-1",
      });
    case "billing-concern":
      return billingConcern(CTX, { ownerName: "Mr Sharma", ownerEmail: "sharma@example.com", key: "user-1:2026-12-22" });
    case "check-on-owner":
      return checkOnOwner(CTX, { to: "meera@example.com", name: "Meera", ownerName: "Mr Sharma", role: "witness", cycleKey: "cycle-1", holderId: "wit-1", invitation: "Please keep this email — from Mr Sharma" });
    case "check-on-owner-unreachable":
      return checkOnOwner(CTX, { to: "meera@example.com", name: "Meera", ownerName: "Mr Sharma", role: "witness", cycleKey: "cycle-1", holderId: "wit-1", invitation: "Please keep this email — from Mr Sharma", unreachable: true });
    case "confirm-other-side":
      return confirmOtherSide(CTX, { to: "anita@example.com", name: "Anita", ownerName: "Mr Sharma", confirmerName: "Meera", role: "beneficiary", releaseId: "rel-1", holderId: "ben-1", invitation: "Please keep this email — from Mr Sharma" });
    case "release-warning":
      return releaseWarning(CTX, {
        to: "sharma@example.com",
        ownerName: "Mr Sharma",
        confirmers: ["Meera", "Anita"],
        deliverOn: new Date("2026-12-26T10:00:00Z"),
        stopToken: "stop_abc123",
        releaseId: "rel-1",
        step: "cool-0",
      });
    case "release-stopped":
      return releaseStopped(CTX, { to: "meera@example.com", name: "Meera", ownerName: "Mr Sharma", role: "witness", releaseId: "rel-1", holderId: "wit-1" });
    case "family-pdf":
      return familyPdf(CTX, {
        to: "anita@example.com",
        name: "Anita",
        ownerName: "Mr Sharma",
        releaseId: "rel-1",
        beneficiaryId: "ben-1",
        part: 1,
        parts: 1,
        pdfBase64: Buffer.from(`%PDF-1.7 /Encrypt ${NOTE_BODY} ${HANDOVER_CODE}`).toString("base64"),
        copy: "v1",
      });
    case "handover-code":
      return handoverCode(CTX, { to: "anita@example.com", name: "Anita", ownerName: "Mr Sharma", code: HANDOVER_CODE, releaseId: "rel-1", beneficiaryId: "ben-1", copy: "v1" });
    case "code":
      return verificationCode(CTX, {
        email: "sharma@example.com",
        code: "482915",
        purpose: "new-device",
        sendId: "s1",
      });
    case "already-signed-up":
      return alreadyRegistered(CTX, { email: "sharma@example.com", sendId: "s1" });
    case "new-device":
      return newDeviceSignedIn(CTX, {
        email: "sharma@example.com",
        name: "Mr Sharma",
        deviceName: "iPhone",
        deviceId: "dev-1",
      });
    case "password-changed":
      return passwordChanged(CTX, { email: "sharma@example.com", name: "Mr Sharma", sendId: "s1" });
    case "recovery-started":
      return recoveryStarted(CTX, {
        email: "sharma@example.com",
        name: "Mr Sharma",
        releasableAt: new Date("2026-11-01T10:00:00Z"),
        cancelToken: "cancel_abc123",
        recoveryId: "rec-1",
      });
    default:
      throw new Error(`Unknown template "${template}" in the test table.`);
  }
}

/** Every part of the message a recipient could read. */
function allText(m: EmailMessage): string {
  return [m.subject, m.text, m.html ?? ""].join("\n");
}

Given("an email built from the {string} template", function (template: string) {
  message = build(template);
});

function assertAbsent(needle: string, label: string): void {
  const haystack = allText(message);
  assert.ok(haystack.length > 0, "The message was empty, so this proves nothing.");
  assert.ok(
    !haystack.includes(needle),
    `${label} appeared in the email "${message.subject}".`
  );
  // A prefix is as damaging as the whole string for key material.
  const prefix = needle.replace(/\s+/g, "").slice(0, 16);
  if (prefix.length === 16) {
    assert.ok(
      !haystack.replace(/\s+/g, "").includes(prefix),
      `A 16-character prefix of ${label} appeared in the email "${message.subject}".`
    );
  }
}

Then("the message should not contain the master key", function () {
  assertAbsent(MASTER_KEY_HEX, "The master key");
});

Then("the message should not contain the recovery key", function () {
  assertAbsent(RECOVERY_KEY_PEM, "The recovery key");
  assert.ok(
    !allText(message).includes("BEGIN PRIVATE KEY"),
    "A PEM private key block appeared in the email."
  );
});

Then("the message should not contain the passphrase", function () {
  assertAbsent(PASSPHRASE, "The passphrase");
});

Then("the message should not contain the note body", function () {
  assertAbsent(NOTE_BODY, "A note body");
});

/**
 * The exact-string checks above only catch a template that interpolates one
 * of those specific test values. This catches the general case: anything in
 * the message that has the *shape* of a secret, however it got there.
 */
Then("the message should contain nothing shaped like a secret", function () {
  const haystack = allText(message);
  const patterns: Array<{ re: RegExp; what: string }> = [
    { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, what: "a PEM private key block" },
    { re: /\b[0-9a-fA-F]{32,}\b/, what: "a run of 32+ hex characters (a key or IV)" },
    { re: /\b[A-Za-z0-9+/]{40,}={0,2}\b/, what: "a long base64 blob" },
  ];

  const found = patterns.filter((p) => p.re.test(haystack));
  assert.deepStrictEqual(
    found.map((f) => f.what),
    [],
    `The email "${message.subject}" contains ${found.map((f) => f.what).join(" and ")}. ` +
      "No legaCrypt email may carry key material."
  );
});

Then("the message should have a plain text part", function () {
  assert.ok(
    message.text && message.text.trim().length > 0,
    "The message has no plain text part, which this audience often needs."
  );
});

Then("the message should carry no attachment", function () {
  assert.deepStrictEqual(message.attachments ?? [], [], `"${message.subject}" carries an attachment.`);
});

Then("the message should not contain the handover code", function () {
  const haystack = allText(message).replace(/\s+/g, "");
  assert.ok(!haystack.includes(HANDOVER_CODE), `The handover code appeared in "${message.subject}".`);
});

Then("the message should contain the handover code and nothing of the notes", function () {
  assert.ok(allText(message).replace(/\s+/g, "").includes(HANDOVER_CODE), "The code email has no code in it.");
  assertAbsent(NOTE_BODY, "A note body");
});

Then("the message should carry one PDF, and say the code comes separately", function () {
  const files = message.attachments ?? [];
  assert.equal(files.length, 1, "The notes email should carry exactly one PDF.");
  assert.equal(files[0].contentType, "application/pdf");
  assert.match(files[0].filename, /\.pdf$/);
  assert.match(message.text.toLowerCase(), /not in this email[\s\S]*separately/, "The reader is not told where the code is.");
});

Then("the message should avoid the words {string}", function (list: string) {
  const banned = list.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean);
  const haystack = allText(message).toLowerCase();
  const found = banned.filter((w) => haystack.includes(w));
  assert.deepStrictEqual(
    found,
    [],
    `These engineering words reached a 65+ reader: ${found.join(", ")}`
  );
});

Then("the message should contain a link to stop it", function () {
  assert.ok(
    message.text.includes("https://legacrypt.test/handover/stop#stop_abc123"),
    `The warning had no stop link. Text was:\n${message.text}`
  );
});

/* --- Idempotency and driver configuration ----------------------------- */

let sendResults: Array<{ ok: boolean; skipped?: boolean; error?: string }> = [];

function fixedMessage(): EmailMessage {
  return {
    to: { email: "anita@example.com", name: "Anita" },
    subject: "Test",
    text: "Test body",
    idempotencyKey: "fixed-key-1",
  };
}

Given("a console mailer with an empty outbox", function () {
  process.env.EMAIL_DRIVER = "console";
  resetOutbox();
  sendResults = [];
});

Given("a mailer whose driver is not configured", function () {
  process.env.EMAIL_DRIVER = "resend";
  delete process.env.RESEND_API_KEY;
  resetOutbox();
  sendResults = [];
});

Given("the email driver is set to {string}", function (name: string) {
  process.env.EMAIL_DRIVER = name;
  lastDriverName = name;
});

When("the same message is sent three times", async function () {
  for (let i = 0; i < 3; i++) sendResults.push(await sendEmail(fixedMessage()));
});

When("the same message is sent twice", async function () {
  for (let i = 0; i < 2; i++) sendResults.push(await sendEmail(fixedMessage()));
});

Then("only one email should have left the building", function () {
  const actuallySent = sendResults.filter((r) => r.ok && !r.skipped);
  assert.strictEqual(
    actuallySent.length,
    1,
    `Expected exactly one real send, got ${actuallySent.length}.`
  );
  assert.strictEqual(sendResults.filter((r) => r.skipped).length, 2);
});

Then("the outbox should hold {int} entry", function (count: number) {
  assert.strictEqual(listOutbox().length, count);
});

Then("both attempts should be recorded as failures", function () {
  assert.strictEqual(sendResults.length, 2);
  assert.ok(sendResults.every((r) => !r.ok), "A send succeeded without a configured driver.");
  assert.strictEqual(listOutbox().filter((e) => e.status === "failed").length, 2);
});

Then("the message should still be retryable", function () {
  assert.strictEqual(
    alreadySent("fixed-key-1"),
    false,
    "A failed send closed the idempotency key, so a release notice could be lost forever."
  );
});

Then("the mailer should report that it is not ready", function () {
  assert.strictEqual(resolveDriver().ready, false);
});

Then("the reason should name the valid drivers", function () {
  const reason = resolveDriver().notReadyReason ?? "";
  for (const expected of ["console", "resend", "sendgrid"]) {
    assert.ok(reason.includes(expected), `The reason did not mention "${expected}": ${reason}`);
  }
  assert.ok(reason.includes(lastDriverName), "The reason did not quote the bad driver name.");
});

/* --- EMAIL_FROM parsing ----------------------------------------------- */

Then("parsing {string} should give name {string} and address {string}", function (
  raw: string,
  name: string,
  email: string
) {
  const parsed = parseFrom(raw);
  assert.strictEqual(parsed.name ?? "", name);
  assert.strictEqual(parsed.email, email);
});
