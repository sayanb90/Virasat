import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { PDFDocument } from "@cantoo/pdf-lib";
import { deriveHandoverCode, groupCode, isPiece, newPiece, pieceHash } from "@/lib/handover/code";
import { attachmentName, buildFamilyPdfs, splitIntoParts, type PdfFonts, type PdfNote } from "@/lib/handover/pdf";

const FONTS: PdfFonts = {
  regular: readFileSync(path.join(__dirname, "../../public/fonts/NotoSans-Regular.ttf")),
  bold: readFileSync(path.join(__dirname, "../../public/fonts/NotoSans-Bold.ttf")),
  devanagari: readFileSync(path.join(__dirname, "../../public/fonts/NotoSansDevanagari-Regular.ttf")),
};

/** A real 2×2 PNG, made here so the test needs no fixture file. */
function tinyPng(): Uint8Array {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rows = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const NOTES: PdfNote[] = [
  {
    title: "Canara Bank locker",
    category: "Banks · Lockers",
    body: "Locker 447 at the Jayanagar branch.\nThe key is in the almirah, top shelf. बैंक लॉकर की चाबी अलमारी में है।",
    updatedAt: "2026-11-30T10:00:00.000Z",
    file: { name: "locker-receipt.png", mimeType: "image/png", bytes: tinyPng() },
  },
  {
    title: "LIC policy",
    category: "Insurance · Life",
    body: "Policy 0000-DEMO. Nominee: Anita. An account number long enough to need breaking: 12345678901234567890123456789012345678901234567890123456789012345678901234567890",
    updatedAt: "2026-11-01T10:00:00.000Z",
    file: { name: "policy.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", bytes: new Uint8Array([80, 75, 3, 4, 1, 2, 3]) },
  },
];

function pdftotext(bytes: Uint8Array, password?: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "legacrypt-pdf-"));
  try {
    const file = path.join(dir, "copy.pdf");
    writeFileSync(file, bytes);
    return execFileSync("pdftotext", [...(password ? ["-upw", password] : []), file, "-"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const hasPdftotext = (() => {
  try {
    execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("the handover code (lib/handover/code.ts)", () => {
  test("is the same from the same three pieces, and 16 typeable characters", async () => {
    const [s, w, b] = [newPiece(), newPiece(), newPiece()];
    const code = await deriveHandoverCode(s, w, b);
    assert.match(code, /^[0-9A-HJKMNP-TV-Z]{16}$/);
    assert.equal(await deriveHandoverCode(s, w, b), code);
    assert.equal(groupCode(code).split(" ").length, 4);
  });

  test("a wrong piece gives a different code, and a missing one gives none", async () => {
    const [s, w, b] = [newPiece(), newPiece(), newPiece()];
    const code = await deriveHandoverCode(s, w, b);
    assert.notEqual(await deriveHandoverCode(s, newPiece(), b), code, "wrong Witness piece");
    assert.notEqual(await deriveHandoverCode(s, w, newPiece()), code, "wrong Beneficiary piece");
    assert.notEqual(await deriveHandoverCode(newPiece(), w, b), code, "wrong server piece");
    // The pieces are not interchangeable.
    assert.notEqual(await deriveHandoverCode(s, b, w), code, "pieces swapped");
    await assert.rejects(deriveHandoverCode(s, "", b), /witness piece is missing/);
    await assert.rejects(deriveHandoverCode("", w, b), /server piece is missing/);
    await assert.rejects(deriveHandoverCode(s, w, "XYZ"), /beneficiary piece is missing/);
  });

  test("a piece's hash depends on its role, so one role's piece never passes as the other's", async () => {
    const piece = newPiece();
    assert.ok(isPiece(piece));
    assert.notEqual(await pieceHash("witness", piece), await pieceHash("beneficiary", piece));
    assert.match(await pieceHash("witness", piece), /^[0-9a-f]{64}$/);
  });
});

describe("the family PDF (lib/handover/pdf.ts)", () => {
  test("opens with the code made from the three pieces, and with nothing else", async () => {
    const [s, w, b] = [newPiece(), newPiece(), newPiece()];
    const code = await deriveHandoverCode(s, w, b);
    const [pdf] = await buildFamilyPdfs({ lang: "en", ownerName: "Ramesh", beneficiaryName: "Anita", notes: NOTES, code, fonts: FONTS });

    const opened = await PDFDocument.load(pdf, { password: code });
    assert.ok(opened.getPageCount() >= 1);

    const wrong = await deriveHandoverCode(s, newPiece(), b);
    await assert.rejects(PDFDocument.load(pdf, { password: wrong }));
    await assert.rejects(PDFDocument.load(pdf, { password: "" }));
  });

  test("the bytes are encrypted: no note text can be read without the code", async () => {
    const code = await deriveHandoverCode(newPiece(), newPiece(), newPiece());
    const [pdf] = await buildFamilyPdfs({ lang: "en", ownerName: "Ramesh", beneficiaryName: "Anita", notes: NOTES, code, fonts: FONTS });
    const raw = Buffer.from(pdf).toString("latin1");
    assert.match(raw, /\/Encrypt\s+\d+\s+\d+\s+R/);
    assert.match(raw, /\/V 5/);
    // Every way a string can be written in a PDF: plain, hex, and UTF-16 hex.
    const rawUpper = raw.toUpperCase();
    for (const secret of ["Jayanagar", "almirah", "0000-DEMO", "Anita", "Ramesh", "Canara", "LIC policy", "policy.docx", "locker-receipt"]) {
      assert.ok(!raw.includes(secret), `${secret} in plain text`);
      assert.ok(!rawUpper.includes(Buffer.from(secret).toString("hex").toUpperCase()), `${secret} as hex`);
      assert.ok(!rawUpper.includes(Buffer.from(secret, "utf16le").swap16().toString("hex").toUpperCase()), `${secret} as UTF-16`);
    }
  });

  test("a reader with the code sees every note, in Hindi and English, and the attached file", { skip: !hasPdftotext && "pdftotext is not installed" }, async () => {
    const code = await deriveHandoverCode(newPiece(), newPiece(), newPiece());
    const [pdf] = await buildFamilyPdfs({ lang: "en", ownerName: "Ramesh", beneficiaryName: "Anita", notes: NOTES, code, fonts: FONTS });
    assert.throws(() => pdftotext(pdf), "opened without the code");
    const text = pdftotext(pdf, code);
    for (const expected of ["Notes from Ramesh", "For Anita", "Canara Bank locker", "Locker 447", "चाबी", "LIC policy", "Attached: policy.docx", "“File 1.docx”"]) {
      assert.ok(text.includes(expected), `missing "${expected}" in:\n${text}`);
    }
    // The file itself is inside, whole.
    const loaded = await PDFDocument.load(pdf, { password: code });
    const files = loaded.getAttachments();
    assert.equal(files.length, 1);
    assert.deepEqual([...files[0].data], [80, 75, 3, 4, 1, 2, 3]);
  });

  test("an attachment is listed under a neutral name that keeps its type", () => {
    assert.equal(attachmentName(1, "Canara locker 447.PNG"), "File 1.png");
    assert.equal(attachmentName(2, "no-extension"), "File 2");
    assert.equal(attachmentName(3, "weird.name.with/slash.tar.gz"), "File 3.gz");
  });

  test("files too large for one email are split across several PDFs, each locked with the same code", async () => {
    const big = (name: string): PdfNote => ({
      title: name,
      category: "Property",
      body: "",
      updatedAt: "2026-11-01T00:00:00.000Z",
      file: { name: `${name}.bin`, mimeType: "application/octet-stream", bytes: new Uint8Array(600_000) },
    });
    const notes = [big("one"), big("two"), big("three")];
    assert.equal(splitIntoParts(notes, 1_000_000).length, 3);

    const code = await deriveHandoverCode(newPiece(), newPiece(), newPiece());
    const parts = await buildFamilyPdfs({ lang: "en", ownerName: "Ramesh", beneficiaryName: "Anita", notes, code, fonts: FONTS, maxPartBytes: 1_300_000 });
    assert.equal(parts.length, 2);
    for (const part of parts) await PDFDocument.load(part, { password: code });
  });
});
