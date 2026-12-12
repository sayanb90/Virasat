import { NextResponse } from "next/server";
import { isResponse, requireSession } from "@/lib/auth/http";
import { billingStatus } from "@/lib/billing";
import { listPlans, marketFor } from "@/lib/billing/plans";

/**
 * GET /api/billing/plans[?country=IN] - what is for sale, and the price.
 *
 * `country` is the country the Owner picked; it only decides which price is
 * shown. The price actually charged follows the payment instrument
 * (lib/billing/plans.ts). The gateway's plan ids are not sent: the app never
 * needs them.
 *
 * `purchasable` says whether a real payment gateway is configured. With billing
 * off (the free launch, the stub driver), it is false and the app shows no
 * prices at all.
 */
export async function GET(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  const country = new URL(req.url).searchParams.get("country");
  const decision = marketFor({ declaredCountry: country });
  // The stub driver reports ready so tests can sign webhooks, but it moves no
  // money: only a real gateway makes anything purchasable.
  const status = billingStatus();
  return NextResponse.json({
    success: true,
    market: decision.market,
    basis: decision.basis,
    plans: listPlans(decision.market),
    purchasable: status.ready && status.driver !== "stub",
  });
}
