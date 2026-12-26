import { checkBillingCode, openCodeFor } from "@/lib/auth/flows";
import { limitCodeShare, readJson, respond } from "@/lib/auth/http";
import { limitByAddress } from "@/lib/auth/rateLimit";
import { openVisit } from "@/lib/billing/visit";

/** POST /api/billing/web/verify — the emailed code, for a ticket to the plans page (lib/billing/visit.ts). */
export async function POST(req: Request) {
  const limited = limitByAddress(req, "code");
  if (limited) return limited;
  const body = await readJson(req);
  const enough = limitCodeShare(req, "codeTries", openCodeFor("billing", body.email));
  if (enough) return enough;
  const checked = checkBillingCode(body.email, body.code);
  if (!checked.ok) return respond(checked);
  return respond({ ok: true, data: openVisit(checked.data.id) });
}
