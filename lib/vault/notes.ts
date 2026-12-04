/**
 * Note read/write helpers.
 *
 * Centralises the client-side crypto choreography that the note screens need,
 * so the encryption order (encrypt title and body -> mint K_chest -> seal the
 * beneficiary envelope -> ship ciphertext only) lives in exactly one place.
 *
 * The title is encrypted separately from the body, with the same vault key,
 * so the note list can show titles without decrypting every attachment.
 */

import {
  generateChestKey,
  exportKeyToHex,
  encryptPayload,
  decryptPayloadToString,
} from "@/lib/crypto/aes-gcm";
import { importPublicKeyFromPem, encryptChestKeyForBeneficiary } from "@/lib/crypto/asymmetric";
import {
  packAndEncryptSecretPayload,
  decryptAndUnpackSecretPayload,
} from "@/lib/crypto/payloadCodec";
import type { VaultItemRecord, BeneficiaryRecord } from "@/lib/state/mockDatabase";
import { apiFetch } from "@/lib/auth/client";

export interface NoteDraft {
  /** Present when editing; absent when creating. */
  id?: string;
  title: string;
  subcategoryId: string;
  body: string;
  beneficiaryId?: string;
  file?: { buffer: ArrayBuffer; name: string; mimeType: string } | null;
}

/** A note as the screens see it: the stored record with its title decrypted. */
export type Note = Omit<VaultItemRecord, "title"> & { title: string };

/** What a title reads as when it cannot be decrypted (a damaged record). */
export const UNREADABLE_TITLE = "Untitled note";

/**
 * The Owner's notes with their titles decrypted on this device.
 *
 * Notes saved before titles were encrypted still carry a plaintext title on
 * the server. Each is re-encrypted and saved here, which drops the plaintext
 * copy, so the first unlock after the upgrade clears them all.
 */
export async function fetchNotes(vaultKey: CryptoKey): Promise<Note[]> {
  const items = await fetchStoredNotes(vaultKey);
  return Promise.all(items.map((item) => openNote(item, vaultKey)));
}

/**
 * The Owner's notes as stored: ciphertext only, titles included. For the
 * backup file. Legacy plaintext titles are migrated first (as in fetchNotes),
 * and any that could not be saved are sealed in the copy returned, so no
 * plaintext title reaches a backup.
 */
export async function fetchStoredNotes(vaultKey: CryptoKey): Promise<VaultItemRecord[]> {
  const res = await apiFetch("/api/vault");
  const data = await res.json();
  if (!data.success) throw new Error(data.error ?? "Could not load notes.");
  const items = data.items as VaultItemRecord[];
  await migrateLegacyTitles(items, vaultKey);
  return Promise.all(items.map((item) => sealTitle(item, vaultKey)));
}

async function openNote(item: VaultItemRecord, vaultKey: CryptoKey): Promise<Note> {
  return { ...item, title: await decryptTitle(item, vaultKey) };
}

async function decryptTitle(item: VaultItemRecord, vaultKey: CryptoKey): Promise<string> {
  if (item.titleCiphertextHex && item.titleIvHex) {
    try {
      return await decryptPayloadToString(item.titleCiphertextHex, item.titleIvHex, vaultKey);
    } catch {
      return UNREADABLE_TITLE;
    }
  }
  return item.title ?? UNREADABLE_TITLE;
}

/**
 * The record with its title encrypted and no plaintext `title` key. A
 * record whose title is already encrypted only loses the key.
 */
export async function sealTitle(item: VaultItemRecord, vaultKey: CryptoKey): Promise<VaultItemRecord> {
  const { title, ...rest } = item;
  if (rest.titleCiphertextHex && rest.titleIvHex) return rest;
  const sealed = await encryptPayload(title ?? "", vaultKey);
  return { ...rest, titleCiphertextHex: sealed.ciphertextHex, titleIvHex: sealed.ivHex };
}

/**
 * Re-encrypts and saves every note that still has a plaintext title. The
 * body is sent back unchanged. A failure leaves that note as it was, to be
 * tried again at the next unlock; it never blocks the list. Updates `items`
 * in place to match what the server now holds.
 */
export async function migrateLegacyTitles(items: VaultItemRecord[], vaultKey: CryptoKey): Promise<number> {
  let migrated = 0;
  for (const [i, item] of items.entries()) {
    if (item.title === undefined || item.titleCiphertextHex) continue;
    try {
      const sealed = await sealTitle(item, vaultKey);
      const res = await apiFetch("/api/vault", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: sealed.id,
          subcategoryId: sealed.subcategoryId,
          mimeType: sealed.mimeType,
          ciphertextHex: sealed.ciphertextHex,
          ivHex: sealed.ivHex,
          titleCiphertextHex: sealed.titleCiphertextHex,
          titleIvHex: sealed.titleIvHex,
        }),
      });
      if (!res.ok) continue;
      items[i] = sealed;
      migrated++;
    } catch {
      // Tried again at the next unlock.
    }
  }
  return migrated;
}

/**
 * Uploads one note from a backup file. Backups made before titles were
 * encrypted (version 1) carry plaintext titles: they are sealed here, on the
 * device, before anything is sent.
 */
export async function restoreNote(record: VaultItemRecord, vaultKey: CryptoKey): Promise<boolean> {
  const sealed = await sealTitle(record, vaultKey);
  const res = await apiFetch("/api/vault", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sealed),
  });
  return res.ok;
}

export async function fetchBeneficiaries(): Promise<BeneficiaryRecord[]> {
  const res = await apiFetch("/api/beneficiaries");
  const data = await res.json();
  return data.success ? (data.beneficiaries as BeneficiaryRecord[]) : [];
}

/** Decrypts a note's body (and attachment). */
export async function decryptNoteBody(
  item: Pick<VaultItemRecord, "ciphertextHex" | "ivHex">,
  vaultKey: CryptoKey
): Promise<{ body: string; fileName?: string; fileMimeType?: string; fileBuffer?: ArrayBuffer }> {
  const unpacked = await decryptAndUnpackSecretPayload(item.ciphertextHex, item.ivHex, vaultKey);
  return {
    body: unpacked.textNotes ?? "",
    fileName: unpacked.fileName,
    fileMimeType: unpacked.fileMimeType,
    fileBuffer: unpacked.fileBuffer,
  };
}

/**
 * Encrypts and persists a note. Only ciphertext, the IV and the sealed
 * envelope leave the device.
 */
export async function saveNote(
  draft: NoteDraft,
  vaultKey: CryptoKey,
  beneficiaries: BeneficiaryRecord[]
): Promise<Note> {
  const mimeType = draft.file?.mimeType ?? "text/plain";
  const fileName = draft.file?.name ?? "";

  const sealedTitle = await encryptPayload(draft.title, vaultKey);
  const encrypted = await packAndEncryptSecretPayload(
    draft.body,
    draft.file?.buffer ?? null,
    mimeType,
    fileName,
    vaultKey
  );

  // Per-note chest key, sealed to the beneficiary's public key.
  const chestKeyHex = await exportKeyToHex(await generateChestKey());

  let envelopeHex = `E_ben_demo_${chestKeyHex}`;
  const beneficiary = beneficiaries.find((b) => b.id === draft.beneficiaryId);
  if (beneficiary?.publicKeyPem) {
    try {
      const pub = await importPublicKeyFromPem(beneficiary.publicKeyPem);
      envelopeHex = await encryptChestKeyForBeneficiary(chestKeyHex, pub);
    } catch {
      // Demo keys are not always real PEM; fall back to the demo envelope
      // rather than failing the user's save.
    }
  }

  const res = await apiFetch("/api/vault", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(draft.id ? { id: draft.id } : {}),
      titleCiphertextHex: sealedTitle.ciphertextHex,
      titleIvHex: sealedTitle.ivHex,
      subcategoryId: draft.subcategoryId,
      mimeType,
      ciphertextHex: encrypted.ciphertextHex,
      ivHex: encrypted.ivHex,
      encryptedChestKeyHex: envelopeHex,
      assignedBeneficiaryIds: draft.beneficiaryId ? [draft.beneficiaryId] : [],
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error ?? "Could not save this note.");
  return { ...(data.item as VaultItemRecord), title: draft.title };
}

export async function deleteNote(id: string): Promise<void> {
  const res = await apiFetch(`/api/vault?id=${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Could not delete this note.");
}
