import { NextResponse } from "next/server";
import { isResponse, readJson, requireSession, whenSaved } from "@/lib/auth/http";
import { now } from "@/lib/auth/clock";
import { takePart } from "@/lib/handover/copyUpload";
import { requestPersist } from "@/lib/persistence/signal";

function bad(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status });
}

/**
 * PUT: a Beneficiary's family copy, built and locked on the Owner's phone
 * with the handover code. The server stores it as it came and cannot open it.
 * One PDF a request (`part` of `of`); the last one replaces the copy before.
 */
export async function PUT(req: Request) {
  return whenSaved(req, store);
}

async function store(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  const db = caller.vault;
  const body = await readJson(req);

  const beneficiaryId = String(body.beneficiaryId ?? "");
  if (!db.getBeneficiaries().some((b) => b.id === beneficiaryId)) return bad(404, "That person is not on your list.");
  const handover = db.getHandover();
  if (!handover || body.handoverVersion !== handover.version) {
    return bad(409, "This copy was made with an older handover code. Please try again.");
  }
  const ids = (value: unknown) => (Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : []);
  const noteIds = ids(body.noteIds);
  const leftOut = ids(body.leftOut).filter((id) => noteIds.includes(id));
  const notesUpdatedAt = typeof body.notesUpdatedAt === "string" ? body.notesUpdatedAt : null;

  const about = JSON.stringify([beneficiaryId, handover.version, noteIds, leftOut, notesUpdatedAt]);
  const taken = takePart(caller.user.id, { upload: body.upload, about, part: body.part, of: body.of, pdf: body.pdf });
  if (!taken.ok) return bad(taken.status, taken.error);
  if (!taken.parts) return NextResponse.json({ success: true, stored: false });

  db.setFamilyCopy({
    beneficiaryId,
    handoverVersion: handover.version,
    parts: taken.parts,
    noteIds,
    notesUpdatedAt,
    ...(leftOut.length ? { leftOut } : {}),
    uploadedAt: now().toISOString(),
  });
  requestPersist();
  return NextResponse.json({ success: true, stored: true });
}

/** DELETE ?beneficiaryId= : they have no notes any more, so nothing to send them. */
export async function DELETE(req: Request) {
  return whenSaved(req, remove);
}

async function remove(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  const id = new URL(req.url).searchParams.get("beneficiaryId") ?? new URL(req.url).searchParams.get("id");
  if (!id) return bad(400, "Missing beneficiaryId.");
  caller.vault.deleteFamilyCopy(id);
  requestPersist();
  return NextResponse.json({ success: true });
}
