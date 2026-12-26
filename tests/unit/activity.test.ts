/** The security log (lib/state/activity.ts): what is recorded, and that it can be put into words. */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { ACTIVITY, type ActivityRecord } from "@/lib/state/activity";
import { MockZeroKnowledgeDatabase } from "@/lib/state/mockDatabase";
import { dispatchDueEmails } from "@/lib/email/dispatch";
import { quietConsole, resetServer } from "./harness";

const DAY = 86_400_000;
let restoreConsole: () => void;
beforeEach(() => {
  restoreConsole = quietConsole();
  resetServer();
});
afterEach(() => restoreConsole());

const entries = (vault: MockZeroKnowledgeDatabase) => vault.getAuditLogs() as ActivityRecord[];
const blanks = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);

describe("the security log", () => {
  test("every event carries the facts its words need, and nothing about what a note says", () => {
    const vault = new MockZeroKnowledgeDatabase();
    const note = {
      id: "n", title: "HDFC locker", subcategoryId: "banks.nominees", ciphertextHex: "ab", ivHex: "cd", mimeType: "text/plain",
      createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", assignedBeneficiaryIds: [],
    };
    vault.addVaultItem(note);
    vault.updateVaultItem("n", { title: "Will" });
    vault.deleteVaultItem("n");
    const person = { email: "p@example.com", linkId: "l", createdAt: "t" };
    vault.addWitness({ id: "w", name: "Priya", ...person });
    vault.addBeneficiary({ id: "b", name: "Anita", relationship: "Daughter", ...person });
    const code = () =>
      vault.setHandover({ serverPiece: "s", witnessPieceHash: "w", beneficiaryPieceHash: "b", sealed: { ciphertextHex: "a", ivHex: "b" } } as never);
    code();
    vault.updateSettings({ checkInCycleDays: 183 });
    const at = new Date("2026-12-01T10:00:00Z");
    vault.startVacation(new Date(at.getTime() + 30 * DAY), at);
    vault.settleVacation(new Date(at.getTime() + 5 * DAY));
    const both = () => {
      vault.recordConfirmation("witness", { id: "w", name: "Priya" }, "p", at);
      vault.recordConfirmation("beneficiary", { id: "b", name: "Anita" }, "p", at);
    };
    for (const why of ["releaseStoppedByCheckIn", "releaseStoppedInApp", "releaseStoppedByEmail"] as const) {
      both();
      vault.stopRelease(why);
    }
    both();
    code();
    vault.recordConfirmation("witness", { id: "w", name: "Priya" }, "p", at);
    vault.expireLoneConfirmation(new Date(at.getTime() + 31 * DAY));
    both();
    vault.markOwnerWarned(at, new Date(at.getTime() + 22 * DAY));
    vault.holdRelease(at, true);
    vault.markOwnerWarned(at, new Date(at.getTime() + 23 * DAY));
    const bounced = (email: string) =>
      vault.noteDelivery("meera@example.com", email, { id: email, messageId: email, email, result: "hard_bounce", at });
    bounced("meera@example.com");
    bounced("p@example.com");
    vault.changeHolderEmail("w", "priya@example.com");
    vault.markDelivered();
    vault.deleteWitness("w");
    vault.deleteBeneficiary("b");

    const seen = new Set(entries(vault).map((e) => e.event));
    const elsewhere = [
      "checkedIn", "remindersSent", "remindersFailed", "deliveryWaiting",
      // From the contact log (tests/unit/email-bounces.test.ts).
      "askedByEmail", "askedByPhone", "warnedByEmail", "warnedByPhone", "accountByEmail", "accountByPhone",
      "witnessWrittenTo", "beneficiaryWrittenTo", "someoneWrittenTo",
    ];
    assert.deepEqual(Object.keys(ACTIVITY).filter((e) => !seen.has(e as never)).sort(), elsewhere.sort());
    for (const e of entries(vault)) {
      const { title, details } = ACTIVITY[e.event];
      assert.deepEqual(blanks(title + details).sort(), Object.keys(e.facts ?? {}).sort(), e.event);
      assert.ok(!Number.isNaN(Date.parse(e.at)), e.event);
    }
    assert.ok(!/HDFC|Will/.test(JSON.stringify(entries(vault))));
    const kept = MockZeroKnowledgeDatabase.fromSnapshot(JSON.parse(JSON.stringify(vault.toSnapshot())));
    assert.deepEqual(kept.getAuditLogs(), vault.getAuditLogs());
  });

  test("speaks to the Owner, not to an engineer", () => {
    for (const e of Object.values(ACTIVITY)) {
      assert.doesNotMatch(`${e.title} ${e.details}`, /ciphertext|AES|blob|zero-knowledge|cryptograph|vault|heartbeat|escalation|sync/i);
    }
  });

  test("reminders that cannot be sent are noted once a day, not every time the app opens", async () => {
    const vault = new MockZeroKnowledgeDatabase();
    vault.simulatedElapsedDays = 340;
    const owner = { userId: "u", name: "Meera", email: "meera@example.com" };
    const before = process.env.EMAIL_DRIVER;
    const key = process.env.BREVO_API_KEY;
    process.env.EMAIL_DRIVER = "brevo";
    delete process.env.BREVO_API_KEY; // so that sending fails, without a network call
    try {
      assert.ok((await dispatchDueEmails(vault, owner)).failed > 0);
      assert.ok((await dispatchDueEmails(vault, owner)).failed > 0);
    } finally {
      if (before === undefined) delete process.env.EMAIL_DRIVER;
      else process.env.EMAIL_DRIVER = before;
      if (key !== undefined) process.env.BREVO_API_KEY = key;
    }
    assert.equal(entries(vault).filter((e) => e.event === "remindersFailed").length, 1);
  });
});
