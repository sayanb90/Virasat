import { NextResponse } from "next/server";
import { isResponse, readJson, requireSession, whenSaved } from "@/lib/auth/http";
import { notArriving } from "@/lib/contact/reach";
import { isPiece } from "@/lib/handover/code";
import { copyStates, readiness, replaceHandover, sentTo, stateOf } from "@/lib/handover/release";
import { requestPersist } from "@/lib/persistence/signal";
import { getPhaseFromElapsedDays } from "@/lib/state/heartbeatMachine";

/**
 * The Owner's handover code (the Authentication design page (Notion) §7), as the server
 * sees it: legaCrypt's own piece, hashes of the other two, and a sealed copy
 * only the Owner's phone can open. Plus where a release stands.
 */
export async function GET(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  const db = caller.vault;
  const handover = db.getHandover();
  const release = db.getRelease();
  return NextResponse.json({
    success: true,
    handover: handover && {
      version: handover.version,
      sealed: handover.sealed,
      rotateNeeded: Boolean(handover.rotateNeeded),
      createdAt: handover.createdAt,
    },
    familyCopies: db.getFamilyCopies().map((c) => ({
      beneficiaryId: c.beneficiaryId,
      handoverVersion: c.handoverVersion,
      noteIds: c.noteIds,
      notesUpdatedAt: c.notesUpdatedAt,
      uploadedAt: c.uploadedAt,
      parts: c.parts.length,
      leftOut: c.leftOut ?? [],
    })),
    readiness: readiness(db),
    copies: copyStates(db),
    checkInDue: !db.isOnVacation() && getPhaseFromElapsedDays(db.elapsedDays(), db.getSettings().checkInCycleDays).phase > 0,
    emailTrouble: {
      owner: db.ownerNotReached(caller.user.email),
      people: (["witness", "beneficiary"] as const).flatMap((role) =>
        db.holdersOf(role).filter((p) => notArriving(p.reach, p.email)).map((p) => ({ id: p.id, name: p.name, role }))
      ),
    },
    release: release && {
      state: stateOf(release),
      startedAt: release.startedAt,
      confirmedBy: [release.witness?.name, release.beneficiary?.name].filter(Boolean),
      // Held, because our warning did not arrive: the old date no longer stands.
      coolingOffEndsAt: (release.ownerWarnedAt && release.coolingOffEndsAt) || null,
      deliveredAt: release.deliveredAt ?? null,
      sentTo: sentTo(db, release).map((b) => b.name),
    },
  });
}

const HASH = /^[0-9a-f]{64}$/;
const HEX = /^[0-9a-f]+$/;

/** The code this one replaces, encrypted with it. Left out when it is not as expected: the new code matters more. */
function previousCode(value: unknown) {
  const v = value as { version?: unknown; ciphertextHex?: unknown; ivHex?: unknown } | undefined;
  if (typeof v?.version !== "number" || typeof v.ciphertextHex !== "string" || typeof v.ivHex !== "string") return undefined;
  if (!HEX.test(v.ciphertextHex) || v.ciphertextHex.length > 256 || !/^[0-9a-f]{24}$/.test(v.ivHex)) return undefined;
  return { version: v.version, ciphertextHex: v.ciphertextHex, ivHex: v.ivHex };
}

/** A new code from the phone: the first one, or a rotation after someone was removed. */
export async function PUT(req: Request) {
  return whenSaved(req, replace);
}

async function replace(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  const body = await readJson(req);
  const sealed = body.sealed as { ciphertextHex?: unknown; ivHex?: unknown } | undefined;
  if (
    !isPiece(body.serverPiece) ||
    typeof body.witnessPieceHash !== "string" ||
    !HASH.test(body.witnessPieceHash) ||
    typeof body.beneficiaryPieceHash !== "string" ||
    !HASH.test(body.beneficiaryPieceHash) ||
    typeof sealed?.ciphertextHex !== "string" ||
    !HEX.test(sealed.ciphertextHex) ||
    sealed.ciphertextHex.length > 4096 ||
    typeof sealed.ivHex !== "string" ||
    !/^[0-9a-f]{24}$/.test(sealed.ivHex)
  ) {
    return NextResponse.json({ success: false, error: "That handover code is not in the expected form." }, { status: 400 });
  }
  if (body.witnessPieceHash === body.beneficiaryPieceHash) {
    return NextResponse.json({ success: false, error: "The two pieces must differ." }, { status: 400 });
  }
  const record = await replaceHandover(caller.user.id, caller.vault, {
    serverPiece: body.serverPiece,
    witnessPieceHash: body.witnessPieceHash,
    beneficiaryPieceHash: body.beneficiaryPieceHash,
    sealed: { ciphertextHex: sealed.ciphertextHex, ivHex: sealed.ivHex },
    previous: previousCode(body.previous),
  });
  requestPersist();
  return NextResponse.json({ success: true, version: record.version });
}
