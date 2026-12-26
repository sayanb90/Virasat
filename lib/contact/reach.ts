/**
 * legaCrypt - Do our emails arrive at this address?
 *
 * legaCrypt reads silence as a sign that something may have happened to the
 * Owner. That is only fair while our emails arrive. So what the email
 * provider reports about an address is kept with the person whose address it
 * is, and everything that would act on silence asks here first.
 *
 * Pure: a report in, the new state out. Reports can arrive late, twice or
 * in the wrong order, so the time the provider gives decides, not the order
 * of arrival.
 */

import type { DeliveryReport, DeliveryResult } from "../email/types";

/** What is known about one address. Kept with the person, never in a list of addresses. */
export interface Reach {
  /** The address this is about: once the person's address changes, none of it counts. */
  email: string;
  /** The newest email that arrived. */
  deliveredAt?: string;
  /** The newest sign that emails there do not arrive. */
  failedAt?: string;
  /** Emails since the last one that arrived which a mailbox turned away for now. */
  soft?: Array<{ messageId: string; at: string }>;
}

/** The email did not arrive, and trying again will not help. */
export const NEVER_ARRIVED: ReadonlySet<DeliveryResult> = new Set(["hard_bounce", "invalid_address", "blocked"]);

/** It arrived, but the provider sends nothing more to someone who did this. */
const NO_MORE: ReadonlySet<DeliveryResult> = new Set(["spam", "unsubscribed"]);

/**
 * One soft bounce is a full mailbox or a server that was down. This many
 * different emails in a row, none arriving, is an address that does not work.
 */
export const SOFT_BOUNCES_IN_A_ROW = 3;

export const sameAddress = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

const later = (a: string | undefined, b: string): string => (a && a > b ? a : b);

export function nextReach(before: Reach | undefined, email: string, report: DeliveryReport): Reach {
  const reach: Reach = before && sameAddress(before.email, email) ? { ...before } : { email };
  const at = report.at.toISOString();

  if (report.result === "delivered") {
    reach.deliveredAt = later(reach.deliveredAt, at);
  } else if (NEVER_ARRIVED.has(report.result) || NO_MORE.has(report.result)) {
    reach.failedAt = later(reach.failedAt, at);
  } else if (!reach.soft?.some((s) => s.messageId === report.messageId)) {
    reach.soft = [...(reach.soft ?? []), { messageId: report.messageId, at }].slice(-SOFT_BOUNCES_IN_A_ROW);
  }

  const { deliveredAt } = reach;
  if (deliveredAt) reach.soft = reach.soft?.filter((s) => s.at > deliveredAt);
  if (reach.soft && reach.soft.length >= SOFT_BOUNCES_IN_A_ROW) {
    reach.failedAt = later(reach.failedAt, reach.soft.map((s) => s.at).sort().at(-1)!);
  }
  return reach;
}

/** True while we know that emails to this address do not arrive. Knowing nothing is not knowing that. */
export function notArriving(reach: Reach | undefined, email: string): boolean {
  if (!reach?.failedAt || !sameAddress(reach.email, email)) return false;
  // At the same second, the bad news counts.
  return !reach.deliveredAt || reach.deliveredAt <= reach.failedAt;
}
