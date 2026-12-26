import { NextResponse } from "next/server";
import { sessionForToken, stageOf, userFor } from "@/lib/auth/flows";
import { bearer, readJson, respond, whenSaved } from "@/lib/auth/http";
import { limitByAddress } from "@/lib/auth/rateLimit";
import { stopByToken, stopForOwner } from "@/lib/handover/release";
import { vaultFor } from "@/lib/state/mockDatabase";

/**
 * POST /api/handover/stop — the Owner's veto: "I am here".
 *
 * From the link in the warning email (carrying its stop token), or from the
 * app by a signed-in Owner. Stopping can only ever delay a release, never
 * expose anything, so the link is enough on its own and needs no Face ID.
 */
export async function POST(req: Request) {
  return whenSaved(req, stop, { always: true });
}

async function stop(req: Request) {
  const session = sessionForToken(bearer(req));
  const user = session && stageOf(session) === "full" ? userFor(session) : null;
  if (user) {
    const vault = vaultFor(user.id);
    if (vault.getRelease()?.deliveredAt) {
      return NextResponse.json({ success: false, error: "Your notes have already been sent to your family." }, { status: 409 });
    }
    const stopped = await stopForOwner(user.id, vault, "releaseStoppedInApp");
    return NextResponse.json({ success: true, stopped });
  }
  const body = await readJson(req);
  const outcome = await stopByToken(body.token);
  // Only a link that is no release's is counted against the network it comes
  // from. A real one is never turned away: the Owner is alive, and must not
  // be kept from saying so by whoever else is on their network. Its token is
  // 32 random bytes, so there is nothing to gain by guessing.
  if (!outcome.ok && outcome.status === 404) {
    const limited = limitByAddress(req, "code");
    if (limited) return limited as NextResponse;
  }
  return respond(outcome);
}
