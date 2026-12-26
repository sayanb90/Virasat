/**
 * legaCrypt - The holders' pieces, sealed while a release waits (server only).
 *
 * legaCrypt's own piece is stored readable, and opens nothing by itself.
 * During a release a Witness's and a Beneficiary's piece join it, and the
 * three together make the code. So those two are encrypted from the moment
 * they arrive, with a key that is in the server's settings and never in the
 * database: a stolen database, or a stolen backup of it, opens no PDF.
 *
 * What this does not do: whoever controls the running server has the
 * database and the key, and can open the PDFs while a release is under way.
 * It has to be so for the server to send the code when the 21 days are over.
 * Before a release nobody at legaCrypt can: two of the three pieces are only
 * in the emails the Owner sent.
 *
 * legaCrypt's own piece is not sealed, on purpose. The holders can send
 * theirs again if this key is lost (./release.ts, askAgain); nobody could
 * send ours, and the family would never get the notes.
 *
 * Settings:
 *   HANDOVER_PIECE_KEY       64 hex characters: openssl rand -hex 32
 *   HANDOVER_PIECE_KEY_OLD   optional: earlier keys, separated by commas.
 *                            To change the key, move the old one here for six
 *                            months. A release usually ends well before that;
 *                            for one that is still open, the holders are asked
 *                            to confirm again
 */

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import type { HolderRole } from "./code";

type Env = Record<string, string | undefined>;

/** For development and the tests. Anyone can read it here, so production never accepts it. */
const DEVELOPMENT_KEY = "00".repeat(31) + "01";

const KEY = /^[0-9a-f]{64}$/;
const PREFIX = "sealed1";

const older = (env: Env) => (env.HANDOVER_PIECE_KEY_OLD ?? "").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);

/** Why this server must not start in production as configured, or null. */
export function productionPieceKeyProblem(env: Env = process.env): string | null {
  if (env.NODE_ENV !== "production") return null;
  const key = env.HANDOVER_PIECE_KEY?.trim().toLowerCase();
  const make = "Make one with `openssl rand -hex 32` and keep a copy off the server, away from the backups (docs/deploy.md §3).";
  if (!key) return `HANDOVER_PIECE_KEY is not set. It protects what Witnesses and Beneficiaries send us during a release. ${make}`;
  if (!KEY.test(key) || key === DEVELOPMENT_KEY) return `HANDOVER_PIECE_KEY must be 64 random hex characters. ${make}`;
  if (older(env).some((k) => !KEY.test(k))) return "HANDOVER_PIECE_KEY_OLD must be earlier keys, 64 hex characters each, separated by commas.";
  return null;
}

/** Every key this server may use, the one for new pieces first. */
function keys(env: Env): string[] {
  const problem = productionPieceKeyProblem(env);
  if (problem) throw new Error(problem);
  return [env.HANDOVER_PIECE_KEY?.trim().toLowerCase() || DEVELOPMENT_KEY, ...older(env)];
}

/** A short name for a key, stored with what it sealed. It says nothing about the key. */
const idOf = (key: string) => createHash("sha256").update(`legacrypt/piece-key-id:${key}`).digest("hex").slice(0, 12);

/** The key in use, by name: it changes when the key does. */
export const pieceKeyId = (env: Env = process.env): string => idOf(keys(env)[0]);

/** Ties a sealed piece to its release and its side, so it opens nowhere else. */
const context = (releaseId: string, role: HolderRole) => Buffer.from(`legacrypt/release-piece/v1:${releaseId}:${role}`);

export const isSealed = (value: string): boolean => value.startsWith(`${PREFIX}.`);

export function sealPiece(piece: string, releaseId: string, role: HolderRole, env: Env = process.env): string {
  const key = keys(env)[0];
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
  cipher.setAAD(context(releaseId, role));
  const body = Buffer.concat([cipher.update(piece, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return [PREFIX, idOf(key), iv.toString("base64url"), body.toString("base64url")].join(".");
}

/** The piece, or null when no key here opens it. A piece stored before they were sealed comes back as it is. */
export function openPiece(stored: string, releaseId: string, role: HolderRole, env: Env = process.env): string | null {
  if (!isSealed(stored)) return stored || null;
  const [, id, iv, body] = stored.split(".");
  const key = keys(env).find((k) => idOf(k) === id);
  if (!key || !iv || !body) return null;
  try {
    const bytes = Buffer.from(body, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "hex"), Buffer.from(iv, "base64url"), { authTagLength: 16 });
    decipher.setAAD(context(releaseId, role));
    decipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([decipher.update(bytes.subarray(0, -16)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/**
 * The Owner's "I am here" link carries this. Made again from the key for each
 * warning rather than stored, so a stolen database cannot stop a release. The
 * store keeps its hash: a link already in the Owner's inbox works whatever
 * happens to the key.
 */
export function stopTokenFor(releaseId: string, env: Env = process.env): string {
  return createHmac("sha256", Buffer.from(keys(env)[0], "hex")).update(`legacrypt/stop/v1:${releaseId}`).digest("base64url");
}

export const stopTokenHash = (token: string): string => createHash("sha256").update(token).digest("hex");
