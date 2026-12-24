/**
 * legaCrypt - In-Memory Zero-Knowledge Database Engine
 * Simulates Supabase PostgreSQL + S3 Blob Storage.
 * Security Contract: Stores ONLY base64/hex ciphertext blobs, salt, IVs, and
 * password-protected family PDFs. Server has ZERO ACCESS to plaintext data,
 * passphrases, master keys or the handover code.
 */

import type { LanguageCode } from "../i18n/languages";
import { randomBytes } from "node:crypto";
import { now as clockNow } from "../auth/clock";
import type { HolderRole } from "../handover/code";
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
  /** Set when someone was removed: the phone must make a new code. */
  rotateNeeded?: boolean;
  createdAt: string;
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
  uploadedAt: string;
}

export interface ReleaseConfirmation {
  holderId: string;
  name: string;
  at: string;
  /** The piece from their email. Deleted when the release is stopped or delivered. */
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
  /** Warning steps that reached a phone, so a retry of the email does not push again. */
  pushedSteps?: string[];
  /** For the Owner's one-tap "I am here" link. */
  stopToken: string;
  /** Set once every Beneficiary has their emails; the pieces are gone by then. */
  deliveredAt?: string;
}



/**
 * Account settings that the escalation engine itself depends on, so they live
 * server-side rather than in the browser. Display-only preferences (country,
 * onboarding) stay on the device.
 */
export interface AccountSettings {
  /** Full silence-to-release cycle, in days. */
  checkInCycleDays: number;
  /** ISO date; while in the future the escalation clock does not advance. */
  vacationUntil: string | null;
  /** When the current hold began, so the paused time can be credited back. */
  vacationStartedAt: string | null;
}

export interface AuditLogRecord {
  id: string;
  action: string;
  category: "Crypto" | "ZeroKnowledgeSync" | "Heartbeat" | "Escalation" | "BeneficiaryClaim";
  details: string;
  timestamp: string;
  ipAddress: string;
}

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
  private release: ReleaseRecord | null = null;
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
    this.logAudit(
      "Database Initialized",
      "ZeroKnowledgeSync",
      "Initialized Zero-Knowledge Storage Engine & Cryptographic State"
    );
  }

  public logAudit(action: string, category: AuditLogRecord["category"], details: string) {
    this.auditLogs.unshift({
      id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      action,
      category,
      details,
      timestamp: new Date().toLocaleTimeString() + " " + new Date().toLocaleDateString(),
      ipAddress: "127.0.0.1 (Client-Encrypted)",
    });
  }

  // Vault Items (Ciphertext Blobs Only)
  public getVaultItems(): VaultItemRecord[] {
    return Array.from(this.vaultItems.values());
  }

  public addVaultItem(item: VaultItemRecord): VaultItemRecord {
    this.vaultItems.set(item.id, item);
    this.logAudit(
      "Ciphertext Blob Uploaded",
      "ZeroKnowledgeSync",
      `Stored a note (${item.subcategoryId}) as AES-256-GCM ciphertext.`
    );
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
    this.logAudit(
      "Ciphertext Blob Replaced",
      "ZeroKnowledgeSync",
      `Re-encrypted a note (${updated.subcategoryId}) and replaced the stored ciphertext.`
    );
    return updated;
  }

  public getVaultItem(id: string): VaultItemRecord | undefined {
    return this.vaultItems.get(id);
  }

  public deleteVaultItem(id: string): boolean {
    const item = this.vaultItems.get(id);
    if (item) {
      this.vaultItems.delete(id);
      this.logAudit("Vault Item Deleted", "ZeroKnowledgeSync", `Purged a note's ciphertext (${item.subcategoryId}).`);
      return true;
    }
    return false;
  }

  // Beneficiaries
  public getBeneficiaries(): BeneficiaryRecord[] {
    return Array.from(this.beneficiaries.values());
  }

  public addBeneficiary(ben: BeneficiaryRecord): BeneficiaryRecord {
    this.beneficiaries.set(ben.id, ben);
    this.logAudit("Beneficiary Added", "Crypto", `Named ${ben.name} as a Beneficiary.`);
    return ben;
  }

  public deleteBeneficiary(id: string): boolean {
    const ben = this.beneficiaries.get(id);
    if (!ben) return false;
    this.beneficiaries.delete(id);
    this.familyCopies.delete(id);
    this.holderRemoved(ben.name, "Beneficiary");
    return true;
  }

  // Account settings
  public getSettings(): AccountSettings {
    return { ...this.settings };
  }

  public updateSettings(patch: Partial<AccountSettings>): AccountSettings {
    this.settings = { ...this.settings, ...patch };
    this.logAudit(
      "Settings Updated",
      "Heartbeat",
      `Changed ${Object.keys(patch).join(", ")}.`
    );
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
    this.logAudit(
      "Vacation Mode Started",
      "Heartbeat",
      `Safety timer paused until ${until.toISOString().slice(0, 10)}.`
    );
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
    this.logAudit(
      "Vacation Mode Ended",
      "Heartbeat",
      `Safety timer resumed. ${pausedDays} paused day(s) credited back.`
    );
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
    this.logAudit("Witness Added", "Heartbeat", `Named ${witness.name} as a Witness.`);
    return witness;
  }

  public deleteWitness(id: string): boolean {
    const witness = this.witnesses.get(id);
    if (!witness) return false;
    this.witnesses.delete(id);
    this.holderRemoved(witness.name, "Witness");
    return true;
  }

  /**
   * Someone removed still has the email with their piece. Their link stops
   * working at once (the lookup is by their record), and the phone is told
   * to make a new code, which makes the old email useless.
   */
  private holderRemoved(name: string, role: string): void {
    if (this.handover) this.handover = { ...this.handover, rotateNeeded: true };
    this.logAudit(`${role} Removed`, "Heartbeat", `Removed ${name}. A new handover code is needed.`);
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

  // The handover code
  public getHandover(): HandoverRecord | null {
    return this.handover ? { ...this.handover } : null;
  }

  /**
   * A new handover code from the phone. Everyone's email carried the old
   * pieces, so every "sent" mark is cleared, and a release in progress stops:
   * the Owner making a new code is the Owner alive and well.
   */
  public setHandover(record: Omit<HandoverRecord, "version" | "createdAt">, at: Date = clockNow()): HandoverRecord {
    const version = (this.handover?.version ?? 0) + 1;
    this.handover = { ...record, rotateNeeded: undefined, version, createdAt: at.toISOString() };
    for (const map of [this.witnesses, this.beneficiaries] as Array<Map<string, HolderFields>>) {
      for (const [id, holder] of map) map.set(id, { ...holder, sentAt: undefined, checkedAt: undefined });
    }
    if (this.release && !this.release.deliveredAt) this.stopRelease("The Owner made a new handover code.");
    this.logAudit("Handover Code Made", "Crypto", `Handover code version ${version}. legaCrypt holds one of its three pieces.`);
    return this.getHandover()!;
  }

  // Family copies: password-protected PDFs, built on the phone
  public getFamilyCopy(beneficiaryId: string): FamilyCopyRecord | undefined {
    return this.familyCopies.get(beneficiaryId);
  }

  public getFamilyCopies(): FamilyCopyRecord[] {
    return [...this.familyCopies.values()];
  }

  public setFamilyCopy(copy: FamilyCopyRecord): void {
    this.familyCopies.set(copy.beneficiaryId, copy);
  }

  public deleteFamilyCopy(beneficiaryId: string): void {
    this.familyCopies.delete(beneficiaryId);
  }

  // Release
  public getRelease(): ReleaseRecord | null {
    return this.release ? { ...this.release } : null;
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
    const release: ReleaseRecord = this.release ?? {
      id: `rel-${randomBytes(8).toString("hex")}`,
      startedAt: at.toISOString(),
      stopToken: randomBytes(32).toString("base64url"),
    };
    // The first person of each role counts. A second Witness confirming
    // changes nothing, and nor does a Beneficiary confirming twice.
    if (!release[role]) {
      release[role] = { holderId: holder.id, name: holder.name, at: at.toISOString(), piece };
      this.logAudit(
        "Release Confirmation",
        "BeneficiaryClaim",
        `${holder.name} (${role === "witness" ? "Witness" : "Beneficiary"}) told us you have passed away.`
      );
    }
    if (release.witness && release.beneficiary && !release.coolingOffEndsAt) {
      release.coolingOffEndsAt = new Date(at.getTime() + COOLING_OFF_DAYS * 86_400_000).toISOString();
      this.logAudit(
        "Release Cooling-Off Started",
        "BeneficiaryClaim",
        `Your notes go to your family on ${release.coolingOffEndsAt.slice(0, 10)} unless you stop it.`
      );
    }
    this.release = release;
    return { ...release };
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
      this.logAudit(
        "Release Date Moved",
        "BeneficiaryClaim",
        `We could not warn you until now, so your ${COOLING_OFF_DAYS} days start today. Your notes go to your family on ${endsAt.toISOString().slice(0, 10)} unless you stop it.`
      );
    }
  }

  /** A warning step reached at least one of the Owner's phones. */
  public markWarningPushed(step: string): void {
    if (!this.release) return;
    this.release = { ...this.release, pushedSteps: [...(this.release.pushedSteps ?? []), step] };
  }

  /** The Owner's veto (or a new code, or a check-in). The pieces are deleted. */
  public stopRelease(reason: string): ReleaseRecord | null {
    const stopped = this.release;
    if (!stopped || stopped.deliveredAt) return null;
    this.release = null;
    this.logAudit("Release Stopped", "BeneficiaryClaim", `${reason} The confirmations and their pieces were deleted.`);
    return stopped;
  }

  /** Closes a confirmation the other side never matched. */
  public expireLoneConfirmation(at: Date = clockNow()): ReleaseRecord | null {
    const r = this.release;
    if (!r || r.coolingOffEndsAt || r.deliveredAt) return null;
    if (at.getTime() - new Date(r.startedAt).getTime() < LONE_CONFIRMATION_DAYS * 86_400_000) return null;
    this.release = null;
    this.logAudit(
      "Release Confirmation Expired",
      "BeneficiaryClaim",
      `Nobody from the other side confirmed within ${LONE_CONFIRMATION_DAYS} days. The piece was deleted.`
    );
    return r;
  }

  /** Delivery is done: forget every piece. Only the dates remain. */
  public markDelivered(at: Date = clockNow()): void {
    if (!this.release) return;
    const { witness, beneficiary } = this.release;
    this.release = {
      ...this.release,
      deliveredAt: at.toISOString(),
      witness: witness && { ...witness, piece: "" },
      beneficiary: beneficiary && { ...beneficiary, piece: "" },
    };
    if (this.handover) this.handover = { ...this.handover, serverPiece: "" };
    this.logAudit("Notes Delivered", "BeneficiaryClaim", "Every Beneficiary was sent their PDF and the code. All pieces were deleted.");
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
function withoutNoteTitle<T extends { details: string }>(entry: T): T {
  if (!TITLED_ENTRY.test(entry.details)) return entry;
  return { ...entry, details: entry.details.replace(/ '[\s\S]*'/, " (title removed)") };
}

export interface VaultSnapshot {
  vaultItems: VaultItemRecord[];
  beneficiaries: BeneficiaryRecord[];
  witnesses: WitnessRecord[];
  handover?: HandoverRecord | null;
  familyCopies?: FamilyCopyRecord[];
  release?: ReleaseRecord | null;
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
