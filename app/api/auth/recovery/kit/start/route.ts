import { openCodeFor, startKitRecovery } from "@/lib/auth/flows";
import { limitCodeShare, readJson, respond } from "@/lib/auth/http";
import { limitByAddress } from "@/lib/auth/rateLimit";

/** POST /api/auth/recovery/kit/start — forgot password and lost phone: an email code first. */
export async function POST(req: Request) {
  const limited = limitByAddress(req, "recovery");
  if (limited) return limited;
  const body = await readJson(req);
  const enough = limitCodeShare(req, "codeEmails", openCodeFor("recover", body.email));
  if (enough) return enough;
  return respond(await startKitRecovery(body.email));
}
