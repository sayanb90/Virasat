/**
 * legaCrypt - Is the Owner in escalation?
 *
 * The one question billing asks the heartbeat. Entitlement is billing times
 * liveness (lib/billing/entitlement.ts), and this is the liveness half,
 * read from the same state the check-in ladder runs on rather than kept as
 * a second opinion.
 *
 * Every doubt answers the cautious way. A release in progress counts as
 * escalation: someone has said the Owner has died, so an unpaid account must
 * not be treated as one whose Owner is simply carrying on.
 */

import { existingVault } from "../state/mockDatabase";
import { getPhaseFromElapsedDays } from "../state/heartbeatMachine";
import { now } from "../auth/clock";

/** true: the ladder has started, or a release is under way. false: the Owner is checking in. "unknown": could not be read. */
export function livenessOf(userId: string, at: Date = now()): boolean | "unknown" {
  try {
    const vault = existingVault(userId);
    if (!vault) return "unknown";
    const release = vault.getRelease();
    if (release && !release.deliveredAt) return true;
    // A paused account is not silent: the ladder is off by the Owner's choice.
    if (vault.isOnVacation(at)) return false;
    const { checkInCycleDays } = vault.getSettings();
    return getPhaseFromElapsedDays(vault.elapsedDays(at), checkInCycleDays).phase >= 1;
  } catch {
    return "unknown";
  }
}
