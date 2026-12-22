/**
 * The plan catalogue (lib/billing/plans.ts): the Owner's prices of 12 Dec 2026,
 * the GST arithmetic, and which market a payment belongs to.
 *
 * The expected numbers are written out by hand from the decision, not
 * computed with the code under test.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { gatewayPlanId, listPlans, marketFor, priceFor } from "@/lib/billing/plans";

describe("plan prices (minor units)", () => {
  test("India: Rs 20 / 220 / 2,500, plus 18% GST", () => {
    assert.deepEqual(priceFor("india", "monthly"), { currency: "INR", net: 2000, gst: 360, total: 2360, gstPercent: 18 });
    assert.deepEqual(priceFor("india", "yearly"), { currency: "INR", net: 22000, gst: 3960, total: 25960, gstPercent: 18 });
    assert.deepEqual(priceFor("india", "lifetime"), { currency: "INR", net: 250000, gst: 45000, total: 295000, gstPercent: 18 });
  });

  test("outside India: $3 / 30 / 300, no GST", () => {
    assert.deepEqual(priceFor("international", "monthly"), { currency: "USD", net: 300, gst: 0, total: 300, gstPercent: 0 });
    assert.deepEqual(priceFor("international", "yearly"), { currency: "USD", net: 3000, gst: 0, total: 3000, gstPercent: 0 });
    assert.deepEqual(priceFor("international", "lifetime"), { currency: "USD", net: 30000, gst: 0, total: 30000, gstPercent: 0 });
  });

  test("every amount is a whole number of minor units, and total is net plus gst", () => {
    for (const market of ["india", "international"] as const) {
      for (const plan of ["monthly", "yearly", "lifetime"] as const) {
        const p = priceFor(market, plan);
        for (const n of [p.net, p.gst, p.total]) assert.ok(Number.isInteger(n) && n >= 0, `${market} ${plan}`);
        assert.equal(p.total, p.net + p.gst);
      }
    }
  });
});

describe("the listing the app shows", () => {
  test("three plans in order, with the right interval", () => {
    const list = listPlans("india");
    assert.deepEqual(list.map((l) => [l.plan, l.interval]), [
      ["monthly", "month"],
      ["yearly", "year"],
      ["lifetime", "once"],
    ]);
  });

  test("the yearly plan says what it saves against twelve months, tax included", () => {
    // India: 12 x 23.60 = 283.20, against 259.60 -> 23.60 saved. Abroad: 12 x 3 = 36 against 30 -> 6.
    assert.equal(listPlans("india").find((l) => l.plan === "yearly")?.savesVsMonthly, 2360);
    assert.equal(listPlans("international").find((l) => l.plan === "yearly")?.savesVsMonthly, 600);
    assert.equal(listPlans("india").find((l) => l.plan === "monthly")?.savesVsMonthly, undefined);
  });

  test("yearly is cheaper than twelve months, and lifetime costs more than a year, in both markets", () => {
    for (const market of ["india", "international"] as const) {
      assert.ok(priceFor(market, "yearly").total < priceFor(market, "monthly").total * 12);
      assert.ok(priceFor(market, "lifetime").total > priceFor(market, "yearly").total);
    }
  });
});

describe("which market applies", () => {
  test("the payment instrument wins over the country picked in Settings", () => {
    // Picked India, paid with a foreign card: the international price.
    assert.deepEqual(marketFor({ declaredCountry: "IN", instrumentIsInternational: true }), {
      market: "international",
      basis: "instrument",
    });
    // Picked Germany, paid with an Indian card or UPI: the Indian price.
    assert.deepEqual(marketFor({ declaredCountry: "DE", instrumentIsInternational: false }), {
      market: "india",
      basis: "instrument",
    });
  });

  test("before payment the declared country gives the price shown", () => {
    assert.deepEqual(marketFor({ declaredCountry: "IN" }), { market: "india", basis: "declared" });
    assert.deepEqual(marketFor({ declaredCountry: "in " }), { market: "india", basis: "declared" });
    assert.deepEqual(marketFor({ declaredCountry: "DE" }), { market: "international", basis: "declared" });
  });

  test("with nothing known, or nonsense, the international price", () => {
    for (const declaredCountry of [undefined, null, "", "India", "I", "12"]) {
      assert.deepEqual(marketFor({ declaredCountry }), { market: "international", basis: "default" });
    }
  });
});

describe("gateway plan ids come from configuration", () => {
  const env = {
    RAZORPAY_PLAN_INDIA_MONTHLY: "plan_in_m",
    RAZORPAY_PLAN_INDIA_YEARLY: " plan_in_y ",
    RAZORPAY_PLAN_INTL_MONTHLY: "",
  };

  test("returns the configured id, trimmed", () => {
    assert.equal(gatewayPlanId("india", "monthly", env), "plan_in_m");
    assert.equal(gatewayPlanId("india", "yearly", env), "plan_in_y");
  });

  test("an unset or blank id is undefined, never a guess", () => {
    assert.equal(gatewayPlanId("international", "monthly", env), undefined);
    assert.equal(gatewayPlanId("international", "yearly", env), undefined);
  });

  test("a lifetime purchase has no plan: it is a one-time order", () => {
    assert.equal(gatewayPlanId("india", "lifetime", { RAZORPAY_PLAN_INDIA_LIFETIME: "plan_x" }), undefined);
  });
});
