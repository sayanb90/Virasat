/**
 * legaCrypt - Turning escalation state into actual email.
 *
 * The ladder is a pure function of elapsed days, recomputed on every read.
 * This module is the only place that decides a computed notification should
 * become a real message, and it leans entirely on the outbox ledger for
 * "have we already done this" — so calling it repeatedly is safe and is in
 * fact the expected pattern.
 */

import { now } from "../auth/clock";
import type { MockZeroKnowledgeDatabase } from "@/lib/state/mockDatabase";
import {
  getPhaseFromElapsedDays,
  generateNotificationsForElapsedDays,
} from "@/lib/state/heartbeatMachine";
import { notifyOwnerPhones } from "../auth/flows";
import { reachedPhone } from "../contact/log";
import { languageFor } from "../i18n/languages";
import { text } from "../i18n/translate";
import { sendEmail, templateContext } from "./index";
import { alreadySent, record } from "./outbox";
import { safetyCheckIn, checkOnOwner, invitationSubject, type LadderTone } from "./templates";

/** Who the ladder is addressed to: the signed-in account's own details. */
export interface Owner {
  /** Their account, for alerts on their phones and for the contact log. */
  id?: string;
  name: string;
  email: string;
  language?: string;
}

function toneFor(phase: number): LadderTone | null {
  if (phase === 1) return "gentle";
  if (phase === 2) return "urgent";
  if (phase === 3) return "critical";
  return null;
}

export interface DispatchSummary {
  attempted: number;
  sent: number;
  skipped: number;
  failed: number;
  errors: string[];
}

const EMPTY: DispatchSummary = { attempted: 0, sent: 0, skipped: 0, failed: 0, errors: [] };

/**
 * Sends anything the current escalation state says is due and has not already
 * gone out. Safe to call on every heartbeat read.
 *
 * Returns a summary rather than throwing: `/api/heartbeat` is how a user says
 * "I am alive", and an email provider being down must never stop that.
 */
export async function dispatchDueEmails(
  db: MockZeroKnowledgeDatabase,
  OWNER: Owner
): Promise<DispatchSummary> {
  // A paused account is paused: no ladder, no release, nothing sent.
  if (db.isOnVacation()) return { ...EMPTY };

  const { checkInCycleDays } = db.getSettings();
  const elapsed = db.elapsedDays();
  const ctx = templateContext(OWNER);
  const summary: DispatchSummary = { attempted: 0, sent: 0, skipped: 0, failed: 0, errors: [] };

  const tally = (r: { ok: boolean; skipped?: boolean; error?: string }) => {
    summary.attempted += 1;
    if (r.skipped) summary.skipped += 1;
    else if (r.ok) summary.sent += 1;
    else {
      summary.failed += 1;
      if (r.error) summary.errors.push(r.error);
    }
  };

  // Our emails to the Owner bounce: the ladder is broken, and hearing nothing
  // means nothing. It still runs, because an email that arrives is how we
  // learn that the address works again.
  const lost = db.ownerNotReached(OWNER.email);

  const phaseInfo = getPhaseFromElapsedDays(elapsed, checkInCycleDays);
  const due = generateNotificationsForElapsedDays(elapsed, checkInCycleDays);

  /* --- The ladder, to the owner ------------------------------------- */
  if (OWNER.email) {
    // SMS and WhatsApp rows are left out: this module only does email, and
    // a channel we cannot send is not an error.
    const ladder = due
      .filter((n) => n.channel === "Email" && n.phase >= 1 && n.phase <= 3)
      .sort((a, b) => a.sentAtSimulatedDay - b.sentAtSimulatedDay)
      .flatMap((n) => {
        const tone = toneFor(n.phase);
        if (!tone) return [];
        return [
          safetyCheckIn(ctx, {
            ownerName: OWNER.name,
            ownerEmail: OWNER.email,
            tone,
            daysUntilRelease: Math.max(0, checkInCycleDays - n.sentAtSimulatedDay),
            notificationId: n.id,
            cycleKey: db.cycleId,
          }),
        ];
      });

    // Only the latest step due is sent. Steps it supersedes that never went
    // out (the daily job was down, or the Owner is first seen late) are
    // recorded as skipped: an Owner gets one reminder, not a burst of them.
    const latest = ladder.at(-1);
    for (const message of ladder.slice(0, -1)) {
      if (alreadySent(message.idempotencyKey)) continue;
      record({
        idempotencyKey: message.idempotencyKey,
        to: message.to.email,
        subject: message.subject,
        driver: "none",
        status: "skipped",
        error: "Superseded by a later step that was due at the same time.",
        at: new Date().toISOString(),
      });
      summary.skipped += 1;
    }
    if (latest) tally(await sendEmail(latest));
    if (latest && lost && OWNER.id) {
      const key = `push-${latest.idempotencyKey}`;
      const lang = languageFor(OWNER);
      if (!reachedPhone(key)) {
        await notifyOwnerPhones(OWNER.id, {
          title: text(lang, "push.release.title"),
          body: text(lang, "push.ladder.body"),
          data: { route: "/heartbeat" },
          key,
        });
      }
    }
  }

  /* --- The ladder ended unanswered: ask the people named to check --- */
  // The ladder never releases anything by itself. It asks the Witnesses
  // and Beneficiaries to check on the Owner; a release needs one of each to
  // confirm, and then the Owner's 21 days (lib/handover/release.ts).
  if (phaseInfo.isTriggered) {
    for (const role of ["witness", "beneficiary"] as const) {
      for (const person of db.holdersOf(role)) {
        if (!person.email) continue;
        tally(
          await sendEmail(
            checkOnOwner(ctx, {
              to: person.email,
              name: person.name,
              ownerName: OWNER.name,
              role,
              cycleKey: db.cycleId,
              holderId: person.id,
              invitation: invitationSubject(OWNER, person),
              unreachable: lost,
            })
          )
        );
      }
    }
  }

  // What was sent is in the contact log, and the Owner sees it from there
  // (lib/contact/activity.ts).
  if (summary.failed > 0) {
    // Tried again each day and each time the app opens: one line a day will do.
    const today = now().toISOString().slice(0, 10);
    const told = db.getAuditLogs().some((e) => "event" in e && e.event === "remindersFailed" && e.at.startsWith(today));
    if (!told) db.log("remindersFailed", { count: summary.failed });
  }

  return summary;
}
