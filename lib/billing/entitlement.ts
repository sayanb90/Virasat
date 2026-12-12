/**
 * legaCrypt - Entitlement: what an account may do, given billing and liveness.
 *
 * A pure decision function: no clock, no store, no payment provider. Billing
 * events and liveness signals go in; the next state comes out. Wiring it to
 * accounts and to the Razorpay webhook is SCRUM-84. Keeping the logic apart
 * lets the rules be tested to exhaustion before any money moves.
 *
 * The rules come from the Release, entitlement and billing plan (Notion),
 * section 4. The governing principle is that uncertainty resolves to HOLD:
 * keep the data, do not release, keep trying. Never delete, never release on
 * a guess. Five invariants follow, and tests/unit/entitlement.test.ts and
 * features/17_entitlement.feature check each one:
 *
 *   1. Non-payment never deletes data.
 *   2. Non-payment never stops an escalation or a release.
 *   3. A release never fires on a timer alone with nobody contacted.
 *   4. Billing attempts stop on reaching `preserved` or `released`
 *      (and on `archived`: nothing is owed for a read-only account whose
 *      Owner said they are finished).
 *   5. The Owner's veto wins from any state until the release has happened.
 *
 * Entitlement never drives the escalation ladder or the release rule. Those
 * run on the Owner's check-ins (lib/state/heartbeatMachine.ts) and the two
 * confirmations (lib/handover/release.ts), whatever the account owes. This
 * module only says what the account may do and whether to keep billing it.
 */

export type EntitlementState =
  /** Paid, full access. */
  | "active"
  /** A payment failed, reminders running, full access. */
  | "past_due"
  /** Reminders exhausted, the Owner is still checking in: read-only, keep asking. */
  | "grace"
  /** Reminders exhausted and the Owner is silent: read-only, escalation runs, billing stops. */
  | "preserved"
  /** Someone asserted the Owner is alive and finished: read-only, release off for good. */
  | "archived"
  /** The handover completed. */
  | "released";

export const ENTITLEMENT_STATES: readonly EntitlementState[] = [
  "active",
  "past_due",
  "grace",
  "preserved",
  "archived",
  "released",
];

/** Who may say "alive and finished". Silence never does. */
export type FinishedBy = "owner" | "witness" | "beneficiary";

export type EntitlementEvent =
  /** A verified payment arrived: a charge, a renewal, a lifetime purchase. */
  | { type: "paid" }
  /** A verified payment failed. */
  | { type: "payment_failed" }
  /**
   * Reminders ran out. `inEscalation` is what the heartbeat says right now.
   * "unknown" (the heartbeat could not be read) holds, as an Owner in
   * escalation does: wrongly treating a silent Owner as active is the costly
   * mistake.
   */
  | { type: "dunning_exhausted"; inEscalation: boolean | "unknown" }
  /** The Owner stopped checking in and the escalation ladder has started. */
  | { type: "entered_escalation" }
  /** The Owner checked in or vetoed a release: proof of life. */
  | { type: "owner_alive" }
  /** Someone asserted, deliberately, that the Owner is alive and finished. */
  | { type: "asserted_finished"; by: FinishedBy }
  /**
   * The handover completed. The release module reports what it actually
   * saw; this module refuses to believe a release that lacks any of them.
   */
  | {
      type: "release_completed";
      witnessConfirmed: boolean;
      beneficiaryConfirmed: boolean;
      /** The Owner was warned on every channel during the cooling-off window. */
      ownerWarned: boolean;
    };

export interface TransitionOptions {
  /**
   * A lifetime purchase has nothing to renew, so no payment can fail and
   * nothing can lapse. Failure events are ignored for it.
   */
  lifetime?: boolean;
}

export interface TransitionResult {
  state: EntitlementState;
  changed: boolean;
  /** Set when the event was refused or ignored on purpose, and why. */
  note?: string;
}

const same = (state: EntitlementState, note?: string): TransitionResult => ({ state, changed: false, note });
const to = (from: EntitlementState, next: EntitlementState): TransitionResult => ({
  state: next,
  changed: next !== from,
});

export function transition(
  state: EntitlementState,
  event: EntitlementEvent,
  opts: TransitionOptions = {}
): TransitionResult {
  // Two absorbing states. Nothing a payment, a failure or a late signal says
  // changes them; the one that can still arrive is a release into `released`,
  // handled below for `archived` only to be refused.
  if (state === "released") return same(state, "released is final");

  switch (event.type) {
    case "paid":
      if (state === "archived") return same(state, "archived accounts are not billed");
      // A payment is a deliberate human act. It restores access, but it does
      // not touch the escalation ladder or a release already under way:
      // those run on check-ins and confirmations, not on payment.
      return to(state, "active");

    case "payment_failed":
      if (opts.lifetime) return same(state, "a lifetime purchase cannot fail");
      return state === "active" ? to(state, "past_due") : same(state);

    case "dunning_exhausted":
      if (opts.lifetime) return same(state, "a lifetime purchase cannot lapse");
      if (state !== "past_due") return same(state);
      return to(state, event.inEscalation === false ? "grace" : "preserved");

    case "entered_escalation":
      // Someone who stopped paying in March can still die in June.
      return state === "grace" ? to(state, "preserved") : same(state);

    case "owner_alive":
      // The Owner's word wins. Alive but still unpaid, so back to asking.
      // It can never archive or release anything by itself.
      return state === "preserved" ? to(state, "grace") : same(state);

    case "asserted_finished":
      // Only ever asserted, never inferred, and only where billing had
      // already lapsed (a paying Owner who is done cancels instead).
      return state === "grace" || state === "preserved" ? to(state, "archived") : same(state);

    case "release_completed":
      if (state === "archived") return same(state, "release is permanently disabled once archived");
      if (!event.witnessConfirmed || !event.beneficiaryConfirmed) {
        return same(state, "a release needs a Witness and a Beneficiary");
      }
      if (!event.ownerWarned) return same(state, "a release needs the Owner to have been warned");
      return to(state, "released");
  }
}

export interface Effects {
  access: "full" | "read_only";
  /** May the server still try to take money? */
  billingAttempts: boolean;
  /** Do payment reminders go out? */
  paymentReminders: boolean;
  /** Does the escalation ladder keep running? */
  escalation: "runs" | "off" | "done";
  /** May a release happen? */
  release: "enabled" | "disabled" | "done";
  /** What happens to the stored data. There is no "delete": it is never done for non-payment. */
  data: "keep" | "retention_clock";
}

/** What an account in each state may do. The one place these are decided. */
export function effects(state: EntitlementState): Effects {
  switch (state) {
    case "active":
      return { access: "full", billingAttempts: true, paymentReminders: false, escalation: "runs", release: "enabled", data: "keep" };
    case "past_due":
      return { access: "full", billingAttempts: true, paymentReminders: true, escalation: "runs", release: "enabled", data: "keep" };
    case "grace":
      return { access: "read_only", billingAttempts: true, paymentReminders: true, escalation: "runs", release: "enabled", data: "keep" };
    case "preserved":
      return { access: "read_only", billingAttempts: false, paymentReminders: false, escalation: "runs", release: "enabled", data: "keep" };
    case "archived":
      return { access: "read_only", billingAttempts: false, paymentReminders: false, escalation: "off", release: "disabled", data: "keep" };
    case "released":
      return { access: "read_only", billingAttempts: false, paymentReminders: false, escalation: "done", release: "done", data: "retention_clock" };
  }
}
