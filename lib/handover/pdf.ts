/**
 * legaCrypt - A Beneficiary's family copy: their notes as a locked PDF.
 *
 * Built on the Owner's phone, because only the phone can read the notes
 * (the Authentication design page (Notion) §7). Locked with the handover code using the
 * standard PDF encryption (AES-256, ISO 32000-2), so it opens in any PDF
 * reader on any phone or computer, with no app and no account.
 *
 * Scans and photos are drawn as pages, PDFs are merged in, and any other
 * file is attached inside the PDF. When the files would not fit one email,
 * the notes are split across several PDFs, each locked with the same code.
 *
 * Text is set in Noto Sans, with Noto Sans Devanagari for Hindi, Marathi
 * and the other languages written in Devanagari (public/fonts, OFL).
 */

import { PDFDocument, rgb, type PDFFont, type PDFPage } from "@cantoo/pdf-lib";
import * as fontkit from "fontkit";
import { familyText, type FamilyKey } from "../i18n/family";
import type { Params } from "../i18n/fill";
import { fileSize, longDate } from "../i18n/format";
import type { LanguageCode } from "../i18n/languages";
import { characters } from "../text";
import { MAX_COPY_PDF_BYTES, MAX_EMAIL_PDF_BYTES, MAX_FILE_BYTES } from "./limits";

export interface PdfNote {
  title: string;
  /** The category as the Owner sees it, e.g. "Banks · Nominees". */
  category: string;
  body: string;
  updatedAt: string;
  file?: { name: string; mimeType: string; bytes: Uint8Array };
  /** A file too large to send: named in the PDF, not in it. */
  leftOut?: { name: string; size: number };
  /** Its words could not be decrypted when the copy was made. */
  unreadable?: boolean;
}

export interface PdfFonts {
  regular: Uint8Array;
  bold: Uint8Array;
  devanagari: Uint8Array;
}

/** What notes are grouped to, so that each PDF stays under one email's limit (./limits.ts). */
export const MAX_PART_BYTES = MAX_FILE_BYTES;

const A4 = { width: 595.28, height: 841.89 };
const MARGIN = 56;
const INK = rgb(0.067, 0.086, 0.11);
const MUTED = rgb(0.36, 0.39, 0.45);

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  devanagari: PDFFont;
}

const DEVANAGARI = /[ऀ-ॿ꣠-ꣿ᳐-᳿]/;

/** Splits text into runs, each set in one font. */
function runs(text: string, latin: PDFFont, fonts: Fonts): Array<{ text: string; font: PDFFont }> {
  const out: Array<{ text: string; font: PDFFont }> = [];
  for (const ch of text) {
    // Joiners and marks belong to whatever came before them.
    const font = DEVANAGARI.test(ch) ? fonts.devanagari : /[‌‍]/.test(ch) && out.length ? out[out.length - 1].font : latin;
    const last = out[out.length - 1];
    if (last && last.font === font) last.text += ch;
    else out.push({ text: ch, font });
  }
  return out;
}

function widthOf(text: string, size: number, latin: PDFFont, fonts: Fonts): number {
  return runs(text, latin, fonts).reduce((w, r) => w + r.font.widthOfTextAtSize(r.text, size), 0);
}

/** Breaks a paragraph into lines that fit `maxWidth`. */
function wrap(paragraph: string, size: number, maxWidth: number, latin: PDFFont, fonts: Fonts): string[] {
  const words = paragraph.split(/(\s+)/).filter((w) => w.length > 0);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line + word;
    if (widthOf(candidate.trimEnd(), size, latin, fonts) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line.trim()) lines.push(line.trimEnd());
    line = /^\s+$/.test(word) ? "" : word;
    // A single word wider than the page (an account number, a URL): break it.
    // Between characters, never inside one.
    while (widthOf(line, size, latin, fonts) > maxWidth) {
      const chars = characters(line);
      let cut = chars.length;
      while (cut > 1 && widthOf(chars.slice(0, cut).join(""), size, latin, fonts) > maxWidth) cut--;
      if (cut === chars.length) break; // One character wider than the page.
      lines.push(chars.slice(0, cut).join(""));
      line = chars.slice(cut).join("");
    }
  }
  if (line.trim() || lines.length === 0) lines.push(line.trimEnd());
  return lines;
}

/** Removes characters a PDF cannot draw as text (control characters, tabs). */
function clean(text: string): string {
  return text.replace(/\t/g, "    ").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "");
}

class Writer {
  private page!: PDFPage;
  private y = 0;

  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: Fonts
  ) {
    this.newPage();
  }

  newPage(): void {
    this.page = this.doc.addPage([A4.width, A4.height]);
    this.y = A4.height - MARGIN;
  }

  private ensure(height: number): void {
    if (this.y - height < MARGIN) this.newPage();
  }

  text(content: string, opts: { size: number; bold?: boolean; color?: ReturnType<typeof rgb>; gapAfter?: number }): void {
    const latin = opts.bold ? this.fonts.bold : this.fonts.regular;
    const lineHeight = opts.size * 1.45;
    for (const paragraph of clean(content).split(/\r?\n/)) {
      for (const line of wrap(paragraph, opts.size, A4.width - 2 * MARGIN, latin, this.fonts)) {
        this.ensure(lineHeight);
        this.y -= lineHeight;
        let x = MARGIN;
        for (const run of runs(line, latin, this.fonts)) {
          if (run.text) this.page.drawText(run.text, { x, y: this.y, size: opts.size, font: run.font, color: opts.color ?? INK });
          x += run.font.widthOfTextAtSize(run.text, opts.size);
        }
      }
    }
    this.y -= opts.gapAfter ?? 0;
  }

  rule(): void {
    this.ensure(20);
    this.y -= 10;
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: A4.width - MARGIN, y: this.y },
      thickness: 0.6,
      color: rgb(0.85, 0.87, 0.9),
    });
    this.y -= 14;
  }

  async image(bytes: Uint8Array, mimeType: string): Promise<boolean> {
    try {
      const img = mimeType === "image/png" ? await this.doc.embedPng(bytes) : await this.doc.embedJpg(bytes);
      const maxW = A4.width - 2 * MARGIN;
      const maxH = A4.height - 2 * MARGIN;
      const scale = Math.min(1, maxW / img.width, maxH / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      this.ensure(h + 10);
      this.y -= h;
      this.page.drawImage(img, { x: MARGIN, y: this.y, width: w, height: h });
      this.y -= 10;
      return true;
    } catch {
      return false;
    }
  }

  /** Pages of an attached PDF, after the note. False if it cannot be read (it is locked itself). */
  async mergePdf(bytes: Uint8Array): Promise<boolean> {
    try {
      const src = await PDFDocument.load(bytes);
      const pages = await this.doc.copyPages(src, src.getPageIndices());
      for (const p of pages) this.doc.addPage(p);
      this.newPage();
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * The name an attached file is listed under. Not its own name: the PDF's
 * list of attachments is written outside the encrypted part of the file
 * (a limit of the PDF library), and a name like "Canara locker 447.png"
 * says too much to someone without the code. The real name is printed on
 * the locked page above it.
 */
export function attachmentName(n: number, original: string): string {
  const ext = /\.([A-Za-z0-9]{1,8})$/.exec(original)?.[1]?.toLowerCase();
  return `File ${n}${ext ? `.${ext}` : ""}`;
}

function dateOf(lang: LanguageCode, iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : longDate(lang, d);
}

/** Groups notes so each group's files fit one email. A single larger file gets a part of its own. */
export function splitIntoParts(notes: PdfNote[], maxBytes: number = MAX_PART_BYTES): PdfNote[][] {
  const parts: PdfNote[][] = [[]];
  let used = 0;
  for (const note of notes) {
    const size = (note.file?.bytes.length ?? 0) + 2048 + note.body.length * 2;
    if (used > 0 && used + size > maxBytes) {
      parts.push([]);
      used = 0;
    }
    parts[parts.length - 1].push(note);
    used += size;
  }
  return parts;
}

async function buildOne(args: {
  ownerName: string;
  beneficiaryName: string;
  notes: PdfNote[];
  code: string;
  fonts: PdfFonts;
  part: number;
  parts: number;
  preparedAt: Date;
  lang: LanguageCode;
  /** Attach every file as it is, instead of drawing pictures and PDFs as pages. */
  asFiles: boolean;
}): Promise<Uint8Array> {
  const { lang } = args;
  const t = (key: FamilyKey, params?: Params) => familyText(lang, key, params);
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fonts: Fonts = {
    regular: await doc.embedFont(args.fonts.regular, { subset: true }),
    bold: await doc.embedFont(args.fonts.bold, { subset: true }),
    devanagari: await doc.embedFont(args.fonts.devanagari, { subset: true }),
  };
  doc.setTitle(t("pdf.title", { owner: args.ownerName }));
  doc.setLanguage(lang);
  doc.setAuthor(args.ownerName);
  doc.setCreator("legaCrypt");
  doc.setProducer("legaCrypt");

  const w = new Writer(doc, fonts);
  let attached = 0;
  w.text(t("pdf.title", { owner: args.ownerName }), { size: 26, bold: true, gapAfter: 6 });
  w.text(t("pdf.for", { name: args.beneficiaryName }), { size: 16, color: MUTED, gapAfter: 18 });
  if (args.parts > 1) w.text(t("pdf.part", { part: args.part, parts: args.parts }), { size: 13, color: MUTED, gapAfter: 10 });
  w.text(
    t("pdf.intro", { owner: args.ownerName, date: longDate(lang, args.preparedAt) }),
    { size: 12.5, gapAfter: 8 }
  );
  w.text(
    t(args.notes.length === 1 ? "pdf.count.one" : "pdf.count.many", { count: args.notes.length }),
    { size: 12.5, gapAfter: 8 }
  );

  for (const note of args.notes) {
    w.rule();
    w.text(note.title || t("pdf.untitled"), { size: 18, bold: true, gapAfter: 2 });
    w.text([note.category, dateOf(lang, note.updatedAt) && t("pdf.changed", { date: dateOf(lang, note.updatedAt) })].filter(Boolean).join("  ·  "), {
      size: 11,
      color: MUTED,
      gapAfter: 8,
    });
    if (note.unreadable) w.text(t("pdf.unreadable"), { size: 12.5, gapAfter: 6 });
    else if (note.body.trim()) w.text(note.body, { size: 12.5, gapAfter: 6 });
    if (note.leftOut) {
      w.text(t("pdf.leftOut", { file: note.leftOut.name, size: fileSize(lang, note.leftOut.size), owner: args.ownerName }), { size: 12.5, gapAfter: 6 });
    }

    const file = note.file;
    if (!file) continue;
    const isImage = file.mimeType === "image/jpeg" || file.mimeType === "image/png";
    const isPdf = file.mimeType === "application/pdf";
    w.text(t("pdf.attached", { file: file.name, size: fileSize(lang, file.bytes.length) }), { size: 11, color: MUTED, gapAfter: 6 });
    let shown = false;
    if (args.asFiles) shown = false;
    else if (isImage) shown = await w.image(file.bytes, file.mimeType);
    else if (isPdf) {
      w.text(t("pdf.pages"), { size: 11, color: MUTED });
      shown = await w.mergePdf(file.bytes);
    }
    if (!shown) {
      attached += 1;
      const label = attachmentName(attached, file.name);
      await doc.attach(file.bytes, label, { mimeType: file.mimeType });
      w.text(
        t("pdf.inside", { file: label }),
        { size: 11, color: MUTED, gapAfter: 6 }
      );
    }
  }

  // Embed the attachments now, before encrypting: embedded during save()
  // instead, their names in the attachment list come out unreadable.
  await doc.flush();

  // Opening needs the code; once open, everything is allowed, so the family
  // can copy an account number or print a page.
  doc.encrypt({
    userPassword: args.code,
    ownerPassword: args.code,
    permissions: {
      printing: "highResolution",
      modifying: true,
      copying: true,
      annotating: true,
      fillingForms: true,
      contentAccessibility: true,
      documentAssembly: true,
    },
  });
  return doc.save();
}

/**
 * The family copy for one Beneficiary: one locked PDF, or several when
 * their files would not fit one email.
 */
export async function buildFamilyPdfs(args: {
  ownerName: string;
  beneficiaryName: string;
  notes: PdfNote[];
  code: string;
  fonts: PdfFonts;
  preparedAt?: Date;
  maxPartBytes?: number;
  maxEmailBytes?: number;
  maxTotalBytes?: number;
  /** The family's language. The notes themselves stay as they were written. */
  lang: LanguageCode;
}): Promise<Uint8Array[]> {
  const maxEmail = args.maxEmailBytes ?? MAX_EMAIL_PDF_BYTES;
  const maxTotal = args.maxTotalBytes ?? MAX_COPY_PDF_BYTES;
  let groups = splitIntoParts(args.notes, args.maxPartBytes).map((notes) => ({ notes, asFiles: false }));
  for (;;) {
    const out: Uint8Array[] = [];
    let next: typeof groups = [];
    for (const [i, group] of groups.entries()) {
      const pdf = await buildOne({ ...args, ...group, part: i + 1, parts: groups.length, preparedAt: args.preparedAt ?? new Date() });
      out.push(pdf);
      if (pdf.length <= maxEmail) next.push(group);
      // A picture can take more room drawn on a page than in its own file.
      else if (group.notes.length > 1) {
        const half = Math.ceil(group.notes.length / 2);
        next.push({ ...group, notes: group.notes.slice(0, half) }, { ...group, notes: group.notes.slice(half) });
      } else if (!group.asFiles) next.push({ ...group, asFiles: true });
      else throw new Error("A note is too large for one email.");
    }
    if (out.every((pdf) => pdf.length <= maxEmail)) {
      if (out.reduce((n, pdf) => n + pdf.length, 0) <= maxTotal) return out;
      if (groups.every((group) => group.asFiles)) throw new Error("The notes are too large to email.");
      next = groups.map((group) => ({ ...group, asFiles: true }));
    }
    groups = next;
  }
}
