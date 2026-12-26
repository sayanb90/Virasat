import { NextResponse } from "next/server";
import { billingIsOn } from "@/lib/billing";
import { listPlans, marketFor } from "@/lib/billing/plans";
import { subscriptionOf } from "@/lib/billing/purchase";
import { requireVisit } from "@/lib/billing/visit";
import { languageFor } from "@/lib/i18n/languages";

/** GET /api/billing/web/account — the Owner's plan and what is for sale, for the plans page. */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = requireVisit(req);
  if (user instanceof NextResponse) return user;
  const { market } = marketFor({ declaredCountry: user.country });
  return NextResponse.json({
    success: true,
    email: user.email,
    language: languageFor(user),
    subscription: subscriptionOf(user.id),
    market,
    plans: listPlans(market),
    purchasable: billingIsOn(),
  });
}
