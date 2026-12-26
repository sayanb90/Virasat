/**
 * legaCrypt - Making the handover code, on the Owner's phone.
 *
 * The phone makes the three pieces and the code (lib/handover/code.ts),
 * gives the server only its own piece and hashes of the other two, and
 * keeps the code and both holder pieces in a sealed copy that only the
 * Owner's vault key opens. The server stores that copy and cannot read it.
 */

import { decryptPayloadToString, encryptPayload } from "../crypto/aes-gcm";
import type { OlderCode } from "../state/mockDatabase";
import { deriveHandoverCode, isPiece, newPiece, openOlderCode, pieceHash, sealOlderCode } from "./code";

/** What only the Owner's phone ever sees whole. */
export interface HandoverSecrets {
  version: number;
  code: string;
  witnessPiece: string;
  beneficiaryPiece: string;
}

/** The body of `PUT /api/handover`. */
export interface HandoverUpload {
  serverPiece: string;
  witnessPieceHash: string;
  beneficiaryPieceHash: string;
  sealed: { ciphertextHex: string; ivHex: string };
  /** The code this one replaces, encrypted with this one. */
  previous?: OlderCode;
}

/**
 * A new code. The server piece leaves the phone; nothing else does unsealed.
 *
 * `replaces`: the code in use until now. The family copies on the server are
 * locked with it until the phone has made each again, so it travels along,
 * encrypted with the new code. Whoever may open the new copies could already
 * have opened the old ones; nobody else learns anything.
 */
export async function makeHandover(
  vaultKey: CryptoKey,
  replaces?: Pick<HandoverSecrets, "version" | "code">
): Promise<{ upload: HandoverUpload; secrets: Omit<HandoverSecrets, "version"> }> {
  const serverPiece = newPiece();
  const witnessPiece = newPiece();
  const beneficiaryPiece = newPiece();
  const code = await deriveHandoverCode(serverPiece, witnessPiece, beneficiaryPiece);
  const sealed = await encryptPayload(JSON.stringify({ code, witnessPiece, beneficiaryPiece }), vaultKey);
  const old = replaces && (await sealOlderCode(replaces.code, code));
  return {
    upload: {
      serverPiece,
      witnessPieceHash: await pieceHash("witness", witnessPiece),
      beneficiaryPieceHash: await pieceHash("beneficiary", beneficiaryPiece),
      sealed: { ciphertextHex: sealed.ciphertextHex, ivHex: sealed.ivHex },
      ...(old ? { previous: { version: replaces.version, ...old } } : {}),
    },
    secrets: { code, witnessPiece, beneficiaryPiece },
  };
}

/** Opens the sealed copy the server holds. Throws if it is not this Owner's. */
export async function openHandover(
  sealed: { ciphertextHex: string; ivHex: string },
  version: number,
  vaultKey: CryptoKey
): Promise<HandoverSecrets> {
  const raw = JSON.parse(await decryptPayloadToString(sealed.ciphertextHex, sealed.ivHex, vaultKey)) as Partial<HandoverSecrets>;
  if (typeof raw.code !== "string" || !isPiece(raw.witnessPiece) || !isPiece(raw.beneficiaryPiece)) {
    throw new Error("The handover code on the server is damaged.");
  }
  return { version, code: raw.code, witnessPiece: raw.witnessPiece, beneficiaryPiece: raw.beneficiaryPiece };
}

/**
 * Every code a stored copy can be locked with, by version: the one in use,
 * and the older ones that open from it one after the other. A link that does
 * not open ends the chain; what is before it is lost.
 */
export async function codesByVersion(code: string, version: number, older: OlderCode[] = []): Promise<Map<number, string>> {
  const codes = new Map([[version, code]]);
  for (const link of [...older].sort((a, b) => b.version - a.version)) {
    const next = codes.get(link.version + 1);
    if (!next) break;
    try {
      codes.set(link.version, await openOlderCode(link, next));
    } catch {
      break;
    }
  }
  return codes;
}
