/**
 * legaCrypt - Applying a verified billing event to an account.
 *
 * The step ./index.ts left out on purpose until the entitlement rules were
 * settled (lib/billing/entitlement.ts). A provider event goes in, is matched
 * to an Owner, and moves that Owner's state through `transition()`. This
 * file contains no rule of its own about what a state allows: it maps names
 * to events and writes down what the rules said.
 *
 * What it keeps to:
 *
 *   - Webhooks decide, never the browser. Nothing here is reachable except
 *     from a signature-verified event (./index.ts) or from the server's own
 *     liveness and release code.
 *   - A retry or a replay changes nothing: the ledger refuses a repeat
 *     before this runs, and applying the same event twice lands in the same
 *     state anyway.
 *   - Providers deliver out of order. An event older than one already seen
 *     that says the opposite is ignored, and so is anything about a
 *     subscription the Owner has since replaced.
 *   - A failed one-time order is not a failed subscription. Only an event
 *     that names the subscription can make an account past due.
 *   - Lifetime is granted only for the lifetime price, never because the
 *     Owner once chose it and some smaller payment arrived.
 *   - A failure reason can ask the Owner whether they are well (./triage.ts).
 *     It can never move the ladder, a state or a release. That is the whole
 *     of "accelerating" the escalation: one early, plain question.
 */

import { addHistory, ensureBillingAccount, findBillingAccount, getBillingAccount, type BillingAccount } from "./accounts";
import {
  effects,
  transition,
  type EntitlementEvent,
  type EntitlementState,
  type TransitionResult,
} from "./entitlement";
import { livenessOf } from "./liveness";
import { priceFor } from "./plans";
import { readFailure } from "./triage";
import type { BillingEvent } from "./types";

/** A strong reading asks the Owner again no sooner than this. */
export const CONCERN_COOLDOWN_DAYS = 30;
const DAY = 86_400_000;

/** Provider events that mean money arrived. */
const PAID = new Set(["subscription.charged", "payment.captured", "order.paid", "payment_link.paid"]);
/** The mandate was approved. The first payment may be later: a plan bought before the last one ran out. */
const APPROVED = new Set(["subscription.authenticated"]);
/** A charge failed; the provider may still retry. */
const FAILED = new Set(["payment.failed", "subscription.pending"]);
/** The provider gave up retrying. */
const HALTED = new Set(["subscription.halted"]);
/** The subscription ended at the provider, by the Owner or by us. */
const ENDED = new Set(["subscription.cancelled", "subscription.completed"]);

export type ApplyResult =
  | { outcome: "applied"; userId: string; from: EntitlementState; to: EntitlementState; detail?: string }
  | { outcome: "ignored"; userId?: string; detail: string }
  | { outcome: "unmatched"; detail: string };

/** Marks the subscription for cancelling, unless the provider has already ended it. */
function stopBilling(account: BillingAccount): void {
  if (account.providerSubscriptionId && !account.subscriptionEndedAt) account.cancelPending = true;
}

/** From now on this is the Owner's subscription. The one it replaces must stop, or they would pay for both. */
function adopt(account: BillingAccount, subscriptionId: string): void {
  if (account.providerSubscriptionId && !account.subscriptionEndedAt) {
    account.replaced = [...(account.replaced ?? []), account.providerSubscriptionId];
  }
  account.replaced = account.replaced?.filter((id) => id !== subscriptionId);
  account.providerSubscriptionId = subscriptionId;
  account.subscriptionEndedAt = undefined;
  account.cancelPending = false;
  if (account.checkout?.providerId === subscriptionId) {
    account.plan = account.checkout.plan;
    account.market = account.checkout.market;
    account.checkout = undefined;
  }
}

/** True only for a one-time payment of the full lifetime price, in the right currency. */
function paysForLifetime(account: BillingAccount, event: BillingEvent): boolean {
  const chosen = account.checkout?.plan === "lifetime" ? account.checkout : account;
  if (chosen.plan !== "lifetime" || !chosen.market || !event.money || event.providerSubscriptionId) return false;
  const price = priceFor(chosen.market, "lifetime");
  return event.money.currency === price.currency && event.money.amount >= price.total;
}

/**
 * Runs one event through the rules and records what happened. The only
 * place an account's state is written.
 */
function step(
  account: BillingAccount,
  event: EntitlementEvent,
  cause: string,
  at: Date
): TransitionResult {
  const from = account.state;
  const result = transition(from, event, { lifetime: account.lifetime });
  account.state = result.state;

  // Billing attempts stop on reaching preserved, archived or released. The
  // provider keeps debiting until told not to, so say so; the check-in job
  // retries until the provider confirms. Only on a change: the job calls this
  // every hour, and must not cancel the same subscription every hour.
  if (result.changed) {
    if (effects(account.state).billingAttempts) account.cancelPending = false;
    else stopBilling(account);
  }

  if (result.changed || result.note) {
    addHistory(account, { at: at.toISOString(), cause, from, to: result.state, note: result.note });
  } else {
    account.updatedAt = at.toISOString();
  }
  return result;
}

/** What the server's own code can tell an account: a check-in, an escalation, a release. */
export function applyLiveEvent(
  userId: string,
  event: EntitlementEvent,
  cause: string,
  at: Date = new Date()
): TransitionResult | undefined {
  // A release is the one thing recorded for an Owner who never touched
  // billing; every other signal only matters to an account that exists.
  const account = event.type === "release_completed" ? ensureBillingAccount(userId, at) : getBillingAccount(userId);
  if (!account) return undefined;
  const result = step(account, event, cause, at);
  // The notes have gone out. Whatever the rules made of how, nobody is
  // charged after that.
  if (event.type === "release_completed") stopBilling(account);
  return result;
}

/**
 * Brings an account's state up to date with what the heartbeat says now.
 * Called by the check-in job, because a payment can lapse long before the
 * ladder starts and the ladder can start long after.
 */
export function syncLiveness(userId: string, at: Date = new Date()): TransitionResult | undefined {
  const inEscalation = livenessOf(userId, at);
  if (inEscalation === "unknown") return undefined;
  return applyLiveEvent(userId, inEscalation ? { type: "entered_escalation" } : { type: "owner_alive" }, "liveness", at);
}

/**
 * A plan that was stopped lasts until the time already paid for is over.
 * Then the account lapses like any other: read-only, nothing deleted, and a
 * silent Owner's account is held (preserved), not treated as abandoned.
 * Called by the check-in job; nothing at the provider marks that day.
 */
export function endPaidTime(userId: string, at: Date = new Date()): TransitionResult | undefined {
  const account = getBillingAccount(userId);
  if (!account?.subscriptionEndedAt || account.lifetime) return undefined;
  if (account.state !== "active" && account.state !== "past_due") return undefined;
  const until = account.paidUntil ? account.paidUntil * 1000 : new Date(account.subscriptionEndedAt).getTime();
  if (at.getTime() < until) return undefined;
  step(account, { type: "payment_failed" }, "plan ended", at);
  return step(account, { type: "dunning_exhausted", inEscalation: livenessOf(userId, at) }, "plan ended", at);
}

export function applyBillingEvent(event: BillingEvent, at: Date = new Date()): ApplyResult {
  const account = findBillingAccount({
    reference: event.reference,
    providerSubscriptionId: event.providerSubscriptionId,
  });
  const known =
    PAID.has(event.type) || FAILED.has(event.type) || HALTED.has(event.type) || ENDED.has(event.type) || APPROVED.has(event.type);

  if (!account) {
    // Verified, but nobody here: another product on the same gateway account,
    // or a link we never wrote. Acknowledged (see ./index.ts) and kept open
    // in the ledger, so it can be applied once the link exists.
    return known
      ? { outcome: "unmatched", detail: "No account is linked to this reference or subscription." }
      : { outcome: "ignored", detail: `Not an event legaCrypt acts on (${event.type}).` };
  }
  if (!known) {
    return { outcome: "ignored", userId: account.userId, detail: `Not an event legaCrypt acts on (${event.type}).` };
  }

  const ignored = (detail: string): ApplyResult => ({ outcome: "ignored", userId: account.userId, detail });
  const isPaid = PAID.has(event.type);

  // The first event that carries both our reference and the provider's id
  // is what links the subscription to the account from then on. A payment on
  // a different subscription means the Owner has started a new one.
  const sub = event.providerSubscriptionId;
  if (APPROVED.has(event.type)) {
    if (!sub || sub !== account.checkout?.providerId) return ignored("Not the plan the Owner is buying now.");
    adopt(account, sub);
    addHistory(account, { at: at.toISOString(), cause: event.type, from: account.state, to: account.state, note: "Plan approved at the provider." });
    if (account.lifetime) stopBilling(account);
    return { outcome: "applied", userId: account.userId, from: account.state, to: account.state, detail: "The mandate was approved." };
  }
  if (sub && sub !== account.providerSubscriptionId) {
    if (account.providerSubscriptionId && !isPaid) return ignored("About a subscription the Owner has since replaced.");
    if (isPaid && event.occurredAt && account.lastPaidAt && event.occurredAt < account.lastPaidAt) {
      return ignored("An old payment on a subscription the Owner has since replaced.");
    }
    adopt(account, sub);
  }
  const from = account.state;

  if (ENDED.has(event.type)) {
    // The provider is no longer billing. Nothing here changes what the
    // Owner may do: that is decided by what they paid for and by liveness.
    account.cancelPending = false;
    account.subscriptionEndedAt = at.toISOString();
    addHistory(account, { at: at.toISOString(), cause: event.type, from, to: from, note: "Subscription ended at the provider." });
    return { outcome: "applied", userId: account.userId, from, to: from, detail: "The subscription ended at the provider." };
  }

  if (isPaid) {
    if (event.occurredAt) account.lastPaidAt = Math.max(account.lastPaidAt ?? 0, event.occurredAt);
    if (sub && event.paidUntil) account.paidUntil = Math.max(account.paidUntil ?? 0, event.paidUntil);
    if (paysForLifetime(account, event)) {
      account.lifetime = true;
      account.plan = "lifetime";
      account.market = account.checkout?.market ?? account.market;
      account.checkout = undefined;
      account.paidUntil = undefined;
      // Nothing more is ever owed, so an earlier subscription must stop.
      const result = step(account, { type: "paid" }, event.type, at);
      stopBilling(account);
      return { outcome: "applied", userId: account.userId, from, to: result.state, detail: "Lifetime purchase." };
    }
    if (event.occurredAt && account.lastFailedAt && event.occurredAt < account.lastFailedAt) {
      return ignored("A later payment already failed; this payment is out of date.");
    }
    const result = step(account, { type: "paid" }, event.type, at);
    // Paid on a page that was still open after a lifetime purchase.
    if (account.lifetime) stopBilling(account);
    return { outcome: "applied", userId: account.userId, from, to: result.state, detail: result.note };
  }

  // From here the event is a failure.
  if (event.occurredAt && account.lastPaidAt && event.occurredAt <= account.lastPaidAt) {
    return ignored("A later payment already succeeded; this failure is out of date.");
  }
  if (!sub && !account.providerSubscriptionId) {
    return ignored("A one-time payment failed. Only a subscription's payment can make an account past due.");
  }

  const reading = readFailure(event.failureReason);
  account.lastFailure = { at: at.toISOString(), reason: event.failureReason, reading };
  account.updatedAt = at.toISOString();
  // Never written to an Owner whose notes have gone out, or who said they are done.
  if (reading.concern === "strong" && from !== "released" && from !== "archived") {
    const last = account.concernRaisedAt ? new Date(account.concernRaisedAt).getTime() : 0;
    if (at.getTime() - last >= CONCERN_COOLDOWN_DAYS * DAY) account.concernPending = true;
  }
  const detail = reading.kind === "unknown" ? undefined : `Failure read as: ${reading.kind}.`;

  if (!sub) {
    // It may be the subscription's payment or an unrelated one-time attempt:
    // the event does not say. Keep the reason, and leave the state to the
    // subscription events, which name what they are about.
    return { outcome: "applied", userId: account.userId, from, to: from, detail };
  }

  if (event.occurredAt) account.lastFailedAt = Math.max(account.lastFailedAt ?? 0, event.occurredAt);
  let result = step(account, { type: "payment_failed" }, event.type, at);
  if (HALTED.has(event.type)) {
    result = step(account, { type: "dunning_exhausted", inEscalation: livenessOf(account.userId, at) }, event.type, at);
  }
  return { outcome: "applied", userId: account.userId, from, to: result.state, detail };
}
