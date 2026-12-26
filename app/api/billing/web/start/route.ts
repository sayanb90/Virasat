import { sendBillingCode } from "@/lib/auth/flows";
import { readJson, respond } from "@/lib/auth/http";
import { limitByAddress } from "@/lib/auth/rateLimit";
import { billingIsOn } from "@/lib/billing";

/** POST /api/billing/web/start — emails a code for the plans page. The same answer whether or not the address has an account. */
export async function POST(req: Request) {
  const limited = limitByAddress(req, "signup");
  if (limited) return limited;
  if (!billingIsOn()) return respond({ ok: false, status: 409, error: "legaCrypt is free at the moment, so there is nothing to pay." });
  const body = await readJson(req);
  return respond(await sendBillingCode(body.email));
}
