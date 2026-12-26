import { openCodeFor, verifySignupCode } from "@/lib/auth/flows";
import { limitCodeShare, readJson, respond } from "@/lib/auth/http";
import { limitByAddress } from "@/lib/auth/rateLimit";

/** POST /api/auth/signup/verify — checks the code, returns a sign-up ticket. */
export async function POST(req: Request) {
  const limited = limitByAddress(req, "code");
  if (limited) return limited;
  const body = await readJson(req);
  const enough = limitCodeShare(req, "codeTries", openCodeFor("signup", body.email));
  if (enough) return enough;
  return respond(
    verifySignupCode({ email: body.email, code: body.code, socialTicket: body.socialTicket })
  );
}
