import { deleteAccount } from "@/lib/account/delete";
import { isResponse, readJson, requireSession, respond } from "@/lib/auth/http";
import { limitByAddress } from "@/lib/auth/rateLimit";
import { resolveDriver } from "@/lib/billing";

/** POST /api/auth/account/delete — deletes the account for good, with the password asked again. */
export async function POST(req: Request) {
  const limited = limitByAddress(req, "login");
  if (limited) return limited;
  const caller = requireSession(req, "full");
  if (isResponse(caller)) return caller;
  const body = await readJson(req);
  return respond(await deleteAccount(caller.session, body.currentAuthKeyHex, resolveDriver()));
}
