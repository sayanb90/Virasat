/**
 * Known answers for every key-derivation label.
 *
 * The labels ("legacrypt/auth/v1" and the rest) are part of the stored data:
 * change one, and every account, Recovery Kit, PIN copy and handover code made
 * before the change stops opening, with no error to say why. The other tests
 * only check that a derivation agrees with itself, so they pass whatever the
 * label is. These do not.
 *
 * The expected values were computed once, outside this code base, with
 * Python's `cryptography` package (HKDF-SHA-256, PBKDF2-HMAC-SHA-256,
 * AES-256-GCM) from the inputs below. They are not the output of the code
 * under test. Changing a label on purpose means recomputing them the same way.
 */

// The browser crypto helpers reach for window.crypto.
const g = globalThis as { window?: unknown };
if (!g.window) g.window = globalThis;

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { deriveAccountKeys, deriveRecoveryKeys, derivePinKey } from "@/lib/crypto/keys";
import { deriveHandoverCode, pieceHash } from "@/lib/handover/code";

const IV = new Uint8Array(12).map((_, i) => i);
const PLAINTEXT = new TextEncoder().encode("legacrypt known answer");

/** A non-extractable key can only be compared by what it does: seal a fixed message. */
async function seal(key: CryptoKey): Promise<string> {
  const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv: IV }, key, PLAINTEXT));
  return Array.from(ct, (b) => b.toString(16).padStart(2, "0")).join("");
}

describe("key-derivation labels, against values computed outside the code", () => {
  test("sign-in: the login proof and the key that wraps K_vault", async () => {
    const keys = await deriveAccountKeys("correct horse battery staple", {
      algorithm: "pbkdf2-sha256",
      saltHex: "000102030405060708090a0b0c0d0e0f",
      iterations: 1000,
    });
    assert.equal(keys.authKeyHex, "bb99be8cc58904599471d52af8d051426f0161a1d516043dcaf5650e6c95e685");
    assert.equal(
      await seal(keys.wrapKey),
      "a471fe76c0019566d6f67efb3fa774e8344369e73cb48b75abdd53d34896f92bf7c274d00dca",
    );
  });

  test("Recovery Kit: the verifier and the wrapping key", async () => {
    const keys = await deriveRecoveryKeys("0123456789ABCDEFGHJK");
    assert.equal(keys.verifierHex, "b43eb4d8343da723075e6642d149638c036108ba93af35e216f50de3f200706c");
    assert.equal(
      await seal(keys.wrapKey),
      "21fffa80d1d6ca811c12b8da1eea3628591f8f0791d2e223adb69f526ba9a826cc7bad170124",
    );
  });

  test("PIN: the key made from the phone's secret and the server's share", async () => {
    const key = await derivePinKey(
      "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
      "ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100",
    );
    assert.equal(
      await seal(key),
      "9eb80182ca01cb8c3708d58f26289fffc7a3c50af4220e0bce2a233da97f957e89705230f8a6",
    );
  });

  test("handover: the code and the hashes the server keeps for the other two pieces", async () => {
    const a = "000102030405060708090a0b0c0d0e0f";
    const b = "101112131415161718191a1b1c1d1e1f";
    const c = "202122232425262728292a2b2c2d2e2f";
    assert.equal(await deriveHandoverCode(a, b, c), "89MV9DVQSVGT93CZ");
    assert.equal(
      await pieceHash("witness", a),
      "fce1af2d45cca932465ea86a931d63152c8ecc6d587c1a3c04f3da04c6272cef",
    );
    assert.equal(
      await pieceHash("beneficiary", a),
      "8f0d14de0ebd5e889297987ceaf57c67b2d63f31317472928958d9444b4af6f9",
    );
  });
});
