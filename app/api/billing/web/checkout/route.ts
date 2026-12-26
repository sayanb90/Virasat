import { NextResponse } from "next/server";
import { readJson, respond } from "@/lib/auth/http";
import { limitByAddress } from "@/lib/auth/rateLimit";
import { resolveDriver } from "@/lib/billing";
import { startPurchase } from "@/lib/billing/purchase";
import { requireVisit } from "@/lib/billing/visit";

/** POST /api/billing/web/checkout {plan} — the address of the provider's payment page. Paying there is what counts, not this. */
export async function POST(req: Request) {
  const limited = limitByAddress(req, "code");
  if (limited) return limited;
  const user = requireVisit(req);
  if (user instanceof NextResponse) return user;
  const body = await readJson(req);
  return respond(await startPurchase(user, body.plan, resolveDriver()));
}
