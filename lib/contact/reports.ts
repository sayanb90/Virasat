/**
 * legaCrypt - Acting on what the email provider reports.
 *
 * A bounced email to the Owner is not a delivery statistic: it means the
 * ladder is broken, and that their silence says nothing. What follows from
 * that is decided where it matters, by asking the vault:
 *
 *   - the release (lib/handover/release.ts) holds, and starts the Owner's 21
 *     days again once a warning gets through;
 *   - the ladder (lib/email/dispatch.ts) alerts the Owner's phones too, and
 *     tells the people named that we cannot reach the Owner, not that the
 *     Owner has not answered;
 *   - the app tells the Owner, about their own address and everyone else's.
 */

import { authStore } from "../auth/store";
import { now } from "../auth/clock";
import { addressSentTo } from "../email/outbox";
import type { DeliveryReport } from "../email/types";
import { holdRelease, startedTheWait } from "../handover/release";
import { allVaults } from "../state/mockDatabase";
import { alreadyReported, attemptFor, recordReport } from "./log";
import { NEVER_ARRIVED } from "./reach";

export interface ReportSummary {
  /** Reports recorded for the first time. */
  recorded: number;
  /** Reports we already had. */
  repeated: number;
}

export function applyDeliveryReports(reports: DeliveryReport[], received: Date = now()): ReportSummary {
  const out: ReportSummary = { recorded: 0, repeated: 0 };
  for (const given of reports) {
    if (alreadyReported(given.id)) {
      out.repeated += 1;
      continue;
    }
    // A time still to come would outrank everything that really follows it.
    const report = given.at > received ? { ...given, at: received } : given;
    const attempt = attemptFor(report.messageId);
    // Our own record of where it went, if we have one: under
    // EMAIL_REDIRECT_TO the provider only knows the inbox it was redirected
    // to. If the message is unknown to us (its id was lost to a retry, or it
    // was sent before this log existed), the address still tells whose it is.
    const address = (attempt && addressSentTo(attempt.key)) ?? report.email;

    for (const { userId, vault } of allVaults()) {
      const user = authStore.users.get(userId);
      if (user && vault.noteDelivery(user.email, address, report)) {
        const warningLost = NEVER_ARRIVED.has(report.result) && attempt !== undefined && startedTheWait(vault, attempt.key);
        if (vault.ownerNotReached(user.email) || warningLost) holdRelease(vault, received);
      }
    }
    // Last, so that a report whose handling failed is not taken for done
    // when the provider sends it again. Everything above can be repeated.
    recordReport(report, received);
    out.recorded += 1;
  }
  return out;
}
