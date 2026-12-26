import { resetPassword } from "@/lib/auth/flows";
import { isResponse, readJson, requireStep, respond, whenSaved } from "@/lib/auth/http";
import { limitByAddress } from "@/lib/auth/rateLimit";

/** POST /api/auth/password/reset — the new password, after either recovery path. */
export async function POST(req: Request) {
  const limited = limitByAddress(req, "login");
  if (limited) return limited;
  return whenSaved(req, reset);
}

async function reset(req: Request) {
  const caller = requireStep(req, "reset");
  if (isResponse(caller)) return caller;
  const body = await readJson(req);
  return respond(
    await resetPassword(caller.session, {
      kdf: body.kdf,
      authKeyHex: body.authKeyHex,
      wrappedVaultKey: body.wrappedVaultKey,
      recovery: (body.recovery as { wrappedVaultKey: unknown; verifierHex: unknown } | null) ?? null,
    })
  );
}
