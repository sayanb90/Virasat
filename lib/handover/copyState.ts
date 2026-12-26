/**
 * legaCrypt - Does a Beneficiary's family copy hold their notes as they are now?
 *
 * Asked in two places that must agree: on the Owner's phone, to decide what
 * to make again, and on the server, to tell the Owner and to decide what a
 * release can send. The server knows which notes a copy holds and when each
 * was last changed, never what is in them.
 */

export type CopyState =
  /** There are no notes for them, so there is nothing to make. */
  | "none-needed"
  /** There are notes for them and no copy at all. */
  | "missing"
  /** A copy made from older notes, or with an older handover code. */
  | "outdated"
  /** Up to date, except for a file or a note that could not be put in it. */
  | "incomplete"
  | "current";

/** What keeps the notes from reaching the family, or all of the notes from reaching all of them. */
export type Missing = "code" | "witness" | "beneficiary" | "copy";

interface NoteFacts {
  id: string;
  updatedAt: string;
  assignedBeneficiaryIds: string[];
}

export interface CopyFacts {
  handoverVersion: number;
  noteIds: string[];
  notesUpdatedAt: string | null;
  /** Notes in the copy without their file, or without their words. */
  leftOut?: string[];
}

/** The notes a Beneficiary receives: those addressed to them, and those addressed to nobody. */
export function notesFor<T extends NoteFacts>(beneficiary: { id: string }, notes: T[]): T[] {
  return notes.filter((n) => n.assignedBeneficiaryIds.length === 0 || n.assignedBeneficiaryIds.includes(beneficiary.id));
}

/** When the newest change among these notes was made. */
export function newest(notes: Array<Pick<NoteFacts, "updatedAt">>): string | null {
  return notes.reduce<string | null>((max, n) => (!max || n.updatedAt > max ? n.updatedAt : max), null);
}

/** True when the copy already holds exactly these notes, as they are now, under this code. */
export function isUpToDate(copy: CopyFacts | undefined, notes: NoteFacts[], version: number | undefined): boolean {
  if (!copy || copy.handoverVersion !== version) return false;
  const ids = new Set(notes.map((n) => n.id));
  return copy.noteIds.length === ids.size && copy.noteIds.every((id) => ids.has(id)) && copy.notesUpdatedAt === newest(notes);
}

/** `notes`: the ones for this Beneficiary (notesFor). `version`: the handover code in use. */
export function copyStateOf(copy: CopyFacts | undefined, notes: NoteFacts[], version: number | undefined): CopyState {
  if (notes.length === 0) return "none-needed";
  if (!copy) return "missing";
  if (!isUpToDate(copy, notes, version)) return "outdated";
  return copy.leftOut?.length ? "incomplete" : "current";
}
