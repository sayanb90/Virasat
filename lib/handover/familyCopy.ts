/**
 * legaCrypt - Keeping each Beneficiary's family copy up to date, on the
 * Owner's phone (the Authentication design page (Notion) §7, "Where the PDF comes from").
 *
 * Whenever a note is added, changed or deleted, and whenever the code is
 * made again, the phone rebuilds the PDFs that changed, locks them with the
 * handover code and uploads them. The server stores them as they come and
 * cannot open them. A slightly stale copy, if the last upload never
 * finished, is the worst case; the Beneficiaries screen shows which.
 */

import { apiFetch, getAuthState } from "../auth/client";
import { categoryText } from "../i18n/categories";
import { languageFor, type LanguageCode } from "../i18n/languages";
import { appCountry } from "../locale/appCountry";
import { describeSubcategory } from "../taxonomy";
import type { CountryCode } from "../taxonomy/types";
import type { BeneficiaryRecord } from "../state/mockDatabase";
import { decryptNoteBody, fetchBeneficiaries, fetchNotes, type Note } from "../vault/notes";
import { makeHandover, openHandover, type HandoverSecrets } from "./setup";
import { buildFamilyPdfs, type PdfFonts, type PdfNote } from "./pdf";

export interface FamilyCopySummary {
  beneficiaryId: string;
  handoverVersion: number;
  noteIds: string[];
  notesUpdatedAt: string | null;
  uploadedAt: string;
  parts: number;
}

export interface ReleaseSummary {
  state: "waiting" | "cooling_off" | "delivered";
  startedAt: string;
  confirmedBy: string[];
  coolingOffEndsAt: string | null;
  deliveredAt: string | null;
}

export interface HandoverStatus {
  handover: { version: number; sealed: { ciphertextHex: string; ivHex: string }; rotateNeeded: boolean } | null;
  familyCopies: FamilyCopySummary[];
  release: ReleaseSummary | null;
  readiness: { ready: boolean; missing: Array<"code" | "witness" | "beneficiary"> };
  /** We have started asking the Owner, or their people, whether all is well. */
  checkInDue: boolean;
  /** Whose emails from us do not arrive (lib/contact/reach.ts). */
  emailTrouble: { owner: boolean; people: Array<{ id: string; name: string; role: "witness" | "beneficiary" }> };
}

export async function fetchHandoverStatus(signal?: AbortSignal): Promise<HandoverStatus> {
  const res = await apiFetch("/api/handover", { signal });
  const data = await res.json();
  if (!data.success) throw new Error(data.error ?? "Could not load the handover code.");
  return data as HandoverStatus;
}

/**
 * The Owner's handover code: opened from the server's sealed copy, or made
 * now if there is none yet or someone was removed. Making a new one means
 * everyone needs the new email, which the screens then ask the Owner to send.
 */
export async function ensureHandover(vaultKey: CryptoKey, status?: HandoverStatus): Promise<HandoverSecrets> {
  // A screen and a background refresh can both find no code at once. Only
  // one may make it, or the other would hand out a code already replaced.
  let known = status;
  for (;;) {
    if (making.current) {
      await making.current.catch(() => undefined);
      known = undefined;
      continue;
    }
    const current = known ?? (await fetchHandoverStatus());
    if (making.current) continue;
    if (current.handover && !current.handover.rotateNeeded) {
      return openHandover(current.handover.sealed, current.handover.version, vaultKey);
    }
    making.current = makeAndSave(vaultKey);
    try {
      return await making.current;
    } finally {
      making.current = null;
    }
  }
}

const making: { current: Promise<HandoverSecrets> | null } = { current: null };

async function makeAndSave(vaultKey: CryptoKey): Promise<HandoverSecrets> {
  const { upload, secrets } = await makeHandover(vaultKey);
  const res = await apiFetch("/api/handover", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(upload),
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.error ?? "Could not save the handover code.");
  return { ...secrets, version: data.version as number };
}

/** The notes a Beneficiary receives: those addressed to them, and those addressed to nobody. */
export function notesFor(beneficiary: BeneficiaryRecord, notes: Note[]): Note[] {
  return notes.filter(
    (n) => n.assignedBeneficiaryIds.length === 0 || n.assignedBeneficiaryIds.includes(beneficiary.id)
  );
}

function newest(notes: Note[]): string | null {
  return notes.reduce<string | null>((max, n) => (!max || n.updatedAt > max ? n.updatedAt : max), null);
}

/** True when the stored copy already holds exactly these notes, as they are now, under this code. */
export function isUpToDate(copy: FamilyCopySummary | undefined, notes: Note[], version: number): boolean {
  if (!copy || copy.handoverVersion !== version) return false;
  const ids = new Set(notes.map((n) => n.id));
  return copy.noteIds.length === ids.size && copy.noteIds.every((id) => ids.has(id)) && copy.notesUpdatedAt === newest(notes);
}

const fontCache: { fonts?: Promise<PdfFonts> } = {};

/** The fonts ship with the app (public/fonts), so this works offline and in the native shell. */
export function loadBundledFonts(): Promise<PdfFonts> {
  const get = async (name: string) => new Uint8Array(await (await fetch(`/fonts/${name}`)).arrayBuffer());
  fontCache.fonts ??= Promise.all([
    get("NotoSans-Regular.ttf"),
    get("NotoSans-Bold.ttf"),
    get("NotoSansDevanagari-Regular.ttf"),
  ]).then(([regular, bold, devanagari]) => ({ regular, bold, devanagari }));
  return fontCache.fonts;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function pdfNotes(notes: Note[], vaultKey: CryptoKey, country: CountryCode, lang: LanguageCode): Promise<PdfNote[]> {
  const out: PdfNote[] = [];
  for (const n of notes) {
    const { body, fileName, fileMimeType, fileBuffer } = await decryptNoteBody(n, vaultKey);
    const { groupLabel, subcategoryLabel } = describeSubcategory(country, n.subcategoryId);
    out.push({
      title: n.title,
      category: `${categoryText(lang, groupLabel)} · ${categoryText(lang, subcategoryLabel)}`,
      body,
      updatedAt: n.updatedAt,
      ...(fileBuffer && fileName
        ? { file: { name: fileName, mimeType: fileMimeType ?? "application/octet-stream", bytes: new Uint8Array(fileBuffer) } }
        : {}),
    });
  }
  return out;
}

/** Whose notes, and in which language the copies are written around them. */
export interface CopyOwner {
  name: string;
  language?: string;
}

export interface RefreshResult {
  /** Copies rebuilt and uploaded. */
  updated: number;
  /** Copies removed because the person no longer has any notes. */
  removed: number;
  /** Everyone's copy now matches their notes. */
  upToDate: boolean;
}

/**
 * Rebuilds every family copy that no longer matches its notes. Safe to call
 * after every save: a copy that is already current is left alone.
 */
export async function refreshFamilyCopies(
  vaultKey: CryptoKey,
  owner: CopyOwner,
  options: { fonts?: () => Promise<PdfFonts>; country?: CountryCode; force?: boolean } = {}
): Promise<RefreshResult> {
  const status = await fetchHandoverStatus();
  const secrets = await ensureHandover(vaultKey, status);
  const [notes, beneficiaries] = await Promise.all([fetchNotes(vaultKey), fetchBeneficiaries()]);
  const copies = new Map(status.familyCopies.map((c) => [c.beneficiaryId, c]));
  const result: RefreshResult = { updated: 0, removed: 0, upToDate: true };

  for (const b of beneficiaries) {
    const theirs = notesFor(b, notes).sort((a, z) => a.createdAt.localeCompare(z.createdAt));
    const copy = copies.get(b.id);
    if (theirs.length === 0) {
      if (copy) {
        await apiFetch(`/api/handover/family-copy?beneficiaryId=${encodeURIComponent(b.id)}`, { method: "DELETE" });
        result.removed += 1;
      }
      continue;
    }
    if (!options.force && isUpToDate(copy, theirs, secrets.version)) continue;

    const pdfs = await buildFamilyPdfs({
      ownerName: owner.name,
      lang: languageFor(owner),
      beneficiaryName: b.name,
      notes: await pdfNotes(theirs, vaultKey, options.country ?? appCountry(getAuthState().user), languageFor(owner)),
      code: secrets.code,
      fonts: await (options.fonts ?? loadBundledFonts)(),
    });
    const res = await apiFetch("/api/handover/family-copy", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        beneficiaryId: b.id,
        handoverVersion: secrets.version,
        parts: pdfs.map(toBase64),
        noteIds: theirs.map((n) => n.id),
        notesUpdatedAt: newest(theirs),
      }),
    });
    if (res.ok) result.updated += 1;
    else result.upToDate = false;
  }
  return result;
}

/**
 * Runs `refreshFamilyCopies` in the background after a note changes. A
 * failure is logged and left for the next change or the next visit to the
 * Beneficiaries screen: it must never stop the Owner saving a note.
 */
export function refreshFamilyCopiesInBackground(vaultKey: CryptoKey, owner: CopyOwner, options?: { force: boolean }): void {
  void refreshFamilyCopies(vaultKey, owner, options).catch((err: unknown) => {
    console.warn("Could not bring the family copies up to date:", err instanceof Error ? err.message : err);
  });
}
