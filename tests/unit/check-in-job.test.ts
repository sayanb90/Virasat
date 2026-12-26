/**
 * The check-in ladder on the real clock, and the job that sends it.
 *
 * Time moves with the server clock's test offset (lib/auth/clock), the same
 * clock production reads; nothing here touches `simulatedElapsedDays`.
 */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { authStore } from "@/lib/auth/store";
import { advanceClockForTesting, now, resetClockForTesting } from "@/lib/auth/clock";
import { resetVaultsForTesting, vaultFor } from "@/lib/state/mockDatabase";
import { listOutbox, resetOutbox } from "@/lib/email/outbox";
import { sendEmail } from "@/lib/email";
import { dispatchDueEmails } from "@/lib/email/dispatch";
import { generateNotificationsForElapsedDays } from "@/lib/state/heartbeatMachine";
import { runCheckInJob, startCheckInJob } from "@/lib/jobs/daily";
import { quietConsole } from "./harness";

const DAY = 86_400_000;
let restore: () => void;

/** The days an email step of a 365-day ladder falls due, in order. */
const STEP_DAYS = generateNotificationsForElapsedDays(365, 365)
  .filter((n) => n.channel === "Email" && n.phase >= 1 && n.phase <= 3)
  .map((n) => n.sentAtSimulatedDay)
  .sort((a, b) => a - b);

function owner(id: string, email: string) {
  authStore.users.set(id, { id, name: id, email } as never);
  authStore.usersByEmail.set(email, id);
  const vault = vaultFor(id);
  vault.checkIn();
  return vault;
}

const sentTo = (email: string) => listOutbox().filter((e) => e.to === email && e.status === "sent");
const ladderSentTo = (email: string) => sentTo(email).filter((e) => e.idempotencyKey.startsWith("ladder:"));

beforeEach(() => {
  restore = quietConsole();
  authStore.resetForTesting();
  resetVaultsForTesting();
  resetOutbox();
  resetClockForTesting();
  process.env.EMAIL_DRIVER = "console";
});
afterEach(() => {
  resetClockForTesting();
  delete process.env.EMAIL_DRIVER;
  restore();
});

describe("the clock", () => {
  test("elapsed days come from the last check-in on the server clock", () => {
    const vault = owner("u1", "a@example.com");
    assert.equal(vault.elapsedDays(), 0);
    advanceClockForTesting(10 * DAY + 5_000);
    assert.equal(vault.elapsedDays(), 10);
    assert.equal(vault.simulatedElapsedDays, 10, "the old name reads the same clock");
  });

  test("setting the old name moves the check-in date, so tests and production share one clock", () => {
    const vault = owner("u1", "a@example.com");
    // The clock runs on between two readings, so the date lies between them.
    const before = now().getTime();
    vault.simulatedElapsedDays = 42;
    const after = now().getTime();
    assert.equal(vault.elapsedDays(), 42);
    const set = new Date(vault.lastCheckInDate).getTime() + 42 * DAY;
    assert.ok(before <= set && set <= after, `${before} <= ${set} <= ${after}`);
  });

  test("a check-in starts a new cycle", () => {
    const vault = owner("u1", "a@example.com");
    const before = vault.cycleId;
    advanceClockForTesting(100 * DAY);
    vault.checkIn();
    assert.equal(vault.elapsedDays(), 0);
    assert.notEqual(vault.cycleId, before);
  });
});

describe("the check-in job", () => {
  test("a healthy Owner is sent nothing", async () => {
    owner("u1", "a@example.com");
    advanceClockForTesting(100 * DAY);
    const r = await runCheckInJob();
    assert.equal(r.owners, 1);
    assert.equal(r.sent, 0);
    assert.deepEqual(listOutbox(), []);
  });

  test("run daily through a whole cycle, each step goes out once, on its day", async () => {
    owner("u1", "a@example.com");
    for (let day = 1; day < 365; day++) {
      advanceClockForTesting(DAY);
      const before = ladderSentTo("a@example.com").length;
      await runCheckInJob();
      const sent = ladderSentTo("a@example.com").length - before;
      assert.equal(sent, STEP_DAYS.filter((d) => d === day).length > 0 ? 1 : 0, `day ${day}`);
    }
    assert.equal(ladderSentTo("a@example.com").length, new Set(STEP_DAYS).size, "one email per step day, none twice");
    assert.equal(listOutbox().filter((e) => e.status === "skipped").length, 0, "a daily run never needs to skip");
  });

  test("an Owner first seen late gets the latest step only; the earlier ones are skipped for good", async () => {
    const vault = owner("u1", "a@example.com");
    vault.simulatedElapsedDays = STEP_DAYS[7]; // eight steps due at once
    const r = await runCheckInJob();
    assert.equal(r.sent, 1);
    assert.equal(r.skipped, 7);
    assert.equal(ladderSentTo("a@example.com").length, 1);
    assert.match(ladderSentTo("a@example.com")[0].idempotencyKey, /notif-p2-3$/, "the latest step");
    // A later run never sends a skipped step.
    await runCheckInJob();
    assert.equal(ladderSentTo("a@example.com").length, 1);
  });

  test("a second run the same day sends nothing", async () => {
    const vault = owner("u1", "a@example.com");
    vault.simulatedElapsedDays = STEP_DAYS[0];
    assert.equal((await runCheckInJob()).sent, 1);
    const again = await runCheckInJob();
    assert.equal(again.sent, 0);
    assert.equal(ladderSentTo("a@example.com").length, 1);
  });

  test("an Owner on vacation is sent nothing; an expired hold is settled and the timer resumes", async () => {
    const vault = owner("u1", "a@example.com");
    vault.simulatedElapsedDays = STEP_DAYS[0] - 1;
    vault.startVacation(new Date(now().getTime() + 30 * DAY));
    advanceClockForTesting(20 * DAY);
    assert.equal((await runCheckInJob()).sent, 0, "paused");
    advanceClockForTesting(15 * DAY); // the hold ended 5 days ago
    await runCheckInJob();
    assert.equal(vault.isOnVacation(), false);
    // 30 paused days credited back: the Owner is 5 days on from where they left.
    assert.equal(vault.elapsedDays(), STEP_DAYS[0] - 1 + 5);
    assert.equal(ladderSentTo("a@example.com").length, 1, "the first step, now due on resumed time");
  });

  test("a hold gives back all its time, even when its start is recorded after its end was set", () => {
    // The API sets `until` to now + 30 days, then starts the hold a moment
    // later. That hold is a few milliseconds short of 30 days and must still
    // hand back 30, not 29.
    const vault = owner("u1", "a@example.com");
    vault.simulatedElapsedDays = 100;
    const t0 = now().getTime();
    vault.startVacation(new Date(t0 + 30 * DAY), new Date(t0 + 5));
    vault.settleVacation(new Date(t0 + 35 * DAY));
    assert.equal(vault.elapsedDays(new Date(t0 + 35 * DAY)), 105);
  });

  test("each Owner gets their own ladder: one Owner's reminder does not silence another's", async () => {
    owner("u1", "a@example.com").simulatedElapsedDays = STEP_DAYS[0];
    owner("u2", "b@example.com").simulatedElapsedDays = STEP_DAYS[0];
    await runCheckInJob();
    assert.equal(ladderSentTo("a@example.com").length, 1);
    assert.equal(ladderSentTo("b@example.com").length, 1);
  });

  test("after a check-in, next cycle's reminders are sent again", async () => {
    const vault = owner("u1", "a@example.com");
    vault.simulatedElapsedDays = STEP_DAYS[0];
    await runCheckInJob();
    vault.checkIn();
    vault.simulatedElapsedDays = STEP_DAYS[0];
    await runCheckInJob();
    assert.equal(ladderSentTo("a@example.com").length, 2);
  });

  test("an account that no longer exists is passed over", async () => {
    vaultFor("orphan").simulatedElapsedDays = STEP_DAYS[0];
    const r = await runCheckInJob();
    assert.equal(r.owners, 0);
    assert.deepEqual(listOutbox(), []);
  });

  test("the job and an Owner opening the app at once send a step once", async () => {
    const vault = owner("u1", "a@example.com");
    vault.simulatedElapsedDays = STEP_DAYS[0];
    await Promise.all([
      runCheckInJob(),
      dispatchDueEmails(vault, { name: "u1", email: "a@example.com" }),
      runCheckInJob(),
    ]);
    assert.equal(ladderSentTo("a@example.com").length, 1);
  });

  test("a failed send stays retryable", async () => {
    const vault = owner("u1", "a@example.com");
    vault.simulatedElapsedDays = STEP_DAYS[0];
    process.env.EMAIL_DRIVER = "nonsense";
    assert.equal((await runCheckInJob()).failed, 1);
    process.env.EMAIL_DRIVER = "console";
    assert.equal((await runCheckInJob()).sent, 1);
  });

  test("the scheduled job runs, does not overlap itself, and stops", async () => {
    const vault = owner("u1", "a@example.com");
    vault.simulatedElapsedDays = STEP_DAYS[0];
    const lines: string[] = [];
    const job = startCheckInJob({ intervalMs: 60_000, firstRunMs: 60_000, log: (l) => lines.push(l) });
    try {
      const [a, b] = await Promise.all([job.runNow(), job.runNow()]);
      assert.equal(a, b, "a second call while one runs joins it");
      assert.equal(a.sent, 1);
      assert.ok(lines.some((l) => /1 sent/.test(l)));
      assert.match(lines[0], /every 1 min, first pass in 60 s/);
      assert.equal(lines.length, 2, "one line at start, one per pass");
    } finally {
      job.stop();
    }
  });

  test("a pass with nothing due still logs a line, so the job is seen alive", async () => {
    owner("u1", "a@example.com");
    const lines: string[] = [];
    const job = startCheckInJob({ intervalMs: 60_000, firstRunMs: 60_000, log: (l) => lines.push(l) });
    try {
      await job.runNow();
      assert.equal(lines.at(-1), "[check-in job] 1 owner(s): nothing due");
    } finally {
      job.stop();
    }
  });
});

describe("sendEmail's claim", () => {
  test("two sends of one key at once: one goes out", async () => {
    const message = {
      to: { email: "x@example.com", name: "X" },
      subject: "s",
      text: "t",
      html: "<p>t</p>",
      idempotencyKey: "once",
    };
    const results = await Promise.all([sendEmail(message), sendEmail(message)]);
    assert.equal(results.filter((r) => r.skipped).length, 1);
    assert.equal(sentTo("x@example.com").length, 1);
  });
});
