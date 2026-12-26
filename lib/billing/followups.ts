/**
 * legaCrypt - The work an applied billing event leaves for afterwards.
 *
 * Applying an event (./apply.ts) is quick and in memory. Two things it can
 * leave behind need the network, so they run after the webhook has been
 * answered, and again from the check-in job until they are done:
 *
 *   - stop the provider billing an account that no longer allows it
 *     (preserved, archived, released): charging a deceased person's account
 *     is indecent and invites chargebacks;
 *   - ask the Owner, once, whether they are well, when a payment failure
 *     read as a strong sign that something happened to them.
 *
 * Both are safe to repeat: the cancel is idempotent at the provider, and the
 * email is keyed so the outbox sends it once.
 */

import { authStore } from "../auth/store";
import { sendEmail, templateContext } from "../email";
import { billingConcern } from "../email/templates";
import { requestPersist } from "../persistence/signal";
import { addHistory, allBillingAccounts, getBillingAccount } from "./accounts";
import type { BillingDriver } from "./types";

/** What the provider calls a subscription that will never charge again. */
const OVER = new Set(["cancelled", "completed", "expired"]);

/**
 * Stops a subscription at once. The provider refuses to cancel one that is
 * already over, so a refusal is checked before it counts as a failure.
 */
export async function stopAtProvider(driver: BillingDriver, id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await driver.cancelSubscription(id, false);
  if (r.ok) return { ok: true };
  const now = await driver.fetchSubscription(id);
  if (now.ok && now.data && OVER.has(now.data.status)) return { ok: true };
  return { ok: false, error: r.error ?? "the provider refused" };
}

export interface FollowUpSummary {
  cancelled: number;
  asked: number;
  failed: number;
  errors: string[];
}

export async function runBillingFollowUps(
  userId: string,
  driver: BillingDriver,
  at: Date = new Date()
): Promise<FollowUpSummary> {
  const out: FollowUpSummary = { cancelled: 0, asked: 0, failed: 0, errors: [] };
  const account = getBillingAccount(userId);
  if (!account) return out;

  if (account.cancelPending && account.providerSubscriptionId) {
    if (!driver.ready) {
      out.failed += 1;
      out.errors.push(`${userId}: cannot stop billing, ${driver.notReadyReason ?? "billing is not configured"}.`);
    } else {
      // Immediately, not at the end of the cycle: nothing more is owed.
      const r = await stopAtProvider(driver, account.providerSubscriptionId);
      if (r.ok) {
        account.cancelPending = false;
        account.subscriptionEndedAt = at.toISOString();
        addHistory(account, { at: at.toISOString(), cause: "followup", from: account.state, to: account.state, note: "Billing stopped at the provider." });
        out.cancelled += 1;
      } else {
        out.failed += 1;
        out.errors.push(`${userId}: could not stop billing: ${r.error}.`);
      }
    }
  }

  for (const id of account.replaced ?? []) {
    if (!driver.ready) {
      out.failed += 1;
      out.errors.push(`${userId}: cannot stop a replaced subscription, ${driver.notReadyReason ?? "billing is not configured"}.`);
      break;
    }
    const r = await stopAtProvider(driver, id);
    if (r.ok) {
      account.replaced = account.replaced?.filter((other) => other !== id);
      out.cancelled += 1;
    } else {
      out.failed += 1;
      out.errors.push(`${userId}: could not stop a replaced subscription: ${r.error}.`);
    }
  }

  if (account.concernPending) {
    const user = authStore.users.get(userId);
    if (user?.email && account.state !== "released" && account.state !== "archived") {
      const r = await sendEmail(
        billingConcern(templateContext(user), {
          ownerName: user.name,
          ownerEmail: user.email,
          key: `${userId}:${at.toISOString().slice(0, 10)}`,
        })
      );
      if (r.ok || r.skipped) {
        account.concernPending = false;
        account.concernRaisedAt = at.toISOString();
        if (r.ok && !r.skipped) out.asked += 1;
      } else {
        out.failed += 1;
        out.errors.push(`${userId}: ${r.error ?? "the email was not sent"}`);
      }
    } else {
      // Nobody to ask, or no longer anything to ask. Pending would retry for ever.
      account.concernPending = false;
    }
  }

  if (out.cancelled || out.asked) requestPersist();
  return out;
}

/** Every account with work left, for the check-in job. */
export async function runAllBillingFollowUps(driver: BillingDriver, at: Date = new Date()): Promise<FollowUpSummary> {
  const total: FollowUpSummary = { cancelled: 0, asked: 0, failed: 0, errors: [] };
  for (const a of allBillingAccounts()) {
    if (!a.cancelPending && !a.concernPending && !a.replaced?.length) continue;
    const r = await runBillingFollowUps(a.userId, driver, at);
    total.cancelled += r.cancelled;
    total.asked += r.asked;
    total.failed += r.failed;
    total.errors.push(...r.errors);
  }
  return total;
}
