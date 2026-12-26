/**
 * legaCrypt - Buying, seeing and stopping a plan.
 *
 * Buying only ever makes a page at the provider and remembers which one
 * (`checkout`). Nothing here gives anyone a plan: that happens when the
 * provider's signed webhook says it was paid (./apply.ts).
 */

import type { Outcome } from "../auth/flows";
import { now } from "../auth/clock";
import type { UserRecord } from "../auth/types";
import { requestPersist } from "../persistence/signal";
import { accessFor } from "./access";
import { addHistory, ensureBillingAccount, getBillingAccount, type BillingAccount } from "./accounts";
import { effects, type Effects, type EntitlementState } from "./entitlement";
import { stopAtProvider } from "./followups";
import { CYCLES, gatewayPlanId, marketFor, PLAN_KEYS, priceFor, type Market, type PlanKey } from "./plans";
import type { BillingDriver } from "./types";

const fail = (status: number, error: string) => ({ ok: false as const, status, error });

/** A page made at the provider is offered again for this long, rather than making another. */
const CHECKOUT_REUSE_MS = 60 * 60_000;

export interface Subscription {
  state: EntitlementState;
  lifetime: boolean;
  plan: PlanKey | null;
  /** Where it was bought: only Indian mandates are announced before each payment. */
  market: Market | null;
  /** The end of the time paid for, ISO. null for a lifetime purchase, or nothing bought. */
  paidUntil: string | null;
  /** It will be charged again. False once stopped, for a lifetime purchase, or with nothing bought. */
  renews: boolean;
  effects: Effects;
}

const running = (a: BillingAccount | undefined) => Boolean(a?.providerSubscriptionId && !a.subscriptionEndedAt && !a.cancelPending);

/** What the Owner has, in the words both the app and the website need. Never why a payment failed. */
export function subscriptionOf(userId: string): Subscription {
  const account = getBillingAccount(userId);
  const state = account?.state ?? "active";
  return {
    state,
    lifetime: account?.lifetime ?? false,
    plan: account?.plan ?? null,
    market: account?.market ?? null,
    paidUntil: account?.paidUntil ? new Date(account.paidUntil * 1000).toISOString() : null,
    renews: running(account) && !account?.lifetime,
    // With billing off nobody is restricted, whatever the state says.
    effects: { ...effects(state), access: accessFor(userId) },
  };
}

/** Makes the provider's payment page for a plan. The person goes there next. */
export async function startPurchase(
  user: UserRecord,
  plan: unknown,
  driver: BillingDriver,
  at: Date = now()
): Promise<Outcome<{ url: string }>> {
  if (!PLAN_KEYS.includes(plan as PlanKey)) return fail(400, "Please choose one of the plans.");
  if (!driver.ready || driver.name === "stub") return fail(409, "legaCrypt is free at the moment, so there is nothing to pay.");
  const chosen = plan as PlanKey;
  const account = ensureBillingAccount(user.id, at);

  if (account.state === "archived" || account.state === "released") {
    return fail(409, "This account is closed, so a plan cannot be bought for it.");
  }
  if (account.lifetime) return fail(409, "You already have legaCrypt for life. There is nothing more to pay.");
  // One plan at a time. A lifetime purchase stops the one before it by itself.
  if (chosen !== "lifetime" && account.state === "active" && running(account)) {
    return fail(409, "You already have a plan. Stop it first, and then choose another one.");
  }

  // The country the Owner told us gives the price; see marketFor.
  const { market } = marketFor({ declaredCountry: user.country });
  const open = account.checkout;
  if (open && open.plan === chosen && open.market === market && at.getTime() - new Date(open.at).getTime() < CHECKOUT_REUSE_MS) {
    return { ok: true, data: { url: open.url } };
  }

  const failed = (error?: string) => {
    console.warn(`[billing] could not make a payment page: ${error ?? "no reason given"}`);
    return fail(502, "We could not open the payment page. Nothing was charged. Please try again in a few minutes.");
  };
  let made: { providerId: string; url: string };
  if (chosen === "lifetime") {
    const price = priceFor(market, "lifetime");
    const r = await driver.createPaymentLink({
      money: { amount: price.total, currency: price.currency },
      reference: account.reference,
      description: "legaCrypt for life",
      returnUrl: `${process.env.APP_URL ?? ""}/plans`,
    });
    if (!r.ok || !r.data) return failed(r.error);
    made = { providerId: r.data.providerLinkId, url: r.data.url };
  } else {
    const providerPlanId = gatewayPlanId(market, chosen);
    if (!providerPlanId) return failed(`no gateway plan id for ${market} ${chosen}`);
    const r = await driver.createSubscription({
      plan: { providerPlanId },
      reference: account.reference,
      totalCycles: CYCLES[chosen],
      // Bought while an earlier plan still has paid time left: start after it.
      ...(account.paidUntil && account.paidUntil * 1000 > at.getTime() ? { startAt: account.paidUntil } : {}),
    });
    if (!r.ok || !r.data?.authorisationUrl) return failed(r.error ?? "the subscription has no payment page");
    made = { providerId: r.data.providerSubscriptionId, url: r.data.authorisationUrl };
  }
  account.checkout = { plan: chosen, market, ...made, at: at.toISOString() };
  account.updatedAt = at.toISOString();
  requestPersist();
  return { ok: true, data: { url: made.url } };
}

/**
 * Stops everything the provider could still charge, because the account is
 * about to be deleted and nothing here would remember it. False if it could
 * not be made certain: then the account must stay.
 */
export async function stopAllBilling(userId: string, driver: BillingDriver): Promise<boolean> {
  const account = getBillingAccount(userId);
  if (!account) return true;
  const live = [...(account.replaced ?? [])];
  if (account.providerSubscriptionId && !account.subscriptionEndedAt) live.push(account.providerSubscriptionId);
  if (live.length && !driver.ready) return false;
  for (const id of live) {
    const r = await stopAtProvider(driver, id);
    if (!r.ok) {
      console.warn(`[billing] ${userId}: could not stop a subscription before deleting the account: ${r.error}`);
      return false;
    }
  }
  // A payment page opened and never paid. The provider refuses to cancel one
  // nobody approved, so this is only tried.
  if (account.checkout && account.checkout.plan !== "lifetime" && driver.ready) {
    await driver.cancelSubscription(account.checkout.providerId, false).catch(() => undefined);
  }
  return true;
}

/**
 * Stops the plan at once, so nothing more can be charged. What is already
 * paid for stays: access lasts until `paidUntil` (./apply.ts, endPaidTime).
 */
export async function stopPlan(userId: string, driver: BillingDriver, at: Date = now()): Promise<Outcome<Subscription>> {
  const account = getBillingAccount(userId);
  if (!account || !running(account) || !account.providerSubscriptionId) return fail(409, "There is no running plan to stop.");
  if (!driver.ready) return fail(503, "We could not stop your plan. Please try again in a few minutes.");
  const r = await stopAtProvider(driver, account.providerSubscriptionId);
  if (!r.ok) {
    console.warn(`[billing] ${userId}: could not stop the plan: ${r.error}`);
    return fail(502, "We could not stop your plan. Please try again in a few minutes.");
  }
  account.subscriptionEndedAt = at.toISOString();
  addHistory(account, { at: at.toISOString(), cause: "owner stopped", from: account.state, to: account.state, note: "The Owner stopped the plan." });
  requestPersist();
  return { ok: true, data: subscriptionOf(userId) };
}
