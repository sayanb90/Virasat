/**
 * legaCrypt - In-Memory Zero-Knowledge Database Engine
 * Simulates Supabase PostgreSQL + S3 Blob Storage.
 * Security Contract: Stores ONLY base64/hex ciphertext blobs, salt, IVs, and
 * password-protected family PDFs. Server has ZERO ACCESS to plaintext data,
 * passphrases, master keys or the handover code.
 */

import type { ActivityEvent, AuditLogRecord, StopReason } from "./activity";
import type { LanguageCode } from "../i18n/languages";
import { randomBytes } from "node:crypto";
import { now as clockNow } from "../auth/clock";
import type { HolderRole } from "../handover/code";
import { copyStateOf, notesFor, type CopyState } from "../handover/copyState";
import { isSealed, openPiece, sealPiece, stopTokenFor, stopTokenHash } from "../handover/pieceKey";
import { nextReach, notArriving, sameAddress, type Reach } from "../contact/reach";
import type { DeliveryReport } from "../email/types";
import { COOLING_OFF_DAYS, LONE_CONFIRMATION_DAYS } from "../handover/limits";

export interface VaultItemRecord {
  id: string;
  /** The title, AES-256-GCM encrypted on the device with the vault key. */
  titleCiphertextHex?: string;
  titleIvHex?: string;
  /**
   * A plaintext title, only on notes saved before titles were encrypted.
   * The app re-encrypts it on the Owner's next unlock, and that save drops
   * it (lib/vault/notes.ts, migrateLegacyTitles). Never written now.
   */
  title?: string;
  /**
   * Stable taxonomy subcategory id (e.g. "insurance.life"). Locale packs
   * change the label shown for this id, never the id itself, so a note
   * survives the user switching country.
   */
  subcategoryId: string;
  mimeType: string;
  ciphertextHex: string;
  ivHex: string;
  createdAt: string;
  updatedAt: string;
  assignedBeneficiaryIds: string[];
}

/**
 * What a Witness and a Beneficiary have in common: the Owner names them, the
 * Owner's own mail app sends them their piece of the handover code
 * (the Authentication design page (Notion) §7), and they reach legaCrypt only through the link
 * in that email.
 */
interface HolderFields {
  id: string;
  name: string;
  email: string;
  /**
   * The private part of their link. Random, so it cannot be guessed, and it
   * says only who they are: their piece of the code travels beside it, after
   * the `#`, and never reaches us until they confirm.
   */
  linkId: string;
  /** When the Owner said they sent the email. Cleared when the code changes. */
  sentAt?: string;
  /** The language that email was written in, so later ones can quote its subject. */
  sentIn?: LanguageCode;
  /** When the person last showed they still have the email ("Check it still works"). */
  checkedAt?: string;
  /** Whether our emails to them arrive (lib/contact/reach.ts). */
  reach?: Reach;
  createdAt: string;
}

export type BeneficiaryRecord = HolderFields & { relationship: string };

export type WitnessRecord = HolderFields;

export { MAX_WITNESSES, COOLING_OFF_DAYS, LONE_CONFIRMATION_DAYS } from "../handover/limits";

/**
 * The Owner's handover code, as the server holds it: legaCrypt's own piece,
 * and enough to recognise the other two pieces without holding them.
 */
export interface HandoverRecord {
  /** Goes up by one each time the code is made again. */
  version: number;
  /** legaCrypt's piece. Useless without a Witness piece and a Beneficiary piece. */
  serverPiece: string;
  witnessPieceHash: string;
  beneficiaryPieceHash: string;
  /**
   * The code and the two holder pieces, encrypted on the phone with the
   * Owner's vault key, so the phone can rebuild PDFs and resend emails. The
   * server cannot open it.
   */
  sealed: { ciphertextHex: string; ivHex: string };
  /**
   * Earlier codes, each encrypted with the code that replaced it
   * (lib/handover/setup.ts). A family copy still locked with one can then be
   * sent and opened, if the Owner dies before the phone has made it again.
   * The server cannot open these before a release. Dropped as soon as no
   * copy needs them.
   */
  older?: OlderCode[];
  /** Set when someone was removed: the phone must make a new code. */
  rotateNeeded?: boolean;
  createdAt: string;
}

/** The code of `version`, encrypted with the code of the version after it. */
export interface OlderCode {
  version: number;
  ciphertextHex: string;
  ivHex: string;
}

/** One Beneficiary's password-protected PDF, built and encrypted on the Owner's phone. */
export interface FamilyCopyRecord {
  beneficiaryId: string;
  /** The handover code version it was encrypted with. An older one cannot be opened. */
  handoverVersion: number;
  /** Several PDFs when the scans would not fit one email. Base64. */
  parts: string[];
  /** The notes it holds, and the newest change among them, to tell when it is out of date. */
  noteIds: string[];
  notesUpdatedAt: string | null;
  /** The notes whose file (or words) could not be put in the copy. */
  leftOut?: string[];
  uploadedAt: string;
}

/** What one Beneficiary has been sent, once every email of it was accepted. */
export interface SentToBeneficiary {
  at: string;
  /** Which copy (copyStamp), or null when there were no notes for them and we said so. */
  copy: string | null;
}

/** Names one copy among those a Beneficiary may have had. */
export const copyStamp = (copy: Pick<FamilyCopyRecord, "handoverVersion" | "uploadedAt">): string =>
  `v${copy.handoverVersion}-${Date.parse(copy.uploadedAt)}`;

export interface ReleaseConfirmation {
  holderId: string;
  name: string;
  at: string;
  /**
   * The piece from their email, sealed (lib/handover/pieceKey.ts): read it
   * with `openPiece`. Deleted when the release is stopped or delivered.
   */
  piece: string;
}

/**
 * A release in progress (the Release, entitlement and billing plan page (Notion) §5, with the Owner's
 * decisions of 5 Dec 2026): one Witness and one Beneficiary confirm, then 21
 * days pass with the Owner able to stop it, then the notes are delivered.
 */
export interface ReleaseRecord {
  id: string;
  startedAt: string;
  witness?: ReleaseConfirmation;
  beneficiary?: ReleaseConfirmation;
  /** Set when both sides have confirmed. */
  coolingOffEndsAt?: string;
  /**
   * When a warning naming the delivery date was first accepted for sending,
   * by email or to a phone. Nothing is delivered without it, and the 21 days
   * are counted from it.
   */
  ownerWarnedAt?: string;
  /**
   * How many times the wait has been held because the warning that started
   * it turned out not to have arrived. The warnings after that are new ones,
   * with keys of their own (lib/handover/release.ts).
   */
  held?: number;
  /** Warning steps that reached a phone, so a retry of the email does not push again. */
  pushedSteps?: string[];
  /** For the Owner's one-tap "I am here" link. Never stored: see StoredRelease. */
  stopToken: string;
  /** Who has been sent everything there is for them, by Beneficiary id. */
  sent?: Record<string, SentToBeneficiary>;
  /** Beneficiaries who have been told that there is no copy to send them yet. */
  waitingForCopy?: string[];
  /** Set once every Beneficiary has their emails; the pieces are gone by then. */
  deliveredAt?: string;
}

/** A release as it is kept: the hashes of its stop links instead of the link itself. */
export type StoredRelease = Omit<ReleaseRecord, "stopToken"> & {
  stopTokenHashes?: string[];
  /** Only in data saved before the hashes. */
  stopToken?: string;
};



/**
 * Account settings that the escalation engine itself depends on, so they live
 * server-side rather than in the browser. The language and the country are on
 * the account (lib/auth/types.ts).
 */
export interface AccountSettings {
  /** Full silence-to-release cycle, in days. */
  checkInCycleDays: number;
  /** ISO date; while in the future the escalation clock does not advance. */
  vacationUntil: string | null;
  /** When the current hold began, so the paused time can be credited back. */
  vacationStartedAt: string | null;
}

export type { AuditLogRecord } from "./activity";

/**
 * One account's vault. Every route reaches it through `vaultFor(userId)`
 * with the user id from the caller's session, so one account can never read
 * another's records.
 */
export class MockZeroKnowledgeDatabase {
  private vaultItems: Map<string, VaultItemRecord> = new Map();
  private beneficiaries: Map<string, BeneficiaryRecord> = new Map();
  private auditLogs: AuditLogRecord[] = [];
  private witnesses: Map<string, WitnessRecord> = new Map();
  private handover: HandoverRecord | null = null;
  private familyCopies: Map<string, FamilyCopyRecord> = new Map();
  private release: StoredRelease | null = null;
  /** Whether our emails to the Owner arrive (lib/contact/reach.ts). */
  private ownerReach: Reach | undefined;
  private settings: AccountSettings = {
    checkInCycleDays: 365,
    vacationUntil: null,
    vacationStartedAt: null,
  };
  /** When the Owner last checked in. The one source of truth for the ladder's clock. */
  public lastCheckInDate: string = clockNow().toISOString();
  /**
   * Changes only when the Owner checks in. Reminder and release emails are
   * keyed on it, so each cycle's ladder is sent once, and a new cycle's is
   * sent again. Moving `lastCheckInDate` for a vacation credit keeps it.
   */
  public cycleId: string = globalThis.crypto.randomUUID();

  /** Whole days since the last check-in, on the server clock (lib/auth/clock). */
  public elapsedDays(at: Date = clockNow()): number {
    return Math.max(0, Math.floor((at.getTime() - new Date(this.lastCheckInDate).getTime()) / 86_400_000));
  }

  /**
   * The same number, as a property: what the test time-machine
   * (/api/scheduler) and the Cucumber steps move. Setting it moves
   * `lastCheckInDate`, so tests and production share one clock and nothing
   * can drift from real time.
   */
  public get simulatedElapsedDays(): number {
    return this.elapsedDays();
  }

  public set simulatedElapsedDays(days: number) {
    this.lastCheckInDate = new Date(clockNow().getTime() - days * 86_400_000).toISOString();
  }

  /** "I am safe and well": day 0 of a new cycle. */
  public checkIn(): void {
    this.lastCheckInDate = clockNow().toISOString();
    this.cycleId = globalThis.crypto.randomUUID();
  }

  constructor() {
    this.seedInitialData();
  }

  private seedInitialData() {
    // A new account starts empty. The demo beneficiary that used to be seeded
    // here belonged to nobody, and with real accounts it would appear in
    // every one of them.
    this.log("accountReady");
  }

  /** Records an event for the security log. The words are in ./activity.ts. */
  public log(event: ActivityEvent, facts?: Record<string, string | number>, at: Date = clockNow()): void {
    this.auditLogs.unshift({
      id: `audit-${randomBytes(6).toString("hex")}`,
      event,
      ...(facts ? { facts } : {}),
      at: at.toISOString(),
    });
  }

  // Vault Items (Ciphertext Blobs Only)
  public getVaultItems(): VaultItemRecord[] {
    return Array.from(this.vaultItems.values());
  }

  public addVaultItem(item: VaultItemRecord): VaultItemRecord {
    this.vaultItems.set(item.id, item);
    this.log("noteSaved", { section: item.subcategoryId });
    return item;
  }

  public updateVaultItem(
    id: string,
    patch: Partial<Omit<VaultItemRecord, "id" | "createdAt">>
  ): VaultItemRecord | null {
    const existing = this.vaultItems.get(id);
    if (!existing) return null;

    const updated: VaultItemRecord = {
      ...existing,
      ...patch,
      id: existing.id,
      // A save with an encrypted title retires the old plaintext one.
      ...(patch.titleCiphertextHex ? { title: undefined } : {}),
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.vaultItems.set(id, updated);
    this.dropNeedlessCopies();
    this.log("noteChanged", { section: updated.subcategoryId });
    return updated;
  }

  public getVaultItem(id: string): VaultItemRecord | undefined {
    return this.vaultItems.get(id);
  }

  public deleteVaultItem(id: string): boolean {
    const item = this.vaultItems.get(id);
    if (item) {
      this.vaultItems.delete(id);
      this.dropNeedlessCopies();
      this.log("noteDeleted", { section: item.subcategoryId });
      return true;
    }
    return false;
  }

  /**
   * The Owner deleted the last note for someone, or gave it to another
   * person: they are not to receive it, so their copy goes at once, not when
   * the phone next asks.
   */
  private dropNeedlessCopies(): void {
    for (const id of this.familyCopies.keys()) if (this.copyState(id) === "none-needed") this.familyCopies.delete(id);
  }

  // Beneficiaries
  public getBeneficiaries(): BeneficiaryRecord[] {
    return Array.from(this.beneficiaries.values());
  }

  public addBeneficiary(ben: BeneficiaryRecord): BeneficiaryRecord {
    this.beneficiaries.set(ben.id, ben);
    this.log("beneficiaryNamed", { name: ben.name });
    return ben;
  }

  public deleteBeneficiary(id: string): boolean {
    const ben = this.beneficiaries.get(id);
    if (!ben) return false;
    this.beneficiaries.delete(id);
    this.familyCopies.delete(id);
    this.holderRemoved(ben.name, "beneficiary");
    return true;
  }

  // Account settings
  public getSettings(): AccountSettings {
    return { ...this.settings };
  }

  public updateSettings(patch: Partial<AccountSettings>): AccountSettings {
    this.settings = { ...this.settings, ...patch };
    if (patch.checkInCycleDays !== undefined) this.log("cycleChanged", { days: patch.checkInCycleDays });
    return this.getSettings();
  }

  /** True while a vacation hold is active, which freezes the escalation clock. */
  public isOnVacation(now: Date = clockNow()): boolean {
    if (!this.settings.vacationUntil) return false;
    return new Date(this.settings.vacationUntil).getTime() > now.getTime();
  }

  /** Begins a hold. The caller is responsible for enforcing the cap. */
  public startVacation(until: Date, now: Date = clockNow()): AccountSettings {
    this.settings = {
      ...this.settings,
      vacationUntil: until.toISOString(),
      vacationStartedAt: now.toISOString(),
    };
    this.log("vacationStarted", { date: until.toISOString() }, now);
    return this.getSettings();
  }

  /**
   * Ends a hold and gives the paused time back.
   *
   * Without this, a month away would leave the user a month closer to release
   * than when they left — the pause would quietly cost them the very time it
   * was meant to protect. Called both when the user returns early and lazily
   * when an expired hold is next observed, since there is no scheduler here.
   */
  public settleVacation(now: Date = clockNow()): AccountSettings {
    const { vacationStartedAt, vacationUntil } = this.settings;
    if (!vacationStartedAt && !vacationUntil) return this.getSettings();

    let pausedMs = 0;
    if (vacationStartedAt) {
      const started = new Date(vacationStartedAt).getTime();
      // Credit only up to the hold's own end date, so an expired hold noticed
      // months later does not hand back time that was never protected.
      const plannedEnd = vacationUntil ? new Date(vacationUntil).getTime() : now.getTime();
      const endedAt = Math.min(now.getTime(), plannedEnd);
      // The exact time paused, not whole days: a 30-day hold measures a few
      // milliseconds short of 30 days (its end is set just before its start
      // is recorded), and rounding down would cost the Owner a day.
      pausedMs = Math.max(0, endedAt - started);
    }
    const pausedDays = Math.round(pausedMs / 86_400_000);

    if (pausedMs > 0) {
      // elapsedDays() never goes below 0, so a credit longer than the time
      // since the check-in simply starts the Owner at day 0.
      this.lastCheckInDate = new Date(new Date(this.lastCheckInDate).getTime() + pausedMs).toISOString();
    }

    this.settings = { ...this.settings, vacationUntil: null, vacationStartedAt: null };
    this.log("vacationEnded", { days: pausedDays }, now);
    return this.getSettings();
  }

  /** Lazily closes out a hold whose end date has already passed. */
  public settleVacationIfExpired(now: Date = clockNow()): void {
    if (this.settings.vacationUntil && !this.isOnVacation(now)) {
      this.settleVacation(now);
    }
  }

  // Witnesses
  public getWitnesses(): WitnessRecord[] {
    return Array.from(this.witnesses.values());
  }

  public addWitness(witness: WitnessRecord): WitnessRecord {
    this.witnesses.set(witness.id, witness);
    this.log("witnessNamed", { name: witness.name });
    return witness;
  }

  public deleteWitness(id: string): boolean {
    const witness = this.witnesses.get(id);
    if (!witness) return false;
    this.witnesses.delete(id);
    this.holderRemoved(witness.name, "witness");
    return true;
  }

  /**
   * Someone removed still has the email with their piece. Their link stops
   * working at once (the lookup is by their record), and the phone is told
   * to make a new code, which makes the old email useless.
   */
  private holderRemoved(name: string, role: HolderRole): void {
    if (this.handover) this.handover = { ...this.handover, rotateNeeded: true };
    this.log(role === "witness" ? "witnessRemoved" : "beneficiaryRemoved", { name });
  }

  /** A Witness or Beneficiary, found by the private id in their link. */
  public holderByLink(linkId: string): { role: HolderRole; holder: WitnessRecord | BeneficiaryRecord } | null {
    for (const holder of this.witnesses.values()) if (holder.linkId === linkId) return { role: "witness", holder };
    for (const holder of this.beneficiaries.values()) {
      if (holder.linkId === linkId) return { role: "beneficiary", holder };
    }
    return null;
  }

  public holdersOf(role: HolderRole): Array<WitnessRecord | BeneficiaryRecord> {
    return role === "witness" ? this.getWitnesses() : this.getBeneficiaries();
  }

  /** Records that the Owner sent this person their email, or that the person checked it. */
  public markHolder(id: string, field: "sentAt" | "checkedAt", at: Date = clockNow(), sentIn?: LanguageCode): boolean {
    for (const map of [this.witnesses, this.beneficiaries] as Array<Map<string, HolderFields>>) {
      const holder = map.get(id);
      if (holder) {
        map.set(id, { ...holder, [field]: at.toISOString(), ...(field === "sentAt" ? { sentIn } : {}) });
        return true;
      }
    }
    return false;
  }

  /**
   * The Owner corrects an address. The person stays the same, so the code
   * does too. But the email with the old link went somewhere else, or
   * nowhere: they get a new link, the old one stops working at once, and the
   * Owner is asked to send them their email again.
   */
  public changeHolderEmail(id: string, email: string): boolean {
    for (const map of [this.witnesses, this.beneficiaries] as Array<Map<string, HolderFields>>) {
      const holder = map.get(id);
      if (!holder) continue;
      map.set(id, { ...holder, email, linkId: newLinkId(), sentAt: undefined, sentIn: undefined, checkedAt: undefined, reach: undefined });
      this.log("addressCorrected", { name: holder.name });
      return true;
    }
    return false;
  }

  // Do our emails arrive?
  /**
   * What the provider reported about an address, kept with everyone here who
   * uses it. True when the address is the Owner's own.
   */
  public noteDelivery(ownerEmail: string, address: string, report: DeliveryReport): boolean {
    for (const map of [this.witnesses, this.beneficiaries] as Array<Map<string, HolderFields>>) {
      for (const [id, holder] of map) {
        if (!sameAddress(holder.email, address)) continue;
        const reach = nextReach(holder.reach, holder.email, report);
        if (notArriving(reach, holder.email) && !notArriving(holder.reach, holder.email)) this.log("addressNotWorking", { name: holder.name });
        map.set(id, { ...holder, reach });
      }
    }
    if (!sameAddress(ownerEmail, address)) return false;
    const before = this.ownerNotReached(ownerEmail);
    this.ownerReach = nextReach(this.ownerReach, ownerEmail, report);
    if (this.ownerNotReached(ownerEmail) && !before) this.log("ownerAddressNotWorking");
    return true;
  }

  /**
   * True while we know our emails to the Owner do not arrive. Their silence
   * then means nothing, and nothing may be decided by it.
   */
  public ownerNotReached(ownerEmail: string): boolean {
    return notArriving(this.ownerReach, ownerEmail);
  }

  // The handover code
  public getHandover(): HandoverRecord | null {
    return this.handover ? { ...this.handover } : null;
  }

  /**
   * A new handover code from the phone. Everyone's email carried the old
   * pieces, so every "sent" mark is cleared, and a release in progress stops:
   * the Owner making a new code is the Owner alive and well.
   */
  public setHandover(
    record: Omit<HandoverRecord, "version" | "createdAt" | "older"> & { previous?: OlderCode },
    at: Date = clockNow()
  ): HandoverRecord {
    if (this.release && !this.release.deliveredAt) this.stopRelease("releaseStoppedByNewCode");
    const before = this.handover;
    const version = (before?.version ?? 0) + 1;
    const { previous, ...rest } = record;
    // Each older code opens with the one after it, so a missing link ends the chain.
    const older = before && previous?.version === before.version ? [...(before.older ?? []), previous] : undefined;
    this.handover = { ...rest, older, rotateNeeded: undefined, version, createdAt: at.toISOString() };
    this.dropNeedlessCodes();
    for (const map of [this.witnesses, this.beneficiaries] as Array<Map<string, HolderFields>>) {
      for (const [id, holder] of map) map.set(id, { ...holder, sentAt: undefined, checkedAt: undefined });
    }
    this.log("codeMade", undefined, at);
    return this.getHandover()!;
  }

  // Family copies: password-protected PDFs, built on the phone
  public getFamilyCopy(beneficiaryId: string): FamilyCopyRecord | undefined {
    return this.familyCopies.get(beneficiaryId);
  }

  public getFamilyCopies(): FamilyCopyRecord[] {
    return [...this.familyCopies.values()];
  }

  /** Replaces the copy before it, which is kept, and can still be sent, until this moment. */
  public setFamilyCopy(copy: FamilyCopyRecord): void {
    this.familyCopies.set(copy.beneficiaryId, copy);
    this.dropNeedlessCodes();
  }

  public deleteFamilyCopy(beneficiaryId: string): void {
    this.familyCopies.delete(beneficiaryId);
    this.dropNeedlessCodes();
  }

  /** Whether this Beneficiary's copy holds the notes that are for them now. */
  public copyState(beneficiaryId: string): CopyState {
    return copyStateOf(this.familyCopies.get(beneficiaryId), notesFor({ id: beneficiaryId }, this.getVaultItems()), this.handover?.version);
  }

  /** Forgets the older codes that no stored copy is locked with. */
  private dropNeedlessCodes(): void {
    if (!this.handover?.older) return;
    const oldest = Math.min(this.handover.version, ...[...this.familyCopies.values()].map((c) => c.handoverVersion));
    const older = this.handover.older.filter((o) => o.version >= oldest);
    this.handover = { ...this.handover, older: older.length ? older : undefined };
  }

  // Release
  public getRelease(): ReleaseRecord | null {
    return this.release && this.withStopToken(this.release);
  }

  private withStopToken(kept: StoredRelease): ReleaseRecord {
    const release: StoredRelease = { ...kept };
    delete release.stopTokenHashes;
    return { ...release, stopToken: stopTokenFor(release.id) };
  }

  /** Whether this is the "I am here" link of the release, from any of its warnings. */
  public isStopToken(token: string): boolean {
    return Boolean(this.release && (this.release.stopTokenHashes?.includes(stopTokenHash(token)) || this.release.stopToken === token));
  }

  /** The piece one side gave, or null when there is none, or no key here opens it. */
  public openPiece(role: HolderRole): string | null {
    const stored = this.release?.[role]?.piece;
    return stored ? openPiece(stored, this.release!.id, role) : null;
  }

  /**
   * Seals what a release saved before pieces were sealed still holds, and
   * notes the hash of the stop link the next warning will carry (another one
   * after the key was changed). Changes nothing the second time.
   */
  public sealRelease(): void {
    const r = this.release;
    if (!r || r.deliveredAt) return;
    const next: StoredRelease = { ...r };
    for (const role of ["witness", "beneficiary"] as const) {
      const c = r[role];
      if (c?.piece && !isSealed(c.piece)) next[role] = { ...c, piece: sealPiece(c.piece, r.id, role) };
    }
    const hashes = [stopTokenFor(r.id), ...(r.stopToken ? [r.stopToken] : [])].map(stopTokenHash);
    next.stopTokenHashes = [...new Set([...(r.stopTokenHashes ?? []), ...hashes])];
    delete next.stopToken;
    this.release = next;
  }

  /**
   * A Witness or a Beneficiary confirms, handing over their piece. The
   * caller has already checked their email code and the piece itself.
   * When both sides have confirmed, the cooling-off window starts.
   */
  public recordConfirmation(
    role: HolderRole,
    holder: { id: string; name: string },
    piece: string,
    at: Date = clockNow()
  ): ReleaseRecord {
    const release: StoredRelease = {
      ...(this.release ?? { id: `rel-${randomBytes(8).toString("hex")}`, startedAt: at.toISOString() }),
    };
    // The first person of each role counts. A second Witness confirming
    // changes nothing, and nor does a Beneficiary confirming twice, unless
    // the piece we have can no longer be opened: then it is replaced.
    if (!release[role] || !this.openPiece(role)) {
      release[role] = { holderId: holder.id, name: holder.name, at: at.toISOString(), piece: sealPiece(piece, release.id, role) };
      this.log(role === "witness" ? "witnessConfirmed" : "beneficiaryConfirmed", { name: holder.name }, at);
    }
    if (release.witness && release.beneficiary && !release.coolingOffEndsAt) {
      release.coolingOffEndsAt = new Date(at.getTime() + COOLING_OFF_DAYS * 86_400_000).toISOString();
      this.log("releaseStarted", { date: release.coolingOffEndsAt }, at);
    }
    this.release = release;
    this.sealRelease();
    return this.getRelease()!;
  }

  /**
   * The first dated warning went out, promising `endsAt`. The window runs
   * from here, so the Owner always gets all of it.
   */
  public markOwnerWarned(at: Date, endsAt: Date): void {
    if (!this.release || this.release.ownerWarnedAt) return;
    const moved = this.release.coolingOffEndsAt !== endsAt.toISOString();
    this.release = { ...this.release, ownerWarnedAt: at.toISOString(), coolingOffEndsAt: endsAt.toISOString() };
    if (moved) {
      this.log("releaseMoved", { date: endsAt.toISOString() }, at);
    }
  }

  /**
   * The warning the 21 days were counted from did not arrive after all. The
   * wait starts again, in full, when one does. `again`: the next warnings
   * are new messages, because this one was already sent.
   */
  public holdRelease(at: Date, again: boolean): void {
    if (!this.release || this.release.deliveredAt || !(again || this.release.ownerWarnedAt)) return;
    if (this.release.ownerWarnedAt) this.log("releaseHeld", undefined, at);
    this.release = { ...this.release, ownerWarnedAt: undefined, held: (this.release.held ?? 0) + (again ? 1 : 0) };
  }

  /** A warning step reached at least one of the Owner's phones. */
  public markWarningPushed(step: string): void {
    if (!this.release) return;
    this.release = { ...this.release, pushedSteps: [...(this.release.pushedSteps ?? []), step] };
  }

  /** The Owner's veto (or a new code, or a check-in). The pieces are deleted. */
  public stopRelease(reason: StopReason): ReleaseRecord | null {
    const stopped = this.release;
    if (!stopped || stopped.deliveredAt) return null;
    this.release = null;
    // The code has left our hands, so it must not lock anything new.
    if (this.handover && Object.values(stopped.sent ?? {}).some((s) => s.copy)) this.handover = { ...this.handover, rotateNeeded: true };
    this.log(reason);
    return this.withStopToken(stopped);
  }

  /** Closes a confirmation the other side never matched. */
  public expireLoneConfirmation(at: Date = clockNow()): ReleaseRecord | null {
    const r = this.release;
    if (!r || r.coolingOffEndsAt || r.deliveredAt) return null;
    if (at.getTime() - new Date(r.startedAt).getTime() < LONE_CONFIRMATION_DAYS * 86_400_000) return null;
    this.release = null;
    this.log("releaseExpired", { days: LONE_CONFIRMATION_DAYS }, at);
    return this.withStopToken(r);
  }

  /** This Beneficiary has been sent everything there is for them. `copy`: which one, or null for no notes. */
  public markSentTo(beneficiaryId: string, copy: string | null, at: Date): void {
    if (!this.release) return;
    this.release = { ...this.release, sent: { ...this.release.sent, [beneficiaryId]: { at: at.toISOString(), copy } } };
  }

  /** There is no copy to send them. True the first time. */
  public markWaitingForCopy(beneficiaryId: string): boolean {
    const waiting = this.release?.waitingForCopy ?? [];
    if (!this.release || waiting.includes(beneficiaryId)) return false;
    this.release = { ...this.release, waitingForCopy: [...waiting, beneficiaryId] };
    return true;
  }

  /** The Beneficiaries this release still owes something: a copy not yet sent, or notes with no copy. */
  public owed(): BeneficiaryRecord[] {
    return this.getBeneficiaries().filter((b) => {
      const sent = this.release?.sent?.[b.id];
      const copy = this.familyCopies.get(b.id);
      if (copy) return sent?.copy !== copyStamp(copy);
      return !sent && this.copyState(b.id) !== "none-needed";
    });
  }

  /**
   * Delivery is done: forget every piece. Only the dates remain. Refused
   * while anyone is still owed something, because without the pieces nothing
   * can ever be sent again.
   */
  public markDelivered(at: Date = clockNow()): boolean {
    if (!this.release || this.owed().length > 0) return false;
    const { witness, beneficiary } = this.release;
    this.release = {
      ...this.release,
      deliveredAt: at.toISOString(),
      witness: witness && { ...witness, piece: "" },
      beneficiary: beneficiary && { ...beneficiary, piece: "" },
    };
    if (this.handover) this.handover = { ...this.handover, serverPiece: "" };
    this.log("notesDelivered", undefined, at);
    return true;
  }

  /**
   * Returns the store to its freshly-seeded state.
   *
   * Exposed only for end-to-end tests, which share one server process and
   * would otherwise leak data between specs. The route that calls this is
   * gated behind an environment variable and does not exist in a normal run.
   */
  public resetForTesting(): void {
    this.vaultItems.clear();
    this.beneficiaries.clear();
    this.witnesses.clear();
    this.handover = null;
    this.familyCopies.clear();
    this.release = null;
    this.ownerReach = undefined;
    this.auditLogs = [];
    this.settings = {
      checkInCycleDays: 365,
      vacationUntil: null,
      vacationStartedAt: null,
    };
    this.checkIn();
    this.seedInitialData();
  }

  // Audit Logs
  public getAuditLogs(): AuditLogRecord[] {
    return this.auditLogs;
  }

  /** Everything this vault holds, as plain data (lib/persistence/snapshot.ts). */
  public toSnapshot(): VaultSnapshot {
    return {
      vaultItems: [...this.vaultItems.values()],
      beneficiaries: [...this.beneficiaries.values()],
      witnesses: [...this.witnesses.values()],
      handover: this.handover,
      familyCopies: [...this.familyCopies.values()],
      release: this.release,
      ownerReach: this.ownerReach,
      auditLogs: [...this.auditLogs],
      settings: { ...this.settings },
      simulatedElapsedDays: this.simulatedElapsedDays,
      lastCheckInDate: this.lastCheckInDate,
      cycleId: this.cycleId,
    };
  }

  /** A vault exactly as a snapshot left it. */
  public static fromSnapshot(snap: VaultSnapshot): MockZeroKnowledgeDatabase {
    const db = new MockZeroKnowledgeDatabase();
    db.vaultItems = new Map(snap.vaultItems.map((x) => [x.id, withoutChestKey(x)]));
    db.beneficiaries = new Map(snap.beneficiaries.map((x) => [x.id, asHolder(x)]));
    // Data saved before the rename to Witness kept them as trustedFriends.
    db.witnesses = new Map((snap.witnesses ?? snap.trustedFriends ?? []).map((x) => [x.id, asHolder(x)]));
    db.handover = snap.handover ?? null;
    db.familyCopies = new Map((snap.familyCopies ?? []).map((x) => [x.beneficiaryId, x]));
    db.release = snap.release ?? null;
    db.ownerReach = snap.ownerReach;
    db.auditLogs = snap.auditLogs.map(withoutNoteTitle);
    // Switches that no longer exist: a Witness is now part of every release.
    const { checkInCycleDays, vacationUntil, vacationStartedAt } = snap.settings;
    db.settings = { checkInCycleDays, vacationUntil, vacationStartedAt };
    // simulatedElapsedDays in a snapshot is only a record of the day it was
    // taken; the clock is lastCheckInDate.
    db.lastCheckInDate = snap.lastCheckInDate;
    // Data saved before cycles had an id: the check-in date identifies the cycle.
    db.cycleId = snap.cycleId ?? `legacy:${snap.lastCheckInDate}`;
    return db;
  }
}

/** The private id for a Witness's or Beneficiary's link. */
export function newLinkId(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * A Witness or Beneficiary as saved before the handover design: a
 * Beneficiary carried an RSA key pair (the private half too, which the
 * server must never hold), a Witness an invite token. Both are dropped, and
 * each gets a link id. The Owner is asked to send them the new email.
 */
function asHolder<T extends HolderFields>(raw: T): T {
  const holder: Record<string, unknown> = { ...(raw as Record<string, unknown>), linkId: raw.linkId ?? newLinkId() };
  for (const key of ["publicKeyPem", "privateKeyPem", "status", "inviteToken", "acceptedAt"]) delete holder[key];
  return holder as T;
}

/** Notes saved with a per-note chest key, which encrypted nothing (README defect 1). */
function withoutChestKey(item: VaultItemRecord): VaultItemRecord {
  const copy: VaultItemRecord & { encryptedChestKeyHex?: string } = { ...item };
  delete copy.encryptedChestKeyHex;
  return copy;
}

/**
 * Audit entries written before titles were encrypted quoted the note's
 * title ("Stored note 'HDFC locker' ..."). Loading strips it, so the next
 * write leaves no plaintext title in the stored log.
 */
const TITLED_ENTRY = /^(Stored note|Re-encrypted note|Purged ciphertext record) '[\s\S]*'/;
function withoutNoteTitle(entry: AuditLogRecord): AuditLogRecord {
  if ("event" in entry || !TITLED_ENTRY.test(entry.details)) return entry;
  return { ...entry, details: entry.details.replace(/ '[\s\S]*'/, " (title removed)") };
}

export interface VaultSnapshot {
  vaultItems: VaultItemRecord[];
  beneficiaries: BeneficiaryRecord[];
  witnesses: WitnessRecord[];
  handover?: HandoverRecord | null;
  familyCopies?: FamilyCopyRecord[];
  release?: StoredRelease | null;
  ownerReach?: Reach;
  /** The same list, as data saved before the rename to Witness named it. */
  trustedFriends?: WitnessRecord[];
  auditLogs: AuditLogRecord[];
  settings: AccountSettings;
  simulatedElapsedDays: number;
  lastCheckInDate: string;
  cycleId?: string;
}

// On globalThis, not module scope: Next may bundle a module more than once
// (the routes, and instrumentation-node.ts that loads a snapshot at start-up),
// and every copy must see the same vaults.
const g = globalThis as { __legacryptVaults?: Map<string, MockZeroKnowledgeDatabase> };
const vaults = (g.__legacryptVaults ??= new Map<string, MockZeroKnowledgeDatabase>());

/** The vault of the signed-in user. Created on first use. */
export function vaultFor(userId: string): MockZeroKnowledgeDatabase {
  let vault = vaults.get(userId);
  if (!vault) {
    vault = new MockZeroKnowledgeDatabase();
    vaults.set(userId, vault);
  }
  return vault;
}

/** An Owner's vault if one exists, without making an empty one the way vaultFor does. */
export function existingVault(userId: string): MockZeroKnowledgeDatabase | undefined {
  return vaults.get(userId);
}

/**
 * Every vault, with its owner. Only for lookups that arrive without a
 * session by design — an invitation link opened by someone who is not a
 * legaCrypt user.
 */
export function allVaults(): Array<{ userId: string; vault: MockZeroKnowledgeDatabase }> {
  return [...vaults.entries()].map(([userId, vault]) => ({ userId, vault }));
}

/** The account is deleted: the notes, the people named and the family copies go with it. */
export function forgetVault(userId: string): void {
  vaults.delete(userId);
}

export function resetVaultsForTesting(): void {
  vaults.clear();
}

export function snapshotVaults(): Array<{ userId: string; vault: VaultSnapshot }> {
  return [...vaults.entries()].map(([userId, vault]) => ({ userId, vault: vault.toSnapshot() }));
}

export function restoreVaults(entries: Array<{ userId: string; vault: VaultSnapshot }>): void {
  vaults.clear();
  for (const { userId, vault } of entries) vaults.set(userId, MockZeroKnowledgeDatabase.fromSnapshot(vault));
}
