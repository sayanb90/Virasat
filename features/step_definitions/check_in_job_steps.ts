import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "assert";
import { authStore } from "../../lib/auth/store";
import { advanceClockForTesting, now, resetClockForTesting } from "../../lib/auth/clock";
import { resetVaultsForTesting, vaultFor } from "../../lib/state/mockDatabase";
import { listOutbox, resetOutbox } from "../../lib/email/outbox";
import { generateNotificationsForElapsedDays } from "../../lib/state/heartbeatMachine";
import { runCheckInJob } from "../../lib/jobs/daily";

const DAY = 86_400_000;
let ownerId = "";

const ladder = (email: string, status: "sent" | "skipped") =>
  listOutbox().filter((e) => e.to === email && e.status === status && e.idempotencyKey.startsWith("ladder:"));

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const info = console.info;
  const log = console.log;
  console.info = () => {};
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.info = info;
    console.log = log;
  }
}

Given("an Owner {string} who checked in today", function (email: string) {
  authStore.resetForTesting();
  resetVaultsForTesting();
  resetOutbox();
  resetClockForTesting();
  process.env.EMAIL_DRIVER = "console";
  ownerId = `owner-${email}`;
  authStore.users.set(ownerId, { id: ownerId, name: "Asha", email } as never);
  authStore.usersByEmail.set(email, ownerId);
  vaultFor(ownerId).checkIn();
});

Given("the job has not run since the Owner's check-in", function () {
  assert.deepEqual(listOutbox(), []);
});

When("{int} days go by with the job running daily", async function (days: number) {
  for (let d = 0; d < days; d++) {
    advanceClockForTesting(DAY);
    await quietly(() => runCheckInJob());
  }
});

When("{int} days go by and the job runs once", async function (days: number) {
  advanceClockForTesting(days * DAY);
  await quietly(() => runCheckInJob());
});

When("the job runs again the same day", async function () {
  await quietly(() => runCheckInJob());
});

When("the Owner pauses for {int} days", function (days: number) {
  vaultFor(ownerId).startVacation(new Date(now().getTime() + days * DAY));
});

Then("{string} should have been sent {int} reminder(s)", function (email: string, n: number) {
  assert.strictEqual(ladder(email, "sent").length, n);
});

Then("{string} should have been sent one reminder per step of the ladder", function (email: string) {
  const steps = new Set(
    generateNotificationsForElapsedDays(365, 365)
      .filter((x) => x.channel === "Email" && x.phase >= 1 && x.phase <= 3)
      .map((x) => x.sentAtSimulatedDay)
  );
  assert.strictEqual(ladder(email, "sent").length, steps.size);
});

Then("no reminder should have been skipped", function () {
  assert.strictEqual(listOutbox().filter((e) => e.status === "skipped").length, 0);
});

Then("the earlier reminders should be recorded as skipped", function () {
  assert.ok(listOutbox().filter((e) => e.status === "skipped").length > 0);
});

After(function () {
  resetClockForTesting();
});
