import { NextResponse } from "next/server";
import { isResponse, readJson, requireSession, whenSaved } from "@/lib/auth/http";
import { requestPersist } from "@/lib/persistence/signal";

/** One email's worth: most providers refuse more than about 20 MB once encoded. */
const MAX_PART_BYTES = 14 * 1024 * 1024;
const MAX_PARTS = 3;

function bad(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status });
}

/**
 * A PDF the server will hold must be locked. Checked on the decoded bytes:
 * a PDF that names an /Encrypt dictionary in its trailer is encrypted. This
 * stops a bug on the phone from ever uploading a readable copy.
 */
function isLockedPdf(bytes: Buffer): boolean {
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") return false;
  const tail = bytes.subarray(Math.max(0, bytes.length - 4096)).toString("latin1");
  return /\/Encrypt\s+\d+\s+\d+\s+R/.test(tail) || /\/Encrypt\s+\d+\s+\d+\s+R/.test(bytes.toString("latin1"));
}

/**
 * PUT: a Beneficiary's family copy, built and locked on the Owner's phone
 * with the handover code. The server stores it as it came and cannot open it.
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
  const parts = body.parts;
  if (!Array.isArray(parts) || parts.length === 0 || parts.length > MAX_PARTS || !parts.every((p) => typeof p === "string")) {
    return bad(400, `A family copy is between 1 and ${MAX_PARTS} PDFs.`);
  }
  for (const part of parts as string[]) {
    const bytes = Buffer.from(part, "base64");
    if (bytes.length > MAX_PART_BYTES) return bad(413, "One of the PDFs is too large to email.");
    if (!isLockedPdf(bytes)) return bad(400, "A family copy must be a locked PDF.");
  }
  const noteIds = Array.isArray(body.noteIds) ? body.noteIds.filter((x): x is string => typeof x === "string") : [];
  const notesUpdatedAt = typeof body.notesUpdatedAt === "string" ? body.notesUpdatedAt : null;

  db.setFamilyCopy({
    beneficiaryId,
    handoverVersion: handover.version,
    parts: parts as string[],
    noteIds,
    notesUpdatedAt,
    uploadedAt: new Date().toISOString(),
  });
  requestPersist();
  return NextResponse.json({ success: true });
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
