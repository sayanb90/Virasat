/**
 * legaCrypt - Reading why a payment failed.
 *
 * The Release, entitlement and billing plan (Notion), section 6: a failed
 * payment is evidence about whether the Owner is alive, and the reasons are
 * not equivalent.
 *
 *   card expired        benign, happens to everyone
 *   insufficient funds  ambiguous: an empty account or a frozen one
 *   mandate revoked     someone acted: a living person, or an executor
 *   account closed      in India a bank told of a death freezes the account
 *
 * Pure: text in, a reading out. What the reading *does* is decided in
 * ./apply.ts, and it is deliberately small. A reading never moves an
 * entitlement state and never starts or advances a release; the most it
 * can do is ask the Owner, once, to say they are well. Uncertainty holds.
 *
 * The matching is on the words a gateway puts in its failure reason and
 * description. Those words were not checked against real Razorpay payloads
 * (the build network blocks razorpay.com), so an unrecognised reason reads
 * as "unknown", which raises no concern at all.
 */

export type FailureKind =
  | "card_expired"
  | "insufficient_funds"
  | "mandate_revoked"
  | "account_closed"
  | "other"
  | "unknown";

/** How strongly a failure suggests something has happened to the Owner. */
export type Concern = "none" | "weak" | "strong";

export interface FailureReading {
  kind: FailureKind;
  concern: Concern;
}

const RULES: Array<{ kind: FailureKind; concern: Concern; pattern: RegExp }> = [
  // Order matters: the first match wins, strongest signals first.
  {
    kind: "account_closed",
    concern: "strong",
    // "account is frozen", "account has been closed", "frozen account", "customer deceased".
    pattern: /account[^.|]{0,30}?(clos|frozen|freez|block|dormant|inactive|deceased)|(frozen|closed|blocked)[\s_-]*account|deceased/i,
  },
  {
    kind: "mandate_revoked",
    concern: "strong",
    // "mandate has been revoked by the bank", "emandate cancelled", "revoked the mandate".
    pattern: /mandate[^.|]{0,30}?(revok|cancel|reject|paus|inactive|not[\s_-]*active|expired)|(revok|cancel)[^.|]{0,20}?mandate/i,
  },
  {
    kind: "card_expired",
    concern: "weak",
    pattern: /card[\s_-]*(has[\s_-]*)?expired|expired[\s_-]*card|card[\s_-]*expiry/i,
  },
  {
    kind: "insufficient_funds",
    concern: "weak",
    pattern: /insufficient[\s_-]*(funds?|balance)|low[\s_-]*balance|not[\s_-]*enough[\s_-]*(funds?|balance)/i,
  },
];

export function readFailure(reason: string | undefined | null): FailureReading {
  const text = (reason ?? "").trim();
  if (!text) return { kind: "unknown", concern: "none" };
  for (const rule of RULES) {
    if (rule.pattern.test(text)) return { kind: rule.kind, concern: rule.concern };
  }
  // Declined, authentication failed, a network timeout: says nothing about the person.
  return { kind: "other", concern: "none" };
}
