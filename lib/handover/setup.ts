/**
 * legaCrypt - Making the handover code, on the Owner's phone.
 *
 * The phone makes the three pieces and the code (lib/handover/code.ts),
 * gives the server only its own piece and hashes of the other two, and
 * keeps the code and both holder pieces in a sealed copy that only the
 * Owner's vault key opens. The server stores that copy and cannot read it.
 */

import { decryptPayloadToString, encryptPayload } from "../crypto/aes-gcm";
import { deriveHandoverCode, isPiece, newPiece, pieceHash } from "./code";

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
}

/** A new code. The server piece leaves the phone; nothing else does unsealed. */
export async function makeHandover(vaultKey: CryptoKey): Promise<{ upload: HandoverUpload; secrets: Omit<HandoverSecrets, "version"> }> {
  const serverPiece = newPiece();
  const witnessPiece = newPiece();
  const beneficiaryPiece = newPiece();
  const code = await deriveHandoverCode(serverPiece, witnessPiece, beneficiaryPiece);
  const sealed = await encryptPayload(JSON.stringify({ code, witnessPiece, beneficiaryPiece }), vaultKey);
  return {
    upload: {
      serverPiece,
      witnessPieceHash: await pieceHash("witness", witnessPiece),
      beneficiaryPieceHash: await pieceHash("beneficiary", beneficiaryPiece),
      sealed: { ciphertextHex: sealed.ciphertextHex, ivHex: sealed.ivHex },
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
