// The browser crypto helpers reach for window.crypto.
const g = globalThis as { window?: unknown };
if (!g.window) g.window = globalThis;

import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { authStore } from "@/lib/auth/store";
import * as flows from "@/lib/auth/flows";
import { vaultFor, resetVaultsForTesting } from "@/lib/state/mockDatabase";
import { resetOutbox } from "@/lib/email/outbox";
import { loginProof, openWithPassword, openWithRecoveryCode } from "@/lib/crypto/account";
import { importVaultKey } from "@/lib/crypto/keys";
import { decryptAndUnpackSecretPayload } from "@/lib/crypto/payloadCodec";
import { cycleBoundaries, getPhaseFromElapsedDays } from "@/lib/state/heartbeatMachine";
import { demoPassword, elapsedDaysFor, generateMockDb, plusAddress, type LadderStage } from "@/lib/dev/mockDb";
import { sendMockEmails } from "@/lib/dev/mockEmails";
import { redirected, sendEmail } from "@/lib/email";
import { quietConsole } from "./harness";
import { advanceClockForTesting, resetClockForTesting } from "@/lib/auth/clock";
import { pieceHash } from "@/lib/handover/code";
import { readHandoverHash } from "@/lib/routes";

const INBOX = "tester@example.com";
const PASSWORD = "Mango-River-Lamp-42";
// The data is seeded as of this moment, and the server clock is set to it, so
// each account's elapsed days are what its stage says whatever today is.
const SEEDED_AT = new Date("2026-10-24T12:00:00Z");

beforeEach(() => {
  authStore.resetForTesting();
  resetVaultsForTesting();
  resetOutbox();
  process.env.EMAIL_DRIVER = "console";
  delete process.env.EMAIL_REDIRECT_TO;
  resetClockForTesting();
  advanceClockForTesting(SEEDED_AT.getTime() - Date.now());
});
afterEach(() => resetClockForTesting());

async function seed() {
  const restore = quietConsole();
  try {
    return await generateMockDb({ inbox: INBOX, password: PASSWORD, now: SEEDED_AT });
  } finally {
    restore();
  }
}

describe("the mock database", () => {
  test("one account per ladder stage, in one inbox's plus-addresses", async () => {
    const { password, accounts } = await seed();
    assert.equal(password, PASSWORD);
    assert.deepEqual(
      accounts.map((a) => [a.email, a.stage, a.phase]),
      [
        ["tester@example.com", "healthy", 0],
        ["tester+owner.gentle@example.com", "gentle", 1],
        ["tester+owner.urgent@example.com", "urgent", 2],
        ["tester+owner.critical@example.com", "critical", 3],
        ["tester+owner.released@example.com", "released", 4],
        ["tester+owner.vacation@example.com", "on-vacation", 1],
      ]
    );
    for (const a of accounts) {
      const vault = vaultFor(a.userId);
      assert.equal(vault.getSettings().checkInCycleDays, a.cycleDays);
      assert.equal(vault.simulatedElapsedDays, a.elapsedDays);
      assert.equal(
        new Date(vault.lastCheckInDate).getTime(),
        new Date("2026-10-24T12:00:00Z").getTime() - a.elapsedDays * 86_400_000
      );
      assert.ok(a.beneficiaries.every((b) => /^tester\+[a-z]+@example\.com$/.test(b)));
    }
    assert.equal(vaultFor(accounts[5].userId).isOnVacation(new Date("2026-10-25T00:00:00Z")), true);
    assert.equal(authStore.sessions.size, 0, "seeded accounts start signed out");
    assert.equal(authStore.lastCodesForTesting.size, 0, "no codes are left captured");
    assert.equal(authStore.captureCodesForTesting, false);
  });

  test("a seeded account signs in with its password, and its notes really decrypt", async () => {
    const { accounts } = await seed();
    const main = accounts[0];
    const kdf = flows.prelogin(main.email);
    assert.ok(kdf.ok);
    assert.equal(kdf.data.algorithm, "argon2id", "made the way new accounts are");
    const { authKeyHex } = await loginProof(PASSWORD, kdf.data);
    const login = await flows.login({ email: main.email, authKeyHex });
    assert.ok(login.ok, JSON.stringify(login));
    const vaultKey = await importVaultKey(await openWithPassword(PASSWORD, kdf.data, login.data.wrappedVaultKey));

    const notes = vaultFor(main.userId).getVaultItems();
    assert.equal(notes.length, 6);
    for (const n of notes) {
      assert.match(n.id, /^note-/);
      const opened = await decryptAndUnpackSecretPayload(n.ciphertextHex, n.ivHex, vaultKey);
      assert.ok((opened.textNotes ?? "").length > 20, n.title);
    }
    const nominee = notes.find((n) => n.subcategoryId === "banks.nominees")!;
    assert.match((await decryptAndUnpackSecretPayload(nominee.ciphertextHex, nominee.ivHex, vaultKey)).textNotes!, /Nominee is Meera/);
    assert.equal(nominee.assignedBeneficiaryIds.length, 1, "addressed to Meera only");
  });

  test("the printed Recovery Kit code opens the main account's vault", async () => {
    const { accounts } = await seed();
    const main = accounts[0];
    assert.match(main.recoveryCode!, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){4}$/);
    assert.equal(accounts[1].recoveryCode, undefined, "only the main account's is printed");
    const user = authStore.users.get(main.userId)!;
    const bytes = await openWithRecoveryCode(main.recoveryCode!, user.recovery!.wrappedVaultKey);
    assert.equal(bytes.length, 32);
  });

  test("each Owner has a handover code, and holders whose emails were sent or not, as seeded", async () => {
    const { accounts } = await seed();
    const vault = vaultFor(accounts[0].userId);
    assert.equal(vault.getHandover()?.version, 1);
    assert.deepEqual(vault.getWitnesses().map((f) => [f.email, Boolean(f.sentAt)]), [
      ["tester+priya@example.com", true],
      ["tester+rahul@example.com", false],
    ]);
    assert.deepEqual(accounts[0].witnesses, [
      { email: "tester+priya@example.com", sent: true },
      { email: "tester+rahul@example.com", sent: false },
    ]);
    // Every holder's link opens their own record, and carries a piece that matches the stored hash.
    for (const link of accounts[0].links) {
      const { linkId, piece } = readHandoverHash(link.path.slice(link.path.indexOf("#")));
      assert.equal(vault.holderByLink(linkId)?.holder.email, link.email);
      const expected = link.role === "witness" ? vault.getHandover()!.witnessPieceHash : vault.getHandover()!.beneficiaryPieceHash;
      assert.equal(await pieceHash(link.role, piece), expected);
    }
  });

  test("each Beneficiary with notes has a locked family copy of exactly their notes", async () => {
    const { accounts } = await seed();
    const vault = vaultFor(accounts[0].userId);
    const [meera, arjun] = vault.getBeneficiaries();
    // Meera: her two notes and the three for everyone. Arjun: his one and the three.
    assert.equal(vault.getFamilyCopy(meera.id)?.noteIds.length, 5);
    assert.equal(vault.getFamilyCopy(arjun.id)?.noteIds.length, 4);
    const pdf = Buffer.from(vault.getFamilyCopy(meera.id)!.parts[0], "base64").toString("latin1");
    assert.match(pdf, /^%PDF-/);
    assert.match(pdf, /\/Encrypt/);
    assert.ok(!pdf.includes("almirah"), "the note text is not readable without the code");
  });

  test("refuses to seed over accounts that already exist", async () => {
    await seed();
    await assert.rejects(generateMockDb({ inbox: INBOX, password: PASSWORD }), /already has an account/);
  });

  test("a flow that refuses stops the run and says which step", async () => {
    await assert.rejects(generateMockDb({ inbox: "not-an-email", password: PASSWORD }), /Could not start sign-up for not-an-email: .*valid email/);
  });

  test("without a password, one is made up and shared by every account", async () => {
    const restore = quietConsole();
    try {
      const { password, accounts } = await generateMockDb({ inbox: INBOX });
      assert.match(password, /^[A-Z][a-z]+-[A-Z][a-z]+-[A-Z][a-z]+-\d{2}$/);
      assert.equal(accounts.length, 6);
    } finally {
      restore();
    }
  });

  test("a generated password is three words and a number", async () => {
    let i = 0;
    const fixed = () => [0, 0.5, 0.99, 0.5][i++ % 4];
    assert.equal(demoPassword(fixed), "Mango-Monsoon-Saffron-55");
    assert.match(demoPassword(), /^[A-Z][a-z]+-[A-Z][a-z]+-[A-Z][a-z]+-\d{2}$/);
  });

  test("plus-addresses and stage days", () => {
    assert.equal(plusAddress("Me@Gmail.com"), "me@gmail.com");
    assert.equal(plusAddress("me@gmail.com", "meera"), "me+meera@gmail.com");
    assert.equal(plusAddress("me+old@gmail.com", "meera"), "me+meera@gmail.com", "an existing tag is replaced");
    const b = cycleBoundaries(365);
    const stages: LadderStage[] = ["healthy", "gentle", "urgent", "critical", "released", "on-vacation"];
    assert.deepEqual(stages.map((s) => elapsedDaysFor(s, 365)), [12, b.silentEnd + 2, b.gentleEnd + 2, b.urgentEnd + 2, 366, b.silentEnd + 2]);
    assert.equal(getPhaseFromElapsedDays(elapsedDaysFor("released", 90), 90).isTriggered, true);
  });
});

describe("sending what the seeded state calls for", () => {
  test("ladder reminders and check-on-the-Owner requests, once each; nothing for the healthy or the away", async () => {
    const { accounts } = await seed();
    const restore = quietConsole();
    try {
      const rows = await sendMockEmails(accounts);
      const by = (owner: string) => rows.filter((r) => r.owner === owner);
      // legaCrypt never sends a Witness or Beneficiary their email from the Owner.
      assert.deepEqual(by(accounts[0].email), [], "healthy: nothing");
      assert.ok(by(accounts[1].email).length >= 1 && by(accounts[1].email).every((r) => r.to === accounts[1].email));
      assert.ok(by(accounts[4].email).some((r) => r.to === "tester+mary@example.com" && /We have not heard from Joseph/.test(r.subject)));
      assert.deepEqual(by(accounts[5].email), [], "on vacation: nothing");
      // Owners past several ladder steps get one reminder, the latest; the
      // steps it supersedes are recorded as skipped and never sent.
      const sent = rows.filter((r) => r.status === "sent");
      assert.ok(rows.every((r) => r.status === "sent" || r.status === "skipped"));
      for (const owner of accounts.slice(1, 4)) {
        const reminders = sent.filter((r) => r.owner === owner.email && r.to === owner.email);
        assert.equal(reminders.length, 1, `${owner.email}: exactly one reminder`);
      }
      assert.deepEqual(await sendMockEmails(accounts), [], "a second run sends nothing again");
    } finally {
      restore();
    }
  });
});

describe("when the email driver fails", () => {
  test("each row carries the driver's error", async () => {
    const { accounts } = await seed();
    process.env.EMAIL_DRIVER = "nonsense";
    const restore = quietConsole();
    try {
      // Joseph, at the ladder's end: his Beneficiary is asked to check on him.
      const rows = await sendMockEmails(accounts.slice(4, 5));
      // Superseded ladder steps are recorded as skipped; every send that was tried failed.
      const tried = rows.filter((r) => r.status !== "skipped");
      assert.ok(tried.some((r) => r.to === "tester+mary@example.com"));
      for (const r of tried) {
        assert.equal(r.status, "failed");
        assert.match(r.error!, /EMAIL_DRIVER="nonsense" is not a driver/);
      }
    } finally {
      restore();
    }
  });
});

describe("EMAIL_REDIRECT_TO", () => {
  const message = {
    to: { email: "tester+meera@example.com", name: "Meera" },
    subject: "Hello",
    text: "Body",
    html: "<p>Body</p>",
    idempotencyKey: "k-1",
  };

  test("unset, or already the target: the message is untouched", () => {
    assert.equal(redirected(message, undefined), message);
    assert.equal(redirected(message, "  "), message);
    assert.equal(redirected(message, "TESTER+MEERA@example.com"), message);
  });

  test("set: delivered to one inbox, saying who it was for", () => {
    const r = redirected(message, "inbox@example.com");
    assert.deepEqual(r.to, { email: "inbox@example.com", name: "Meera" });
    assert.equal(r.subject, "[to tester+meera@example.com] Hello");
    assert.match(r.text, /^\[Redirected by EMAIL_REDIRECT_TO\. Meant for: Meera <tester\+meera@example\.com>\]\n\nBody$/);
    assert.match(r.html!, /Meant for: Meera &lt;tester\+meera@example\.com>\]<\/p><p>Body<\/p>$/);
    assert.equal(r.idempotencyKey, "k-1");
    const noName = redirected({ ...message, to: { email: "x@example.com" }, html: undefined }, "inbox@example.com");
    assert.match(noName.text, /Meant for: x@example\.com\]/);
    assert.equal(noName.html, undefined);
  });

  test("sendEmail hands the driver the redirected message, and the outbox keeps the intended recipient", async () => {
    process.env.EMAIL_REDIRECT_TO = "inbox@example.com";
    const lines: string[] = [];
    const log = console.log;
    console.log = (l: string) => void lines.push(l);
    try {
      const prev = process.env.NODE_ENV;
      (process.env as Record<string, string | undefined>).NODE_ENV = "development";
      try {
        assert.equal((await sendEmail(message)).ok, true);
      } finally {
        (process.env as Record<string, string | undefined>).NODE_ENV = prev;
      }
    } finally {
      console.log = log;
    }
    assert.match(lines.join("\n"), /To:\s+Meera <inbox@example\.com>/);
    assert.match(lines.join("\n"), /Subject: \[to tester\+meera@example\.com\] Hello/);
    const { listOutbox } = await import("@/lib/email/outbox");
    assert.equal(listOutbox()[0].to, "tester+meera@example.com");
  });
});
