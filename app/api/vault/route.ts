import { NextResponse } from "next/server";
import { isResponse, requireSession, whenSaved } from "@/lib/auth/http";
import { refuseIfReadOnly } from "@/lib/billing/access";
import { VaultItemRecord } from "@/lib/state/mockDatabase";

// GET /api/vault - Retrieve all zero-knowledge encrypted note records
export async function GET(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  const db = caller.vault;
  const items = db.getVaultItems();
  return NextResponse.json({
    success: true,
    count: items.length,
    items,
  });
}

/**
 * POST /api/vault - Store or replace an encrypted note.
 *
 * Everything about a note that says what it is about arrives encrypted on
 * the device: the body (`ciphertextHex`/`ivHex`) and the title
 * (`titleCiphertextHex`/`titleIvHex`). A plaintext `title` is refused, so a
 * client bug cannot quietly put one back on the server.
 *
 * An `id` that already exists is treated as an edit: the record is patched in
 * place so createdAt and the original id survive, and a plaintext title left
 * from before titles were encrypted is dropped. An unknown or absent id
 * creates a new note.
 *
 * The one route a lapsed plan closes (lib/billing/access.ts).
 */
export async function POST(req: Request) {
  return whenSaved(req, save);
}

async function save(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  const refused = refuseIfReadOnly(caller.user.id);
  if (refused) return refused;
  const db = caller.vault;
  try {
    const body = await req.json();
    const {
      id,
      subcategoryId,
      mimeType,
      ciphertextHex,
      ivHex,
      titleCiphertextHex,
      titleIvHex,
      assignedBeneficiaryIds,
    } = body;

    if ("title" in body) {
      return NextResponse.json(
        { success: false, error: "Titles are encrypted on the device. Send titleCiphertextHex and titleIvHex." },
        { status: 400 }
      );
    }

    if (!ciphertextHex || !ivHex || !titleCiphertextHex || !titleIvHex) {
      return NextResponse.json(
        { success: false, error: "Missing required ciphertext payload parameters." },
        { status: 400 }
      );
    }

    if (!subcategoryId) {
      return NextResponse.json(
        { success: false, error: "Missing subcategoryId." },
        { status: 400 }
      );
    }

    if (id && db.getVaultItem(id)) {
      const updated = db.updateVaultItem(id, {
        subcategoryId,
        mimeType: mimeType || "text/plain",
        ciphertextHex,
        ivHex,
        titleCiphertextHex,
        titleIvHex,
        ...(assignedBeneficiaryIds ? { assignedBeneficiaryIds } : {}),
      });

      return NextResponse.json({
        success: true,
        item: updated,
        message: "Encrypted ciphertext blob replaced successfully.",
      });
    }

    const now = new Date().toISOString();
    const itemRecord: VaultItemRecord = {
      id: id || `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      subcategoryId,
      mimeType: mimeType || "text/plain",
      ciphertextHex,
      ivHex,
      titleCiphertextHex,
      titleIvHex,
      createdAt: now,
      updatedAt: now,
      assignedBeneficiaryIds: assignedBeneficiaryIds || [],
    };

    db.addVaultItem(itemRecord);

    return NextResponse.json({
      success: true,
      item: itemRecord,
      message: "Encrypted ciphertext blob saved successfully.",
    });
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Internal Server Error";
    return NextResponse.json({ success: false, error: errorMessage }, { status: 500 });
  }
}

// DELETE /api/vault?id=xyz - Delete an encrypted note record
export async function DELETE(req: Request) {
  return whenSaved(req, remove);
}

async function remove(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  const db = caller.vault;
  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");

  if (!id) {
    return NextResponse.json({ success: false, error: "Missing item ID parameter." }, { status: 400 });
  }

  const deleted = db.deleteVaultItem(id);
  return NextResponse.json({ success: deleted });
}
