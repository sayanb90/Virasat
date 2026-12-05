/**
 * Virasat - In-Memory Zero-Knowledge Database Engine
 * Simulates Supabase PostgreSQL + S3 Blob Storage.
 * Security Contract: Stores ONLY base64/hex ciphertext blobs, salt, IVs, and encrypted beneficiary envelopes.
 * Server has ZERO ACCESS to plaintext data, passphrases, or master keys.
 */

import { now as clockNow } from "../auth/clock";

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
  encryptedChestKeyHex: string; // K_chest encrypted with K_master
  createdAt: string;
  updatedAt: string;
  assignedBeneficiaryIds: string[];
}

export interface BeneficiaryRecord {
  id: string;
  name: string;
  relationship: string;
  email: string;
  publicKeyPem: string;
  privateKeyPem?: string; // Stored in demo mode so reviewer can simulate beneficiary claim easily
  status: "Active" | "Pending Key Verification" | "Access Granted";
  createdAt: string;
}

export interface BeneficiaryEnvelopeRecord {
  id: string;
  vaultItemId: string;
  beneficiaryId: string;
  encryptedChestKeyHex: string; // E_ben(K_chest)
  createdAt: string;
}

export interface WitnessRecord {
  id: string;
  name: string;
  email: string;
  /** Green in the UI only once the person has accepted. */
  status: "Invited" | "Accepted";
  /** Opaque token carried by the invite link. */
  inviteToken: string;
  createdAt: string;
  acceptedAt?: string;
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
  witnessesEnabled: boolean;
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
  private envelopes: Map<string, BeneficiaryEnvelopeRecord> = new Map();
  private auditLogs: AuditLogRecord[] = [];
  private witnesses: Map<string, WitnessRecord> = new Map();
  private settings: AccountSettings = {
    checkInCycleDays: 365,
    vacationUntil: null,
    vacationStartedAt: null,
    witnessesEnabled: true,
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
    this.logAudit(
      "Beneficiary Added",
      "Crypto",
      `Registered beneficiary ${ben.name} with RSA Public Key for envelope encryption.`
    );
    return ben;
  }

  public deleteBeneficiary(id: string): boolean {
    const ben = this.beneficiaries.get(id);
    if (ben) {
      this.beneficiaries.delete(id);
      this.logAudit("Beneficiary Removed", "Crypto", `Removed beneficiary ${ben.name}`);
      return true;
    }
    return false;
  }

  // Envelopes: E_ben(K_chest)
  public getEnvelopes(): BeneficiaryEnvelopeRecord[] {
    return Array.from(this.envelopes.values());
  }

  public setEnvelope(envelope: BeneficiaryEnvelopeRecord) {
    this.envelopes.set(envelope.id, envelope);
    this.logAudit(
      "Chest Key Envelope Bound",
      "Crypto",
      `Bound encrypted chest key envelope E_ben(K_chest) to beneficiary ${envelope.beneficiaryId}`
    );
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
    this.logAudit(
      "Witness Invited",
      "Heartbeat",
      `Invited ${witness.email} to vouch for this account.`
    );
    return witness;
  }

  public acceptWitness(inviteToken: string): WitnessRecord | null {
    const witness = this.getWitnesses().find((f) => f.inviteToken === inviteToken);
    if (!witness) return null;
    if (witness.status === "Accepted") return witness;

    const accepted: WitnessRecord = {
      ...witness,
      status: "Accepted",
      acceptedAt: new Date().toISOString(),
    };
    this.witnesses.set(accepted.id, accepted);
    this.logAudit(
      "Witness Accepted",
      "Heartbeat",
      `${accepted.email} accepted and can now confirm your wellbeing.`
    );
    return accepted;
  }

  public deleteWitness(id: string): boolean {
    const witness = this.witnesses.get(id);
    if (!witness) return false;
    this.witnesses.delete(id);
    this.logAudit("Witness Removed", "Heartbeat", `Removed ${witness.email}.`);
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
    this.envelopes.clear();
    this.witnesses.clear();
    this.auditLogs = [];
    this.settings = {
      checkInCycleDays: 365,
      vacationUntil: null,
      vacationStartedAt: null,
      witnessesEnabled: true,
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
      envelopes: [...this.envelopes.values()],
      witnesses: [...this.witnesses.values()],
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
    db.vaultItems = new Map(snap.vaultItems.map((x) => [x.id, x]));
    db.beneficiaries = new Map(snap.beneficiaries.map((x) => [x.id, x]));
    db.envelopes = new Map(snap.envelopes.map((x) => [x.id, x]));
    // Data saved before the rename to Witness kept them as trustedFriends.
    db.witnesses = new Map((snap.witnesses ?? snap.trustedFriends ?? []).map((x) => [x.id, x]));
    db.auditLogs = snap.auditLogs.map(withoutNoteTitle);
    const { trustedFriendsEnabled, ...settings } = snap.settings as AccountSettings & { trustedFriendsEnabled?: boolean };
    db.settings = { ...settings, witnessesEnabled: settings.witnessesEnabled ?? trustedFriendsEnabled ?? true };
    // simulatedElapsedDays in a snapshot is only a record of the day it was
    // taken; the clock is lastCheckInDate.
    db.lastCheckInDate = snap.lastCheckInDate;
    // Data saved before cycles had an id: the check-in date identifies the cycle.
    db.cycleId = snap.cycleId ?? `legacy:${snap.lastCheckInDate}`;
    return db;
  }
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
  envelopes: BeneficiaryEnvelopeRecord[];
  witnesses: WitnessRecord[];
  /** The same list, as data saved before the rename to Witness named it. */
  trustedFriends?: WitnessRecord[];
  auditLogs: AuditLogRecord[];
  settings: AccountSettings;
  simulatedElapsedDays: number;
  lastCheckInDate: string;
  cycleId?: string;
}

// On globalThis, not module scope: Next may bundle a module more than once
// (the routes, and instrumentation.ts that loads a snapshot at start-up),
// and every copy must see the same vaults.
const g = globalThis as { __virasatVaults?: Map<string, MockZeroKnowledgeDatabase> };
const vaults = (g.__virasatVaults ??= new Map<string, MockZeroKnowledgeDatabase>());

/** The vault of the signed-in user. Created on first use. */
export function vaultFor(userId: string): MockZeroKnowledgeDatabase {
  let vault = vaults.get(userId);
  if (!vault) {
    vault = new MockZeroKnowledgeDatabase();
    vaults.set(userId, vault);
  }
  return vault;
}

/**
 * Every vault, with its owner. Only for lookups that arrive without a
 * session by design — an invitation link opened by someone who is not a
 * Virasat user.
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
