/**
 * legaCrypt - The plan catalogue: what is for sale and at what price.
 *
 * The only place a price is written. The app reads it from the server
 * (GET /api/billing/plans); nothing is hard-coded on the device.
 *
 * Decided by the Owner on 12 Dec 2026 (SCRUM-85):
 *
 *              monthly   yearly   lifetime
 *   India       Rs 20    Rs 220    Rs 2,500    plus 18% GST on top
 *   Elsewhere    $3       $30       $300       no GST (export of services)
 *
 * A lifetime purchase is one payment and never renews, so it is a one-time
 * order at the gateway, not a subscription mandate.
 *
 * All amounts are minor units (paise, cents): money is never a float.
 *
 * WHICH MARKET APPLIES is decided by the payment instrument, not by the
 * country someone picks in Settings. Otherwise anyone could pick India for
 * the lower price. Before payment the instrument is not known, so the
 * declared country gives the price shown; the gateway reports whether the
 * card was international when the payment arrives (SCRUM-84), and that
 * answer wins.
 */

export type PlanKey = "monthly" | "yearly" | "lifetime";
export type Market = "india" | "international";
export type Currency = "INR" | "USD";

export const PLAN_KEYS: readonly PlanKey[] = ["monthly", "yearly", "lifetime"];

interface MarketDef {
  currency: Currency;
  /** Percent added on top of the price. */
  gstPercent: number;
  /** Price before tax, minor units. */
  net: Record<PlanKey, number>;
}

const CATALOGUE: Record<Market, MarketDef> = {
  india: {
    currency: "INR",
    gstPercent: 18,
    net: { monthly: 20_00, yearly: 220_00, lifetime: 2_500_00 },
  },
  international: {
    currency: "USD",
    gstPercent: 0,
    net: { monthly: 3_00, yearly: 30_00, lifetime: 300_00 },
  },
};

export interface Price {
  currency: Currency;
  /** Before tax. */
  net: number;
  gst: number;
  /** What the customer pays: net + gst. */
  total: number;
  gstPercent: number;
}

export function priceFor(market: Market, plan: PlanKey): Price {
  const def = CATALOGUE[market];
  const net = def.net[plan];
  // Every catalogue price times the rate is a whole number of minor units;
  // the rounding is for a future price that is not.
  const gst = Math.round((net * def.gstPercent) / 100);
  return { currency: def.currency, net, gst, total: net + gst, gstPercent: def.gstPercent };
}

export interface PlanListing {
  plan: PlanKey;
  /** How often it is charged: "once" is a lifetime purchase. */
  interval: "month" | "year" | "once";
  price: Price;
  /** Yearly only: what paying for a year in one go saves against twelve months, in the same currency, tax included. */
  savesVsMonthly?: number;
}

const INTERVAL: Record<PlanKey, PlanListing["interval"]> = {
  monthly: "month",
  yearly: "year",
  lifetime: "once",
};

export function listPlans(market: Market): PlanListing[] {
  return PLAN_KEYS.map((plan) => {
    const price = priceFor(market, plan);
    const listing: PlanListing = { plan, interval: INTERVAL[plan], price };
    if (plan === "yearly") {
      listing.savesVsMonthly = priceFor(market, "monthly").total * 12 - price.total;
    }
    return listing;
  });
}

/**
 * How many payments a mandate covers; the gateway requires a number. Thirty
 * years: long enough that nobody's plan ends because the count ran out.
 */
export const CYCLES: Record<Exclude<PlanKey, "lifetime">, number> = { monthly: 360, yearly: 30 };

export interface MarketDecision {
  market: Market;
  /** What the decision rests on: the card or UPI, the country picked in Settings, or neither. */
  basis: "instrument" | "declared" | "default";
}

/**
 * The market a payment belongs to.
 *
 * - The instrument wins when it is known: an international card pays the
 *   international price, an Indian card or UPI pays the Indian price (an
 *   Indian living abroad with an Indian card pays in rupees).
 * - Before payment, the declared country gives the price to show.
 * - With neither, the international price: someone we know nothing about is
 *   not shown a price that would be wrong to charge them.
 */
export function marketFor(evidence: {
  declaredCountry?: string | null;
  instrumentIsInternational?: boolean | null;
}): MarketDecision {
  if (evidence.instrumentIsInternational === true) return { market: "international", basis: "instrument" };
  if (evidence.instrumentIsInternational === false) return { market: "india", basis: "instrument" };
  const country = evidence.declaredCountry?.trim().toUpperCase();
  if (country && /^[A-Z]{2}$/.test(country)) {
    return { market: country === "IN" ? "india" : "international", basis: "declared" };
  }
  return { market: "international", basis: "default" };
}

/**
 * The gateway's id for a recurring plan, from configuration, or undefined
 * when it has not been created and configured yet. A lifetime purchase has
 * none: it is a one-time order.
 *
 *   RAZORPAY_PLAN_INDIA_MONTHLY   RAZORPAY_PLAN_INDIA_YEARLY
 *   RAZORPAY_PLAN_INTL_MONTHLY    RAZORPAY_PLAN_INTL_YEARLY
 *
 * The plan on the gateway must carry the amount below (tax included for
 * India): the id decides what is charged.
 */
export function gatewayPlanId(
  market: Market,
  plan: PlanKey,
  env: Record<string, string | undefined> = process.env
): string | undefined {
  if (plan === "lifetime") return undefined;
  const key = `RAZORPAY_PLAN_${market === "india" ? "INDIA" : "INTL"}_${plan.toUpperCase()}`;
  const value = env[key]?.trim();
  return value ? value : undefined;
}
