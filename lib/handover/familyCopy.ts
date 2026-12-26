/**
 * legaCrypt - Keeping each Beneficiary's family copy up to date, on the
 * Owner's phone (the Authentication design page (Notion) §7, "Where the PDF comes from").
 *
 * Whenever a note is added, changed or deleted, and whenever the code is
 * made again, the phone rebuilds the PDFs that changed, locks them with the
 * handover code and uploads them. The server stores them as they come and
 * cannot open them. Until a new copy has arrived whole, the one before it
 * stays and would still be sent. Whatever goes wrong is shown to the Owner
 * (components/CopyTrouble.tsx).
 */

import { apiFetch, getAuthState } from "../auth/client";
import { categoryText } from "../i18n/categories";
import { languageFor, type LanguageCode } from "../i18n/languages";
import { appCountry } from "../locale/appCountry";
import { describeSubcategory } from "../taxonomy";
import type { CountryCode } from "../taxonomy/types";
import type { BeneficiaryRecord } from "../state/mockDatabase";
import { decryptNoteBody, fetchNotes, type Note } from "../vault/notes";
import { isUpToDate, newest, notesFor, type CopyState, type Missing } from "./copyState";
import { MAX_COPY_BYTES, MAX_FILE_BYTES } from "./limits";
import { makeHandover, openHandover, type HandoverSecrets } from "./setup";
import { buildFamilyPdfs, type PdfFonts, type PdfNote } from "./pdf";

export interface FamilyCopySummary {
  beneficiaryId: string;
  handoverVersion: number;
  noteIds: string[];
  notesUpdatedAt: string | null;
  uploadedAt: string;
  parts: number;
  leftOut: string[];
}

export interface ReleaseSummary {
  state: "waiting" | "cooling_off" | "delivered";
  startedAt: string;
  confirmedBy: string[];
  coolingOffEndsAt: string | null;
  /** Beneficiaries who already hold their notes and the code. Absent from a server older than the app. */
  sentTo?: string[];
  deliveredAt: string | null;
}

export interface HandoverStatus {
  handover: { version: number; sealed: { ciphertextHex: string; ivHex: string }; rotateNeeded: boolean } | null;
  familyCopies: FamilyCopySummary[];
  release: ReleaseSummary | null;
  readiness: { ready: boolean; missing: Missing[] };
  /** Whether each Beneficiary's copy holds the notes that are for them now. */
  copies: Array<{ beneficiaryId: string; name: string; state: CopyState }>;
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
    making.current = makeAndSave(vaultKey, current.handover);
    try {
      return await making.current;
    } finally {
      making.current = null;
    }
  }
}

const making: { current: Promise<HandoverSecrets> | null } = { current: null };

async function makeAndSave(vaultKey: CryptoKey, before: HandoverStatus["handover"]): Promise<HandoverSecrets> {
  // The code being replaced still locks the copies on the server. One that
  // no longer opens cannot be passed on, and must not stop the new one.
  const replaces = before
    ? await openHandover(before.sealed, before.version, vaultKey).catch((err: unknown) => {
        console.warn("The handover code being replaced could not be opened:", err instanceof Error ? err.message : err);
        return undefined;
      })
    : undefined;
  const { upload, secrets } = await makeHandover(vaultKey, replaces);
  const res = await apiFetch("/api/handover", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(upload),
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.error ?? "Could not save the handover code.");
  return { ...secrets, version: data.version as number };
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

/** Something that keeps a Beneficiary's copy from holding all their notes. The app says each in words. */
export type CopyProblem =
  /** The copy could not be made or sent. Tried again; nothing for the Owner to change. */
  | { kind: "not-sent"; person: string }
  /** `file`: this file is too large for any email. `total`: all their files together are, and this is the largest. */
  | { kind: "file" | "total"; person: string; note: ProblemNote; size: number }
  | { kind: "unreadable"; person: string; note: ProblemNote };
type ProblemNote = Pick<Note, "id" | "title" | "subcategoryId">;
const named = ({ id, title, subcategoryId }: Note): ProblemNote => ({ id, title, subcategoryId });

/**
 * The notes as the PDF needs them, and what had to be left out: a file no
 * email can carry, then the largest ones until the rest fits, and the words
 * of a note that does not open. The rest still reaches the family.
 */
async function pdfNotes(
  notes: Note[],
  person: string,
  vaultKey: CryptoKey,
  country: CountryCode,
  lang: LanguageCode
): Promise<{ pdf: PdfNote[]; leftOut: string[]; problems: CopyProblem[] }> {
  const problems: CopyProblem[] = [];
  const leftOut = new Set<string>();
  const made: Array<{ note: Note; pdf: PdfNote }> = [];
  for (const note of notes) {
    const { groupLabel, subcategoryLabel } = describeSubcategory(country, note.subcategoryId);
    const pdf: PdfNote = {
      title: note.title,
      category: `${categoryText(lang, groupLabel)} · ${categoryText(lang, subcategoryLabel)}`,
      body: "",
      updatedAt: note.updatedAt,
    };
    try {
      const { body, fileName, fileMimeType, fileBuffer } = await decryptNoteBody(note, vaultKey);
      pdf.body = body;
      if (fileBuffer && fileName) pdf.file = { name: fileName, mimeType: fileMimeType ?? "application/octet-stream", bytes: new Uint8Array(fileBuffer) };
    } catch {
      pdf.unreadable = true;
      leftOut.add(note.id);
      problems.push({ kind: "unreadable", person, note: named(note) });
    }
    made.push({ note, pdf });
  }
  const drop = (kind: "file" | "total", { note, pdf }: (typeof made)[number]) => {
    const file = pdf.file!;
    pdf.leftOut = { name: file.name, size: file.bytes.length };
    delete pdf.file;
    leftOut.add(note.id);
    problems.push({ kind, person, note: named(note), size: file.bytes.length });
  };
  const size = (m: (typeof made)[number]) => m.pdf.file?.bytes.length ?? 0;
  for (const m of made) if (size(m) > MAX_FILE_BYTES) drop("file", m);
  while (made.reduce((n, m) => n + size(m), 0) > MAX_COPY_BYTES) {
    drop("total", made.reduce((a, b) => (size(b) > size(a) ? b : a)));
  }
  return { pdf: made.map((m) => m.pdf), leftOut: [...leftOut], problems };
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
  /** Everyone's copy now matches their notes, and holds all of them. */
  upToDate: boolean;
  problems: CopyProblem[];
}

export interface RefreshOptions {
  fonts?: () => Promise<PdfFonts>;
  country?: CountryCode;
  /** Make every copy again, also those that match their notes (a new language, say). */
  force?: boolean;
}

/** One PDF a request, so that no copy is too large to send. The last one puts the new copy in place. */
async function upload(about: Record<string, unknown>, pdfs: Uint8Array[]): Promise<void> {
  const id = globalThis.crypto.randomUUID();
  for (const [i, pdf] of pdfs.entries()) {
    const res = await apiFetch("/api/handover/family-copy", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...about, upload: id, part: i + 1, of: pdfs.length, pdf: toBase64(pdf) }),
    });
    const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (!res.ok || !data.success) throw new Error(data.error ?? `HTTP ${res.status}`);
  }
}

/** Not `fetchBeneficiaries`: an answer that never came must not look like an empty list. */
async function beneficiariesOrThrow(): Promise<BeneficiaryRecord[]> {
  const data = await (await apiFetch("/api/beneficiaries")).json();
  if (!data.success) throw new Error(data.error ?? "Could not load the Beneficiaries.");
  return data.beneficiaries as BeneficiaryRecord[];
}

/**
 * Rebuilds every family copy that no longer matches its notes. Safe to call
 * after every save: a copy that is already current is left alone. One
 * person's copy that fails does not keep the others from theirs.
 */
export async function refreshFamilyCopies(vaultKey: CryptoKey, owner: CopyOwner, options: RefreshOptions = {}): Promise<RefreshResult> {
  const status = await fetchHandoverStatus();
  const secrets = await ensureHandover(vaultKey, status);
  const [notes, beneficiaries] = await Promise.all([fetchNotes(vaultKey), beneficiariesOrThrow()]);
  const copies = new Map(status.familyCopies.map((c) => [c.beneficiaryId, c]));
  const result: RefreshResult = { updated: 0, removed: 0, upToDate: true, problems: [] };
  const lang = languageFor(owner);

  for (const b of beneficiaries) {
    try {
      const theirs = notesFor(b, notes).sort((a, z) => a.createdAt.localeCompare(z.createdAt));
      const copy = copies.get(b.id);
      if (theirs.length === 0) {
        if (copy) {
          await apiFetch(`/api/handover/family-copy?beneficiaryId=${encodeURIComponent(b.id)}`, { method: "DELETE" });
          result.removed += 1;
        }
        continue;
      }
      const current = isUpToDate(copy, theirs, secrets.version);
      if (current && !options.force && !copy?.leftOut?.length) continue;

      const { pdf, leftOut, problems } = await pdfNotes(theirs, b.name, vaultKey, options.country ?? appCountry(getAuthState().user), lang);
      result.problems.push(...problems);
      // Still the same notes with the same file left out: only say so again.
      if (current && !options.force && leftOut.length === copy?.leftOut?.length) continue;

      const pdfs = await buildFamilyPdfs({
        ownerName: owner.name,
        lang,
        beneficiaryName: b.name,
        notes: pdf,
        code: secrets.code,
        fonts: await (options.fonts ?? loadBundledFonts)(),
      });
      const about = { beneficiaryId: b.id, handoverVersion: secrets.version, noteIds: theirs.map((n) => n.id), notesUpdatedAt: newest(theirs), leftOut };
      await upload(about, pdfs);
      result.updated += 1;
    } catch (err) {
      console.warn("Could not bring a family copy up to date:", err instanceof Error ? err.message : err);
      result.problems.push({ kind: "not-sent", person: b.name });
    }
  }
  result.upToDate = result.problems.length === 0;
  return result;
}

/** How the last refresh on this phone went, for components/CopyTrouble.tsx. */
export interface CopyWork {
  /** Whose notes: the key they are locked with, so one account never sees another's. */
  vaultKey: CryptoKey | null;
  running: boolean;
  /** The whole refresh failed, before it reached anyone's copy (no connection, say). */
  failed: boolean;
  problems: CopyProblem[];
  /** Goes up by one each time a refresh ends. */
  finished: number;
}

const IDLE: CopyWork = { vaultKey: null, running: false, failed: false, problems: [], finished: 0 };
let work = IDLE;
const listeners = new Set<() => void>();

export const copyWork = {
  get: (): CopyWork => work,
  getServer: (): CopyWork => IDLE,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

function setWork(patch: Partial<CopyWork>): void {
  work = { ...work, ...patch };
  for (const listener of listeners) listener();
}

type Ask = { vaultKey: CryptoKey; owner: CopyOwner; options: RefreshOptions };
let waiting: (Ask & { done: Promise<void> }) | null = null;
let last: Promise<void> = Promise.resolve();

/**
 * Runs `refreshFamilyCopies` and records how it went. One at a time, in the
 * order asked, so an older set of notes can never replace a newer one.
 * Several asked for meanwhile are one. Never throws.
 */
export function keepFamilyCopies(vaultKey: CryptoKey, owner: CopyOwner, options: RefreshOptions = {}): Promise<void> {
  if (waiting && waiting.vaultKey === vaultKey) {
    waiting.owner = owner;
    waiting.options = { ...waiting.options, ...options };
    return waiting.done;
  }
  const ask = { vaultKey, owner, options } as Ask & { done: Promise<void> };
  waiting = ask;
  ask.done = last.then(async () => {
    if (waiting === ask) waiting = null;
    setWork({ running: true, ...(work.vaultKey === vaultKey ? {} : { failed: false, problems: [] }), vaultKey });
    try {
      const { problems } = await refreshFamilyCopies(ask.vaultKey, ask.owner, ask.options);
      setWork({ running: false, failed: false, problems, finished: work.finished + 1 });
    } catch (err) {
      console.warn("Could not bring the family copies up to date:", err instanceof Error ? err.message : err);
      setWork({ running: false, failed: true, finished: work.finished + 1 });
    }
  });
  last = ask.done;
  return ask.done;
}

/**
 * After a note changes. It must never stop the Owner saving a note, so it
 * goes on in the background, and what goes wrong is shown on every screen
 * until it is put right (components/CopyTrouble.tsx).
 */
export function refreshFamilyCopiesInBackground(vaultKey: CryptoKey, owner: CopyOwner, options?: { force: boolean }): void {
  void keepFamilyCopies(vaultKey, owner, options);
}
