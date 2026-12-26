/**
 * legaCrypt - The check-in job.
 *
 * Walks every Owner, closes out vacation holds that have ended, sends
 * whatever the check-in ladder says is due (lib/email/dispatch.ts), and moves
 * any release along (lib/handover/release.ts): the Owner's warnings during
 * the 21 days, then delivery. It runs inside the API process,
 * because that is where the stores live (one process per database,
 * lib/persistence/postgres.ts).
 *
 * Safe to run as often as you like. Every email is keyed on the Owner's
 * check-in cycle and the step, and the outbox sends a key once, so the
 * hourly tick below sends each step on the day it falls due and never twice.
 */

import { authStore } from "../auth/store";
import { now } from "../auth/clock";
import { allVaults } from "../state/mockDatabase";
import { dispatchDueEmails } from "../email/dispatch";
import { runRelease } from "../handover/release";
import { requestPersist } from "../persistence/signal";
import { endPaidTime, syncLiveness } from "../billing/apply";
import { resolveDriver } from "../billing";
import { runAllBillingFollowUps } from "../billing/followups";

export interface DailyRunSummary {
  owners: number;
  sent: number;
  skipped: number;
  failed: number;
  errors: string[];
}

/** One pass over every Owner. Never throws: one Owner's failure does not stop the rest. */
export async function runCheckInJob(at: Date = now()): Promise<DailyRunSummary> {
  const out: DailyRunSummary = { owners: 0, sent: 0, skipped: 0, failed: 0, errors: [] };
  for (const { userId, vault } of allVaults()) {
    const user = authStore.users.get(userId);
    if (!user) continue;
    out.owners += 1;
    try {
      vault.settleVacationIfExpired(at);
      const r = await dispatchDueEmails(vault, user);
      out.sent += r.sent;
      out.skipped += r.skipped;
      out.failed += r.failed;
      out.errors.push(...r.errors);
      // A release in progress: the Owner's warnings, then delivery.
      const rel = await runRelease(userId, vault, at);
      out.sent += rel.delivered + rel.warned;
      out.failed += rel.failed;
      out.errors.push(...rel.errors);
      // Billing's half of "is this Owner in escalation?", kept in step with
      // the ladder this pass has just run.
      syncLiveness(userId, at);
      endPaidTime(userId, at);
    } catch (err) {
      out.failed += 1;
      out.errors.push(`${userId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // Stop billing anyone whose account no longer allows it, and ask the
  // Owners a payment failure worried about. Retried every pass until done.
  try {
    const billing = await runAllBillingFollowUps(resolveDriver(), at);
    out.sent += billing.asked;
    out.failed += billing.failed;
    out.errors.push(...billing.errors);
  } catch (err) {
    out.failed += 1;
    out.errors.push(`billing: ${err instanceof Error ? err.message : String(err)}`);
  }
  requestPersist();
  return out;
}

export interface CheckInJob {
  /** Runs one pass now (also what the timer calls). */
  runNow(): Promise<DailyRunSummary>;
  stop(): void;
}

/**
 * Runs the job shortly after start, then every `intervalMs` (an hour by
 * default: a step falls due on a day, and an hourly pass sends it that day).
 * Overlapping passes are skipped, not queued.
 */
export function startCheckInJob({
  intervalMs = 60 * 60 * 1000,
  firstRunMs = 30 * 1000,
  log = console.info,
}: { intervalMs?: number; firstRunMs?: number; log?: (line: string) => void } = {}): CheckInJob {
  let running: Promise<DailyRunSummary> | undefined;

  const runNow = async () => {
    if (running) return running;
    running = runCheckInJob().finally(() => {
      running = undefined;
    });
    const r = await running;
    // One line a pass, so the log shows the job is alive even when nothing is due.
    log(
      r.sent || r.failed || r.skipped
        ? `[check-in job] ${r.owners} owner(s): ${r.sent} sent, ${r.skipped} skipped, ${r.failed} failed`
        : `[check-in job] ${r.owners} owner(s): nothing due`
    );
    for (const e of r.errors) log(`[check-in job] ${e}`);
    return r;
  };

  const tick = () => {
    runNow().catch((err: Error) => log(`[check-in job] failed: ${err.message}`));
  };
  log(`[check-in job] every ${Math.round(intervalMs / 60_000)} min, first pass in ${Math.round(firstRunMs / 1000)} s`);
  const first = setTimeout(tick, firstRunMs);
  const timer = setInterval(tick, intervalMs);
  first.unref();
  timer.unref();

  return {
    runNow,
    stop() {
      clearTimeout(first);
      clearInterval(timer);
    },
  };
}
