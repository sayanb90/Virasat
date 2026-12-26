/**
 * legaCrypt - The contact log, as the Owner reads it in the security log.
 *
 * One entry for each time we tried to reach the Owner or someone they
 * named, with what is known about whether it arrived. The words are in
 * lib/state/activity.ts.
 */

import type { ActivityEvent, ActivityRecord, ARRIVAL, AuditLogRecord } from "../state/activity";
import type { MockZeroKnowledgeDatabase } from "../state/mockDatabase";
import type { DeliveryResult } from "../email/types";
import { listContacts, type ContactAttempt, type ContactReport } from "./log";

type Arrival = keyof typeof ARRIVAL;

const ARRIVED_AS: Record<DeliveryResult, Arrival> = {
  delivered: "arrived",
  soft_bounce: "notNow",
  hard_bounce: "notArrived",
  invalid_address: "notArrived",
  blocked: "notArrived",
  spam: "unwanted",
  unsubscribed: "unwanted",
};

/** Messages that ask the Owner whether they are well. The rest, but for a warning, are about their account. */
const ASKING = new Set(["ladder", "push-ladder", "billing-concern"]);
const WARNING = new Set(["release-warning", "push-release-warning"]);

function eventFor(a: ContactAttempt, vault: MockZeroKnowledgeDatabase): { event: ActivityEvent; facts?: { name: string } } {
  if (a.role === "witness" || a.role === "beneficiary") {
    const person = vault.holdersOf(a.role).find((p) => p.id === a.id);
    if (!person) return { event: "someoneWrittenTo" };
    return { event: a.role === "witness" ? "witnessWrittenTo" : "beneficiaryWrittenTo", facts: { name: person.name } };
  }
  const topic = ASKING.has(a.kind) ? "asked" : WARNING.has(a.kind) ? "warned" : "account";
  return { event: `${topic}${a.channel === "push" ? "ByPhone" : "ByEmail"}` };
}

/** Every attempt made for this Owner's account, newest first. */
export function contactActivity(ownerId: string, vault: MockZeroKnowledgeDatabase): ActivityRecord[] {
  const contacts = listContacts();
  const latest = new Map<string, ContactReport>();
  for (const e of contacts) {
    if (e.type !== "report" || !e.attemptId) continue;
    const known = latest.get(e.attemptId);
    if (!known || e.occurredAt > known.occurredAt) latest.set(e.attemptId, e);
  }

  const out: ActivityRecord[] = [];
  const refusedToday = new Set<string>();
  for (const e of contacts) {
    if (e.type !== "attempt" || e.ownerId !== ownerId) continue;
    if (e.outcome === "refused") {
      // Tried again every hour while a provider is down: one line a day will do.
      const today = [e.at.slice(0, 10), e.channel, e.kind, e.id].join();
      if (refusedToday.has(today)) continue;
      refusedToday.add(today);
    }
    const report = latest.get(e.entryId);
    const arrival = e.outcome === "refused" ? "notSent" : report && ARRIVED_AS[report.result];
    out.push({ id: e.entryId, at: e.at, ...eventFor(e, vault), ...(arrival ? { arrival } : {}) });
  }
  return out;
}

/** Both lists in one, newest first. Entries of the same moment keep their order. */
export function byTime(...lists: AuditLogRecord[][]): AuditLogRecord[] {
  const when = (e: AuditLogRecord) => Date.parse("event" in e ? e.at : e.timestamp) || 0;
  return lists.flat().sort((a, b) => when(b) - when(a));
}
