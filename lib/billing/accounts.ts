/**
 * legaCrypt - What each Owner has with billing.
 *
 * One record per Owner: their entitlement state (lib/billing/entitlement.ts),
 * the provider ids that link a webhook back to them, and a short history of
 * why the state is what it is. No card data, ever: only the provider's ids.
 *
 * In memory like the other stores, saved with them (lib/persistence). A
 * billing record that emptied on restart would forget who had paid.
 *
 * Nothing here decides anything. ./apply.ts reads an event and moves a
 * record; this file only keeps them and finds one.
 */

import { randomBytes } from "node:crypto";
import type { EntitlementState } from "./entitlement";
import type { Market, PlanKey } from "./plans";
import type { FailureReading } from "./triage";

export interface BillingHistoryEntry {
  at: string;
  /** What happened: a provider event name, or "liveness", "release". */
  cause: string;
  from: EntitlementState;
  to: EntitlementState;
  note?: string;
}

export interface Checkout {
  plan: PlanKey;
  market: Market;
  /** The provider's subscription or payment link. */
  providerId: string;
  /** The provider's page where it is paid. */
  url: string;
  at: string;
}

export interface BillingAccount {
  userId: string;
  /**
   * Opaque, ours, sent to the provider in its notes and echoed back on every
   * webhook. Not the user id: the provider has no business knowing it.
   */
  reference: string;
  state: EntitlementState;
  /** A lifetime purchase has nothing to renew, so nothing can lapse. */
  lifetime: boolean;
  /** What the Owner has, once a payment for it arrived. */
  plan?: PlanKey;
  market?: Market;
  /**
   * What they are about to buy: made when they choose a plan, and only turned
   * into `plan` when the provider says it is paid (or its mandate approved).
   */
  checkout?: Checkout;
  /** The end of the time they have paid for, epoch seconds. None for a lifetime purchase. */
  paidUntil?: number;
  providerSubscriptionId?: string;
  /** Set once the provider is no longer billing that subscription, so it is not cancelled twice. */
  subscriptionEndedAt?: string;
  /** Subscriptions a newer one replaced, still to be cancelled at the provider, so nobody pays twice. */
  replaced?: string[];
  /** Provider time of the latest payment and failure, epoch seconds. Stop stale events. */
  lastPaidAt?: number;
  lastFailedAt?: number;
  lastFailure?: { at: string; reason?: string; reading: FailureReading };
  /**
   * The provider is still billing someone whose account no longer allows it
   * (preserved, archived, released). Cleared when the provider confirms the
   * cancellation; the check-in job keeps retrying until then.
   */
  cancelPending: boolean;
  /** A strong failure reading is waiting to ask the Owner whether they are well. */
  concernPending: boolean;
  /** When the Owner was last asked because of one, so a retried failure does not nag. */
  concernRaisedAt?: string;
  history: BillingHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

const HISTORY_LIMIT = 50;

// On globalThis: see lib/state/mockDatabase.ts.
const g = globalThis as { __legacryptBilling?: Map<string, BillingAccount> };
const accounts = (g.__legacryptBilling ??= new Map<string, BillingAccount>());

export function getBillingAccount(userId: string): BillingAccount | undefined {
  return accounts.get(userId);
}

export function allBillingAccounts(): BillingAccount[] {
  return [...accounts.values()];
}

/**
 * The record for an Owner, made on first use. A new record is `active`: an
 * Owner who has never been billed is not past due, and while billing is off
 * every Owner keeps full access.
 */
export function ensureBillingAccount(userId: string, at: Date = new Date()): BillingAccount {
  let account = accounts.get(userId);
  if (!account) {
    const iso = at.toISOString();
    account = {
      userId,
      reference: `lc_${randomBytes(12).toString("hex")}`,
      state: "active",
      lifetime: false,
      cancelPending: false,
      concernPending: false,
      history: [],
      createdAt: iso,
      updatedAt: iso,
    };
    accounts.set(userId, account);
  }
  return account;
}

/** The record a webhook belongs to: by our reference first, then by subscription id. */
export function findBillingAccount(link: { reference?: string; providerSubscriptionId?: string }): BillingAccount | undefined {
  for (const a of accounts.values()) {
    if (link.reference && a.reference === link.reference) return a;
  }
  for (const a of accounts.values()) {
    if (link.providerSubscriptionId && a.providerSubscriptionId === link.providerSubscriptionId) return a;
  }
  return undefined;
}

export function addHistory(account: BillingAccount, entry: BillingHistoryEntry): void {
  account.history.push(entry);
  if (account.history.length > HISTORY_LIMIT) account.history.splice(0, account.history.length - HISTORY_LIMIT);
  account.updatedAt = entry.at;
}

export function forgetBillingAccount(userId: string): void {
  accounts.delete(userId);
}

export function resetBillingAccounts(): void {
  accounts.clear();
}

export function snapshotBillingAccounts(): BillingAccount[] {
  return [...accounts.values()].map((a) => structuredClone(a));
}

export function restoreBillingAccounts(list: BillingAccount[] | undefined): void {
  accounts.clear();
  for (const a of list ?? []) accounts.set(a.userId, a);
}
