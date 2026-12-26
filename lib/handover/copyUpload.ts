/**
 * legaCrypt - Receiving a family copy, one PDF at a time.
 *
 * A copy can be several PDFs, and all of them in one request would be more
 * than the server or nginx takes. So the phone sends them one by one, and
 * they wait here until the last has arrived. Only then does the whole copy
 * replace the one before, in one step: until that moment a release would
 * still send the old one, and it never sends half of a new one.
 *
 * In memory only. After a restart the phone's next part is refused, and the
 * phone sends the copy again from the start.
 */

import { MAX_COPY_PARTS, MAX_COPY_PDF_BYTES, MAX_EMAIL_PDF_BYTES } from "./limits";

interface Upload {
  id: string;
  /** Anything that must be the same in every request of one copy. */
  about: string;
  parts: Array<string | undefined>;
  bytes: number;
  touchedAt: number;
}

const FORGET_AFTER_MS = 30 * 60_000;

// One for each Owner: a phone sends one copy at a time. On globalThis: see lib/state/mockDatabase.ts.
const g = globalThis as { __legacryptCopyUploads?: Map<string, Upload> };
const uploads = (g.__legacryptCopyUploads ??= new Map<string, Upload>());

export type PartResult = { ok: true; parts: string[] | null } | { ok: false; status: number; error: string };

const refuse = (status: number, error: string): PartResult => ({ ok: false, status, error });

/** Takes one part (`part` counts from 1). `parts` is the whole copy once the last is here. */
export function takePart(
  userId: string,
  args: { upload: unknown; about: string; part: unknown; of: unknown; pdf: unknown },
  at = Date.now()
): PartResult {
  for (const [key, u] of uploads) if (at - u.touchedAt > FORGET_AFTER_MS) uploads.delete(key);
  const { upload, about, part, of, pdf } = args;
  if (typeof upload !== "string" || !/^[\w-]{8,64}$/.test(upload) || typeof pdf !== "string") return refuse(400, "That copy is not in the expected form.");
  if (!Number.isInteger(of) || !Number.isInteger(part) || (of as number) < 1 || (of as number) > MAX_COPY_PARTS || (part as number) < 1 || (part as number) > (of as number)) {
    return refuse(400, `A family copy is between 1 and ${MAX_COPY_PARTS} PDFs.`);
  }
  const bytes = Buffer.from(pdf, "base64");
  if (bytes.length > MAX_EMAIL_PDF_BYTES) return refuse(413, "One of the PDFs is too large to email.");
  if (!isLockedPdf(bytes)) return refuse(400, "A family copy must be a locked PDF.");

  const total = of as number;
  let current = uploads.get(userId);
  if (part === 1) {
    current = { id: upload, about, parts: new Array(total).fill(undefined), bytes: 0, touchedAt: at };
    uploads.set(userId, current);
  }
  if (!current || current.id !== upload || current.about !== about || current.parts.length !== total) {
    return refuse(409, "This copy did not arrive in one piece. Please send it again.");
  }
  const index = (part as number) - 1;
  if (current.parts[index] === undefined) current.bytes += bytes.length;
  if (current.bytes > MAX_COPY_PDF_BYTES) {
    uploads.delete(userId);
    return refuse(413, "The PDFs for this person are too large together.");
  }
  current.parts[index] = pdf;
  current.touchedAt = at;
  if (current.parts.some((p) => p === undefined)) return { ok: true, parts: null };
  uploads.delete(userId);
  return { ok: true, parts: current.parts as string[] };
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
