/**
 * legaCrypt - Every time we tried to reach someone, and what came of it.
 *
 * If a family ever asks "did you really try to reach her?", this is the
 * answer. So it is append-only: an entry is never changed or removed, and
 * what the provider reports later about an email is a new entry that points
 * at the first. The one exception is an Owner who deletes their account:
 * everything about them goes (`forgetContacts`).
 *
 * What is recorded about the content is which message it was, never its
 * words: `kind` is the template's name, and `key` the message's own key
 * (lib/email/templates.ts, idempotencyKey), which names the step of the
 * ladder or the release it belonged to. Neither holds a code, a token or a
 * link. Who it was for is a role and an id, not a name or an address.
 *
 * Kept with the other stores (lib/persistence), so it survives a restart.
 */

import { randomBytes } from "node:crypto";
import { now } from "../auth/clock";
import { addressSentTo } from "../email/outbox";
import type { DeliveryReport, DeliveryResult } from "../email/types";

/** "other": an address with no account behind it, such as one signing up. */
export type ContactRole = "owner" | "witness" | "beneficiary" | "other";

/** Whom a message is for. `ownerId` is whose account it is about. */
export interface ContactPerson {
  role: ContactRole;
  id?: string;
  ownerId?: string;
}

export interface ContactAttempt extends ContactPerson {
  type: "attempt";
  entryId: string;
  at: string;
  channel: "email" | "push";
  kind: string;
  key: string;
  provider: string;
  /** The provider's id for the message, which its later reports carry. */
  messageId?: string;
  /** accepted: the provider took it. That is not yet "it arrived". */
  outcome: "accepted" | "refused";
  detail?: string;
}

export interface ContactReport {
  type: "report";
  entryId: string;
  /** When we were told. */
  at: string;
  /** When the provider says it happened. */
  occurredAt: string;
  reportId: string;
  /** The attempt it is about. Absent when the provider names a message we do not know. */
  attemptId?: string;
  messageId: string;
  result: DeliveryResult;
  detail?: string;
}

export type ContactEntry = Readonly<ContactAttempt> | Readonly<ContactReport>;

interface Store {
  /** Newest first, like the outbox. */
  entries: ContactEntry[];
  /** Reports already recorded: a repeated one changes nothing. */
  reported: Set<string>;
  byMessage: Map<string, Readonly<ContactAttempt>>;
  /** Keys of the alerts a phone accepted. */
  onPhone: Set<string>;
}

// On globalThis: see lib/state/mockDatabase.ts.
const g = globalThis as { __legacryptContacts?: Store };
const store: Store = (g.__legacryptContacts ??= { entries: [], reported: new Set(), byMessage: new Map(), onPhone: new Set() });

/** Providers write a message id with and without its angle brackets, for the same message. */
const bare = (messageId: string): string => messageId.trim().replace(/^<|>$/g, "");

/** A provider's explanation often quotes the address. The log keeps the reason only. */
function withoutAddresses(detail: string | undefined): string | undefined {
  return detail?.replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, "[address]").slice(0, 300);
}

/** Which message it was: the start of its key, and for a code what the code was for. */
function kindOf(key: string): string {
  const [name, purpose] = key.split(":");
  return name === "code" && purpose ? `code:${purpose}` : name;
}

function add(entry: ContactEntry): void {
  Object.freeze(entry);
  store.entries.unshift(entry);
  if (entry.type === "report") store.reported.add(entry.reportId);
  else {
    if (entry.messageId) store.byMessage.set(bare(entry.messageId), entry);
    if (entry.channel === "push" && entry.outcome === "accepted") store.onPhone.add(entry.key);
  }
}

const newId = () => `contact-${randomBytes(8).toString("hex")}`;

export function recordAttempt(
  attempt: Omit<ContactAttempt, "type" | "entryId" | "at" | "kind">,
  at: Date = now()
): void {
  const { role, id, ownerId, channel, key, provider, messageId, outcome, detail } = attempt;
  add({
    type: "attempt", entryId: newId(), at: at.toISOString(), role, id, ownerId,
    channel, kind: kindOf(key), key, provider, messageId, outcome, detail: withoutAddresses(detail),
  });
}

export function recordReport(report: DeliveryReport, at: Date = now()): void {
  add({
    type: "report", entryId: newId(), at: at.toISOString(), occurredAt: report.at.toISOString(), reportId: report.id,
    attemptId: attemptFor(report.messageId)?.entryId, messageId: report.messageId, result: report.result, detail: withoutAddresses(report.reason),
  });
}

export const alreadyReported = (reportId: string): boolean => store.reported.has(reportId);

export const attemptFor = (messageId: string): Readonly<ContactAttempt> | undefined => store.byMessage.get(bare(messageId));

/** True once an alert with this key was accepted for at least one of the Owner's phones. */
export const reachedPhone = (key: string): boolean => store.onPhone.has(key);

export function listContacts(): ContactEntry[] {
  return [...store.entries];
}

export function restoreContacts(entries: ContactEntry[] = []): void {
  store.entries.length = 0;
  store.reported.clear();
  store.byMessage.clear();
  store.onPhone.clear();
  for (const entry of [...entries].reverse()) add(entry);
}

/**
 * For account deletion: removes every attempt made for this Owner's account
 * and what was reported about it. `addresses` also finds the emails sent
 * before there was an account, such as the sign-up code. The log holds no
 * addresses, so the outbox is asked: call this before clearing that. Entries
 * another Owner's account made to the same address are theirs, and stay.
 */
export function forgetContacts(ownerId: string, addresses: Iterable<string>): void {
  const theirs = new Set([...addresses].map((a) => a.trim().toLowerCase()));
  const gone = new Set<string>();
  for (const e of store.entries) {
    if (e.type !== "attempt") continue;
    const sentTo = e.ownerId ? undefined : addressSentTo(e.key)?.toLowerCase();
    if (e.ownerId === ownerId || (sentTo && theirs.has(sentTo))) gone.add(e.entryId);
  }
  restoreContacts(store.entries.filter((e) => !gone.has(e.type === "attempt" ? e.entryId : (e.attemptId ?? ""))));
}

/** Called by the gated test-reset route so specs do not leak into each other. */
export const resetContacts = (): void => restoreContacts();
