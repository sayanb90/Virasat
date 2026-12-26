import { openCodeOf, verifySessionCode } from "@/lib/auth/flows";
import { isResponse, limitCodeShare, readJson, requireStep, respond } from "@/lib/auth/http";
import { limitByAddress } from "@/lib/auth/rateLimit";

/** POST /api/auth/code — tier two by email code (a new phone, or a recovery). */
export async function POST(req: Request) {
  const limited = limitByAddress(req, "code");
  if (limited) return limited;
  const caller = requireStep(req, "pending");
  if (isResponse(caller)) return caller;
  const enough = limitCodeShare(req, "codeTries", openCodeOf(caller.session));
  if (enough) return enough;
  const body = await readJson(req);
  return respond(verifySessionCode(caller.session, body.code));
}
