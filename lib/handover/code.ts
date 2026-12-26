/**
 * legaCrypt - The handover code (the Authentication design page (Notion) §7).
 *
 * One code per Owner opens every Beneficiary's PDF. It is never stored
 * whole. The Owner's phone makes three random pieces, one per role:
 *
 *   handover_code = KDF( server_piece ‖ witness_piece ‖ beneficiary_piece )
 *
 *   server       held by legaCrypt, released only when the release rule is met
 *   witness      in the email the Owner sent each Witness (the same piece)
 *   beneficiary  in the email the Owner sent each Beneficiary (the same piece)
 *
 * So no single party, legaCrypt included, can derive the code, and neither can
 * the Witnesses together or the Beneficiaries together.
 *
 * Runs unchanged on the phone (to build the PDFs) and on the server (to send
 * the code at release), so it uses only Web Crypto.
 */

export type HolderRole = "witness" | "beneficiary";

/** 16 random bytes, as 32 lowercase hex characters. */
export const PIECE_HEX_LENGTH = 32;

/** The code as the Beneficiary types it: 16 characters, no spaces. */
export const CODE_LENGTH = 16;

/** Crockford's base32: no I, L, O or U, so nothing reads as another letter. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const SALT = new TextEncoder().encode("legacrypt/handover/v1");
const INFO = new TextEncoder().encode("pdf-password");

function subtle(): SubtleCrypto {
  return globalThis.crypto.subtle;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function isPiece(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
}

/** A new random piece. */
export function newPiece(): string {
  return toHex(globalThis.crypto.getRandomValues(new Uint8Array(PIECE_HEX_LENGTH / 2)));
}

/**
 * What legaCrypt stores to recognise a piece without holding it. The role is
 * part of the input, so a Witness piece can never pass as a Beneficiary's.
 */
export async function pieceHash(role: HolderRole, piece: string): Promise<string> {
  const data = new TextEncoder().encode(`legacrypt/handover/piece/v1:${role}:${piece}`);
  return toHex(new Uint8Array(await subtle().digest("SHA-256", data)));
}

/** 80 bits as 16 Crockford base32 characters. */
function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

/**
 * The handover code. Throws unless all three pieces are present and well
 * formed: a missing piece must never quietly produce a code that opens
 * nothing.
 */
export async function deriveHandoverCode(server: string, witness: string, beneficiary: string): Promise<string> {
  for (const [name, piece] of [
    ["server", server],
    ["witness", witness],
    ["beneficiary", beneficiary],
  ] as const) {
    if (!isPiece(piece)) throw new Error(`The ${name} piece is missing or malformed.`);
  }
  const ikm = fromHex(server + witness + beneficiary);
  const key = await subtle().importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt: SALT, info: INFO }, key, 80);
  return base32(new Uint8Array(bits));
}

/** The key an older code is encrypted with, made from the code that replaced it. */
async function keyFromCode(code: string): Promise<CryptoKey> {
  const base = await subtle().importKey("raw", new TextEncoder().encode(code), "HKDF", false, ["deriveKey"]);
  const info = new TextEncoder().encode("older-code");
  return subtle().deriveKey({ name: "HKDF", hash: "SHA-256", salt: SALT, info }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** A code that is being replaced, encrypted with the one that replaces it (./setup.ts says why). */
export async function sealOlderCode(older: string, newer: string): Promise<{ ciphertextHex: string; ivHex: string }> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const sealed = await subtle().encrypt({ name: "AES-GCM", iv }, await keyFromCode(newer), new TextEncoder().encode(older));
  return { ciphertextHex: toHex(new Uint8Array(sealed)), ivHex: toHex(iv) };
}

/** Throws when `newer` is not the code it was encrypted with. */
export async function openOlderCode(sealed: { ciphertextHex: string; ivHex: string }, newer: string): Promise<string> {
  const iv = fromHex(sealed.ivHex);
  return new TextDecoder().decode(await subtle().decrypt({ name: "AES-GCM", iv }, await keyFromCode(newer), fromHex(sealed.ciphertextHex)));
}

/** "ABCDEFGHJKMNPQRS" → "ABCD EFGH JKMN PQRS", for reading aloud and copying by eye. */
export function groupCode(code: string): string {
  return code.match(/.{1,4}/g)?.join(" ") ?? code;
}
