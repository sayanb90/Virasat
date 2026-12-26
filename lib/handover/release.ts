/**
 * legaCrypt - Releasing an Owner's notes (the Authentication design page (Notion) §7, and the
 * Owner's decisions of 5 December 2026).
 *
 * The rule:
 *   1. A Witness confirms the death, with the button in the Owner's email
 *      and a 6-digit code sent to their address. Their piece comes with it.
 *   2. A Beneficiary does the same. The order does not matter; each side
 *      arriving first asks the other side to confirm too.
 *   3. 21 days pass, counted from the first warning to the Owner that was
 *      accepted for sending (email or phone). If none is, the release waits:
 *      nothing is delivered behind the Owner's back. The same if we learn
 *      later that our emails to them bounce and no phone took the alert: the
 *      wait is held, and all 21 days start again when a warning gets
 *      through. Throughout, the Owner
 *      is warned on every channel, and one tap ("I am here"), a check-in, or a new handover code stops it.
 *   4. The server combines the three pieces into the handover code, emails
 *      each Beneficiary their PDF and then, separately, the code, and
 *      deletes every piece.
 *
 * Two Witnesses are not enough, and neither is any number of Beneficiaries:
 * the code needs one piece of each, and legaCrypt's own.
 */

import { authStore } from "../auth/store";
import { now } from "../auth/clock";
import { checkHolderCode, notifyOwnerPhones, sendHolderCode, type Outcome } from "../auth/flows";
import { sendEmail, templateContext } from "../email";
import { alreadySent } from "../email/outbox";
import {
  confirmOtherSide,
  familyPdf,
  handoverCode,
  invitationSubject,
  releaseStopped,
  releaseWarning,
  releaseWarningKey,
} from "../email/templates";
import {
  allVaults,
  COOLING_OFF_DAYS,
  type BeneficiaryRecord,
  type HandoverRecord,
  type MockZeroKnowledgeDatabase,
  type ReleaseRecord,
  type WitnessRecord,
} from "../state/mockDatabase";
import { languageFor } from "../i18n/languages";
import { text } from "../i18n/translate";
import { requestPersist } from "../persistence/signal";
import type { StopReason } from "../state/activity";
import { applyLiveEvent } from "../billing/apply";
import { deriveHandoverCode, isPiece, pieceHash, type HolderRole } from "./code";

const DAY = 86_400_000;

/** Days into the 21 when the Owner is warned again, the last two days running. */
export const WARNING_DAYS = [0, 7, 14, 18, 20] as const;

interface Owner {
  userId: string;
  /** The same, by the name templateContext reads it from. */
  id: string;
  name: string;
  email: string;
  language?: string;
}

interface Found {
  owner: Owner;
  vault: MockZeroKnowledgeDatabase;
  role: HolderRole;
  holder: WitnessRecord | BeneficiaryRecord;
}

function fail<T = never>(status: number, error: string): Outcome<T> {
  return { ok: false, status, error };
}

function ownerOf(userId: string): Owner | null {
  const user = authStore.users.get(userId);
  return user ? { userId, id: userId, name: user.name, email: user.email, language: user.language } : null;
}

/** The person whose link this is, in whichever Owner's vault names them. */
export function findByLink(linkId: unknown): Found | null {
  if (typeof linkId !== "string" || linkId.length < 16 || linkId.length > 128) return null;
  for (const { userId, vault } of allVaults()) {
    const hit = vault.holderByLink(linkId);
    if (!hit) continue;
    const owner = ownerOf(userId);
    return owner ? { owner, vault, ...hit } : null;
  }
  return null;
}

const NOT_FOUND = "This link is no longer in use. Please ask the family for the newest email.";

/** "m•••@example.com": enough to recognise your own address, not to learn someone's. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  return `${local.slice(0, 1)}•••@${domain ?? ""}`;
}

export type ReleaseState = "none" | "waiting" | "cooling_off" | "delivered";

export function stateOf(release: ReleaseRecord | null): ReleaseState {
  if (!release) return "none";
  if (release.deliveredAt) return "delivered";
  return release.coolingOffEndsAt ? "cooling_off" : "waiting";
}

/**
 * Whether a release could happen at all. It needs a code, and at least one
 * Witness and one Beneficiary who have been sent their email. If the list
 * falls below that (someone removed, a new code nobody has been sent), the
 * Owner is told on the check-in screen: their notes have no way out.
 */
export function readiness(vault: MockZeroKnowledgeDatabase): { ready: boolean; missing: Array<"code" | "witness" | "beneficiary"> } {
  const handover = vault.getHandover();
  const missing: Array<"code" | "witness" | "beneficiary"> = [];
  if (!handover || handover.rotateNeeded) missing.push("code");
  if (!vault.getWitnesses().some((w) => w.sentAt)) missing.push("witness");
  if (!vault.getBeneficiaries().some((b) => b.sentAt)) missing.push("beneficiary");
  return { ready: missing.length === 0, missing };
}

/** What the handover page shows before anyone does anything. Nothing secret. */
export function holderView(linkId: unknown): Outcome<{
  ownerName: string;
  role: HolderRole;
  name: string;
  emailHint: string;
  state: ReleaseState;
  confirmed: boolean;
}> {
  const found = findByLink(linkId);
  if (!found) return fail(404, NOT_FOUND);
  const release = found.vault.getRelease();
  return {
    ok: true,
    data: {
      ownerName: found.owner.name,
      role: found.role,
      name: found.holder.name,
      emailHint: maskEmail(found.holder.email),
      state: stateOf(release),
      confirmed: release?.[found.role]?.holderId === found.holder.id,
    },
  };
}

/** Sends the 6-digit code to the address the Owner gave for this person. */
export async function requestHolderCode(linkId: unknown): Promise<Outcome<{ sentTo: string }>> {
  const found = findByLink(linkId);
  if (!found) return fail(404, NOT_FOUND);
  await sendHolderCode(found.holder.email, found.owner, { role: found.role, id: found.holder.id });
  return { ok: true, data: { sentTo: maskEmail(found.holder.email) } };
}

async function pieceMatches(found: Found, piece: unknown): Promise<boolean> {
  const handover = found.vault.getHandover();
  if (!handover || !isPiece(piece)) return false;
  const expected = found.role === "witness" ? handover.witnessPieceHash : handover.beneficiaryPieceHash;
  return (await pieceHash(found.role, piece)) === expected;
}

/**
 * "Check it still works": the page hashes the piece on the person's own
 * device and sends only the hash. They prove they still have the email
 * without revealing what is in it.
 */
export async function checkHolder(linkId: unknown, hash: unknown): Promise<Outcome<{ checked: true }>> {
  const found = findByLink(linkId);
  if (!found) return fail(404, NOT_FOUND);
  const handover = found.vault.getHandover();
  const expected = found.role === "witness" ? handover?.witnessPieceHash : handover?.beneficiaryPieceHash;
  if (!expected || hash !== expected) {
    return fail(409, "This is not the newest email. Please ask for it to be sent again.");
  }
  found.vault.markHolder(found.holder.id, "checkedAt");
  requestPersist();
  return { ok: true, data: { checked: true } };
}

/**
 * A Witness or a Beneficiary tells us the Owner has passed away. Needs the
 * code we emailed them, and the piece from the Owner's email to them.
 */
export async function confirmDeath(
  linkId: unknown,
  code: unknown,
  piece: unknown,
  at: Date = now()
): Promise<Outcome<{ state: ReleaseState; deliverOn?: string }>> {
  const found = findByLink(linkId);
  if (!found) return fail(404, NOT_FOUND);
  const { vault, owner, role, holder } = found;

  const before = vault.getRelease();
  if (before?.deliveredAt) return fail(409, "The notes have already been sent to the family.");
  if (!vault.getHandover()?.serverPiece) {
    return fail(409, "This was never fully set up, so we cannot go on from this link.");
  }

  const checked = checkHolderCode(holder.email, code);
  if (!checked.ok) return checked;

  if (!(await pieceMatches(found, piece))) {
    return fail(409, "This is not the newest email, so it cannot be used. Please look for a newer one.");
  }

  const release = vault.recordConfirmation(role, holder, piece as string, at);
  vault.markHolder(holder.id, "checkedAt", at);
  const firstOfRole = before?.[role] === undefined;

  if (firstOfRole) {
    const ctx = templateContext(owner);
    // Ask the other side, unless they have already confirmed.
    const other: HolderRole = role === "witness" ? "beneficiary" : "witness";
    if (!release[other]) {
      for (const person of vault.holdersOf(other)) {
        await sendEmail(
          confirmOtherSide(ctx, {
            to: person.email,
            name: person.name,
            ownerName: owner.name,
            confirmerName: holder.name,
            role: other,
            releaseId: release.id,
            holderId: person.id,
            invitation: invitationSubject(owner, person),
          })
        );
      }
    }
    await warnOwner(owner, vault, release, release.coolingOffEndsAt ? "cool-0" : "first", at);
  }
  requestPersist();
  return { ok: true, data: { state: stateOf(release), deliverOn: release.coolingOffEndsAt } };
}

/** A step's name, for its email and its alert. After a hold the steps are new messages. */
const stepName = (release: ReleaseRecord, step: string): string => (release.held ? `${step}.${release.held}` : step);

/** The first warning that names a date: the 21 days are counted from it. */
const FIRST_DATED = "cool-0";

/** Whether this is the email the Owner's 21 days are counted from. */
export function startedTheWait(vault: MockZeroKnowledgeDatabase, key: string): boolean {
  const release = vault.getRelease();
  return Boolean(release) && key === releaseWarningKey(release!.id, stepName(release!, FIRST_DATED));
}

/**
 * Our emails to the Owner do not arrive, so they may not know that anyone
 * has reported them dead: their silence must not run the 21 days out. An
 * alert their phone accepted is a warning too, and then the wait goes on.
 */
export function holdRelease(vault: MockZeroKnowledgeDatabase, at: Date): void {
  const release = vault.getRelease();
  if (!release?.coolingOffEndsAt || release.deliveredAt) return;
  const first = stepName(release, FIRST_DATED);
  if (release.pushedSteps?.includes(first)) return;
  vault.holdRelease(at, alreadySent(releaseWarningKey(release.id, first)));
}

/**
 * Warns the Owner by email and on their phones. Each channel is tried
 * whatever the other did, and each is sent once a step. True when a warning
 * went out on either (not one already sent).
 *
 * The first warning that names a date starts the 21 days: it promises a date
 * 21 days from now, and only once a channel has accepted it does that become
 * the delivery date. Until then `runRelease` delivers nothing.
 *
 * While we know our emails to the Owner do not arrive, "accepted" is worth
 * nothing: the email is still tried, once a day, because its arrival is how
 * we learn that the address works again. It starts nothing itself.
 */
async function warnOwner(
  owner: Owner,
  vault: MockZeroKnowledgeDatabase,
  release: ReleaseRecord,
  step: string,
  at: Date
): Promise<boolean> {
  const confirmers = [release.witness?.name, release.beneficiary?.name].filter((n): n is string => Boolean(n));
  const startsWindow = Boolean(release.coolingOffEndsAt) && !release.ownerWarnedAt;
  const deliverOn = startsWindow
    ? new Date(at.getTime() + COOLING_OFF_DAYS * DAY)
    : release.coolingOffEndsAt
      ? new Date(release.coolingOffEndsAt)
      : undefined;

  const name = stepName(release, step);
  const lost = vault.ownerNotReached(owner.email);

  const message = releaseWarning(templateContext(owner), {
    to: owner.email,
    ownerName: owner.name,
    confirmers,
    deliverOn,
    stopToken: release.stopToken,
    releaseId: release.id,
    // A key of its own each day: a provider may refuse one it has seen.
    step: lost ? `${name}@${at.toISOString().slice(0, 10)}` : name,
  });
  const sent = await sendEmail(message);

  let pushedNow = false;
  if (!release.pushedSteps?.includes(name)) {
    const lang = languageFor(owner);
    const days = deliverOn ? Math.max(1, Math.ceil((deliverOn.getTime() - at.getTime()) / DAY)) : 0;
    const phones = await notifyOwnerPhones(owner.userId, {
      title: text(lang, "push.release.title"),
      body: text(lang, !deliverOn ? "push.release.first" : days === 1 ? "push.release.one" : "push.release.many", { days }),
      data: { route: "/heartbeat" },
      key: `push-release-warning:${release.id}:${name}`,
    });
    pushedNow = phones > 0;
  }

  // Asked again: a bounce can be reported while the alert was being sent.
  const arrives = !lost && !vault.ownerNotReached(owner.email);
  const emailedNow = arrives && sent.ok && !sent.skipped;

  // The Owner may have stopped it, or a new one may have started, meanwhile.
  if (vault.getRelease()?.id !== release.id) return emailedNow || pushedNow;
  if (pushedNow) vault.markWarningPushed(name);
  // alreadySent: this step went out before, but the server stopped before it
  // could write that down. A copy still being sent elsewhere does not count.
  if (startsWindow && deliverOn && (emailedNow || pushedNow || (arrives && alreadySent(message.idempotencyKey)))) {
    vault.markOwnerWarned(at, deliverOn);
  }
  return emailedNow || pushedNow;
}

/** Ends a release and tells the people who confirmed. */
async function stop(found: { vault: MockZeroKnowledgeDatabase; owner: Owner }, reason: StopReason): Promise<boolean> {
  const stopped = found.vault.stopRelease(reason);
  if (!stopped) return false;
  const ctx = templateContext(found.owner);
  for (const c of [stopped.witness, stopped.beneficiary]) {
    if (!c) continue;
    const person = [...found.vault.getWitnesses(), ...found.vault.getBeneficiaries()].find((p) => p.id === c.holderId);
    if (!person) continue;
    await sendEmail(
      releaseStopped(ctx, {
        to: person.email,
        name: person.name,
        ownerName: found.owner.name,
        role: c === stopped.witness ? "witness" : "beneficiary",
        releaseId: stopped.id,
        holderId: person.id,
      })
    );
  }
  requestPersist();
  return true;
}

/** "I am here", from the link in the Owner's warning email. No sign-in. */
export async function stopByToken(token: unknown): Promise<Outcome<{ stopped: true }>> {
  if (typeof token !== "string" || token.length < 32) return fail(404, "That link is not valid.");
  for (const { userId, vault } of allVaults()) {
    const release = vault.getRelease();
    if (!release || release.stopToken !== token) continue;
    const owner = ownerOf(userId);
    if (!owner) break;
    if (release.deliveredAt) return fail(409, "Your notes have already been sent to your family.");
    await stop({ vault, owner }, "releaseStoppedByEmail");
    return { ok: true, data: { stopped: true } };
  }
  return fail(404, "There is nothing to stop. This link may already have been used.");
}

/** The Owner, signed in, stops a release: the button on the Safety screen, or a check-in. */
export async function stopForOwner(userId: string, vault: MockZeroKnowledgeDatabase, reason: StopReason): Promise<boolean> {
  const owner = ownerOf(userId);
  if (!owner) return Boolean(vault.stopRelease(reason));
  return stop({ vault, owner }, reason);
}

/**
 * A new handover code from the Owner's phone. Any release under way was
 * built on the old pieces, so it ends here, and the people who confirmed
 * are told, as with any other stop.
 */
export async function replaceHandover(
  userId: string,
  vault: MockZeroKnowledgeDatabase,
  upload: Parameters<MockZeroKnowledgeDatabase["setHandover"]>[0]
): Promise<HandoverRecord> {
  await stopForOwner(userId, vault, "releaseStoppedByNewCode");
  return vault.setHandover(upload);
}

export interface ReleaseRunSummary {
  warned: number;
  delivered: number;
  failed: number;
  errors: string[];
}

/**
 * One pass of the release for one Owner, from the check-in job: close a
 * confirmation nobody matched, warn the Owner on schedule, and deliver when
 * the 21 days are up. Safe to run as often as you like.
 */
export async function runRelease(
  userId: string,
  vault: MockZeroKnowledgeDatabase,
  at: Date = now()
): Promise<ReleaseRunSummary> {
  const out: ReleaseRunSummary = { warned: 0, delivered: 0, failed: 0, errors: [] };
  const owner = ownerOf(userId);
  if (!owner) return out;

  vault.expireLoneConfirmation(at);
  // A report does this as it arrives; asked again here so that no path to
  // the delivery below goes round it.
  if (vault.ownerNotReached(owner.email)) holdRelease(vault, at);
  const release = vault.getRelease();
  if (!release || release.deliveredAt) return out;

  if (!release.coolingOffEndsAt) {
    // Sent when the confirmation arrived; this retries it if that send failed.
    if (await warnOwner(owner, vault, release, "first", at)) out.warned += 1;
    return out;
  }

  if (!release.ownerWarnedAt) {
    // Nobody has managed to tell the Owner. Keep trying; the 21 days start
    // when one gets through. Never deliver before that.
    if (await warnOwner(owner, vault, release, "cool-0", at)) out.warned += 1;
    if (!vault.getRelease()?.ownerWarnedAt) {
      out.failed += 1;
      out.errors.push(`${owner.userId}: release held: the Owner could not be warned by email or phone. Check their address.`);
    }
    requestPersist();
    return out;
  }

  const ends = new Date(release.coolingOffEndsAt).getTime();
  if (at.getTime() < ends) {
    const day = COOLING_OFF_DAYS - Math.ceil((ends - at.getTime()) / DAY);
    const step = [...WARNING_DAYS].reverse().find((d) => day >= d) ?? 0;
    if (await warnOwner(owner, vault, release, `cool-${step}`, at)) out.warned += 1;
    return out;
  }

  return deliver(owner, vault, release, at, out);
}

async function deliver(
  owner: Owner,
  vault: MockZeroKnowledgeDatabase,
  release: ReleaseRecord,
  at: Date,
  out: ReleaseRunSummary
): Promise<ReleaseRunSummary> {
  const handover = vault.getHandover();
  if (!handover || !release.witness || !release.beneficiary) {
    out.errors.push(`${owner.userId}: release has no handover code to deliver.`);
    return out;
  }

  let code: string;
  try {
    code = await deriveHandoverCode(handover.serverPiece, release.witness.piece, release.beneficiary.piece);
  } catch (err) {
    out.errors.push(`${owner.userId}: ${err instanceof Error ? err.message : String(err)}`);
    return out;
  }

  const ctx = templateContext(owner);
  let failed = 0;
  for (const b of vault.getBeneficiaries()) {
    const copy = vault.getFamilyCopy(b.id);
    if (!copy || copy.handoverVersion !== handover.version) {
      // Nothing to send that the code would open. The Owner cannot fix this
      // now, so it is recorded rather than retried for ever.
      vault.log("deliverySkipped", { name: b.name });
      out.errors.push(`${owner.userId}: ${b.id} has no current family copy.`);
      continue;
    }
    let pdfsOk = true;
    for (const [i, pdfBase64] of copy.parts.entries()) {
      const r = await sendEmail(
        familyPdf(ctx, {
          to: b.email,
          name: b.name,
          ownerName: owner.name,
          releaseId: release.id,
          beneficiaryId: b.id,
          part: i + 1,
          parts: copy.parts.length,
          pdfBase64,
        })
      );
      if (!r.ok) pdfsOk = false;
    }
    // The code only after their PDFs are on their way, never before.
    if (!pdfsOk) {
      failed += 1;
      continue;
    }
    const r = await sendEmail(
      handoverCode(ctx, { to: b.email, name: b.name, ownerName: owner.name, code, releaseId: release.id, beneficiaryId: b.id })
    );
    if (!r.ok) failed += 1;
    else out.delivered += 1;
  }

  if (failed > 0) {
    // Kept, pieces and all, so the next pass retries what failed. Emails
    // already sent are not sent again (the outbox keys them).
    out.failed += failed;
    return out;
  }
  vault.markDelivered(at);
  // The entitlement rules refuse a release that lacks either side or the
  // Owner's warning, so report what was actually sent, not what should have been.
  const recorded = applyLiveEvent(
    owner.userId,
    {
      type: "release_completed",
      witnessConfirmed: Boolean(release.witness),
      beneficiaryConfirmed: Boolean(release.beneficiary),
      ownerWarned: Boolean(release.ownerWarnedAt),
    },
    "release",
    at
  );
  if (recorded && recorded.state !== "released") {
    out.errors.push(`${owner.userId}: notes were delivered but the account is ${recorded.state}: ${recorded.note ?? "refused"}.`);
  }
  requestPersist();
  return out;
}
