import { openCodeOf, resendSessionCode } from "@/lib/auth/flows";
import { isResponse, limitCodeShare, requireStep, respond } from "@/lib/auth/http";
import { limitByAddress } from "@/lib/auth/rateLimit";

/** POST /api/auth/code/resend — sends the code again. */
export async function POST(req: Request) {
  const limited = limitByAddress(req, "code");
  if (limited) return limited;
  const caller = requireStep(req, "pending");
  if (isResponse(caller)) return caller;
  const enough = limitCodeShare(req, "codeEmails", openCodeOf(caller.session));
  if (enough) return enough;
  return respond(await resendSessionCode(caller.session));
}
