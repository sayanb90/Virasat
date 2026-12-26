/**
 * legaCrypt - Billing.
 *
 * Driver is chosen by environment, defaulting to `stub`: a deployment that
 * has not been configured moves no money rather than half-configuring itself
 * against a live provider.
 *
 * Configuration:
 *   BILLING_DRIVER            stub (default) | razorpay
 *   RAZORPAY_KEY_ID           when BILLING_DRIVER=razorpay
 *   RAZORPAY_KEY_SECRET       when BILLING_DRIVER=razorpay
 *   RAZORPAY_WEBHOOK_SECRET   set separately in the Razorpay dashboard
 *   STUB_WEBHOOK_SECRET       optional, for the stub driver's own signatures
 *
 * Prices and plans are in ./plans.ts; what a payment or a failure does to an
 * account is in ./apply.ts, by the rules in ./entitlement.ts.
 */

import { after } from "next/server";
import { requestPersist } from "../persistence/signal";
import { applyBillingEvent } from "./apply";
import { createRazorpayDriver } from "./drivers/razorpay";
import { createStubDriver } from "./drivers/stub";
import { runBillingFollowUps } from "./followups";
import { alreadyApplied, record } from "./ledger";
import type { BillingDriver, BillingEvent, BillingResult } from "./types";

export function resolveDriver(): BillingDriver {
  switch ((process.env.BILLING_DRIVER ?? "stub").toLowerCase()) {
    case "razorpay":
      return createRazorpayDriver({
        keyId: process.env.RAZORPAY_KEY_ID,
        keySecret: process.env.RAZORPAY_KEY_SECRET,
        webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
      });
    case "stub":
      return createStubDriver(process.env.STUB_WEBHOOK_SECRET);
    default:
      // An unrecognised driver is a configuration mistake. Falling back to
      // the stub would hide it, and hiding it means a deployment that
      // silently takes no money.
      return {
        name: `unknown:${process.env.BILLING_DRIVER}`,
        ready: false,
        notReadyReason: `BILLING_DRIVER="${process.env.BILLING_DRIVER}" is not a driver. Use stub or razorpay.`,
        async createCheckout() {
          return { ok: false, error: "No billing driver configured." };
        },
        async createPaymentLink() {
          return { ok: false, error: "No billing driver configured." };
        },
        async createSubscription() {
          return { ok: false, error: "No billing driver configured." };
        },
        async fetchSubscription() {
          return { ok: false, error: "No billing driver configured." };
        },
        async cancelSubscription() {
          return { ok: false, error: "No billing driver configured." };
        },
        verifyWebhook() {
          return { ok: false, error: "No billing driver configured." };
        },
      };
  }
}

export interface BillingStatus {
  driver: string;
  ready: boolean;
  reason?: string;
}

/** Reports configuration shape. Never a key, not even a prefix. */
export function billingStatus(): BillingStatus {
  const driver = resolveDriver();
  return { driver: driver.name, ready: driver.ready, reason: driver.notReadyReason };
}

/**
 * True when a real gateway is configured. The stub reports ready so tests can
 * sign webhooks, but it moves no money, so it never counts as billing.
 */
export function billingIsOn(): boolean {
  const { ready, driver } = billingStatus();
  return ready && driver !== "stub";
}

export type WebhookOutcome =
  | { ok: true; event: BillingEvent; replayed: boolean; matched: boolean }
  | { ok: false; status: number; error: string };

/**
 * Runs the work an event left behind (stopping billing, asking an Owner if
 * they are well) once the webhook has been answered, so a slow provider
 * never makes us time out and be retried. Outside a request (the check-in
 * job, tests) it simply runs; the job retries whatever fails.
 */
function scheduleFollowUps(userId: string, driver: BillingDriver): void {
  const run = () =>
    runBillingFollowUps(userId, driver)
      .then((r) => {
        for (const e of r.errors) console.warn(`[billing] ${e}`);
      })
      .catch((err: Error) => console.warn(`[billing] follow-up failed: ${err.message}`))
      .finally(requestPersist);
  try {
    after(run);
  } catch {
    void run();
  }
}

/**
 * Verifies, de-duplicates and applies an incoming webhook.
 *
 * Returns a status so the route can answer correctly: a bad signature is 401
 * and must not be retried; a verified event is 200 whether or not it
 * changed anything. A verified event with no account to apply to is also
 * 200: providers disable a webhook that fails for a day, and retrying an
 * event nobody here owns would never succeed. It stays open in the ledger,
 * marked unmatched, so it can still be applied once the link exists.
 */
export function handleWebhook(rawBody: string, headers: Headers): WebhookOutcome {
  const driver = resolveDriver();

  if (!driver.ready) {
    return { ok: false, status: 503, error: driver.notReadyReason ?? "Billing is not configured." };
  }

  const verified: BillingResult<BillingEvent> = driver.verifyWebhook(rawBody, headers);
  if (!verified.ok || !verified.data) {
    record({
      eventId: `unverified-${Date.now()}`,
      type: "unknown",
      outcome: "rejected",
      detail: verified.error,
      at: new Date().toISOString(),
    });
    return { ok: false, status: 401, error: verified.error ?? "Webhook did not verify." };
  }

  const event = verified.data;
  const at = new Date();

  if (alreadyApplied(event.id)) {
    record({ eventId: event.id, type: event.type, reference: event.reference, outcome: "replayed", at: at.toISOString() });
    return { ok: true, event, replayed: true, matched: true };
  }

  let result;
  try {
    result = applyBillingEvent(event, at);
  } catch (err) {
    // Not recorded as applied, so the provider's retry is processed. 5xx.
    record({
      eventId: event.id,
      type: event.type,
      reference: event.reference,
      outcome: "rejected",
      detail: `Could not apply: ${err instanceof Error ? err.message : String(err)}`,
      at: at.toISOString(),
    });
    return { ok: false, status: 500, error: "The event could not be applied. It will be retried." };
  }

  record({
    eventId: event.id,
    type: event.type,
    reference: event.reference,
    outcome: result.outcome,
    detail: result.detail,
    at: at.toISOString(),
  });
  requestPersist();
  if (result.outcome === "applied") scheduleFollowUps(result.userId, driver);
  return { ok: true, event, replayed: false, matched: result.outcome !== "unmatched" };
}

export { listLedger, resetLedger, alreadyApplied } from "./ledger";
export { applyBillingEvent, applyLiveEvent, syncLiveness } from "./apply";
export { ensureBillingAccount, getBillingAccount } from "./accounts";
export { runAllBillingFollowUps, runBillingFollowUps } from "./followups";
export type { BillingDriver, BillingEvent, Money, PlanRef } from "./types";
