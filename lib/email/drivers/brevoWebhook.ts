import { timingSafeEqual } from "node:crypto";
import type { DeliveryReport, DeliveryResult, DeliveryWebhook } from "../types";
import { sha256 } from "../../auth/secrets";

/**
 * Brevo's transactional webhook (developers.brevo.com/docs/transactional-webhooks).
 *
 * Brevo does not sign its calls. What it offers (docs/secured-webhooks, and
 * "Create outbound webhooks" in its help centre) is to send a secret of ours
 * with each one: a token in the Authorization header, a user name and
 * password in the address, or any header we name. We take the token, as
 * `Authorization: Bearer`, or in a header of our own for a webhook set up
 * that way. Nothing else is accepted.
 */
const TOKEN_HEADER = "x-legacrypt-webhook-token";

/** `openssl rand -hex 32` gives 64. Anything much shorter could be guessed. */
const MIN_TOKEN_LENGTH = 32;

/** Brevo's names for the events we act on. The rest (sent, opened, clicked...) say nothing about arrival. */
const RESULTS: Record<string, DeliveryResult> = {
  delivered: "delivered",
  soft_bounce: "soft_bounce",
  hard_bounce: "hard_bounce",
  invalid_email: "invalid_address",
  blocked: "blocked",
  spam: "spam",
  unsubscribed: "unsubscribed",
};

const str = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

function toReport(event: unknown, received: Date): DeliveryReport | null {
  const body = (event && typeof event === "object" ? event : {}) as Record<string, unknown>;
  const name = str(body.event) ?? "";
  const result = Object.hasOwn(RESULTS, name) ? RESULTS[name] : undefined;
  const messageId = str(body["message-id"]);
  const email = str(body.email);
  if (!result || !messageId || !email) return null;
  // ts_event: "time stamp in seconds GMT of when the webhook event occurred".
  // `date` is in the Brevo account's own time zone, so it is no use here.
  const seconds = [body.ts_event, body.ts].map(Number).find((n) => Number.isFinite(n) && n > 0 && n < 1e11);
  return {
    // `id` in the body is the webhook's id, the same for every event. This is
    // what one event has to itself, and a repeat of it carries the same.
    id: ["brevo", messageId, name, seconds ?? ""].join(":"),
    messageId,
    email,
    result,
    at: seconds ? new Date(seconds * 1000) : received,
    reason: str(body.reason),
  };
}

export function brevoWebhook(token: string | undefined): DeliveryWebhook {
  const secret = token?.trim() ?? "";
  const ready = secret.length >= MIN_TOKEN_LENGTH;
  return {
    ready,
    notReadyReason: ready ? undefined : `BREVO_WEBHOOK_TOKEN is ${secret ? "too short" : "not set"}.`,

    accepts(headers) {
      const given = headers.get("authorization")?.match(/^Bearer\s+(\S+)\s*$/i)?.[1] ?? headers.get(TOKEN_HEADER)?.trim();
      if (!ready || !given) return false;
      // Hashed first: both sides are then the same length, whatever was sent.
      return timingSafeEqual(Buffer.from(sha256(given)), Buffer.from(sha256(secret)));
    },

    read(rawBody, received) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return null;
      }
      if (!parsed || typeof parsed !== "object") return null;
      // "Send by batch" posts a list of events instead of one.
      return (Array.isArray(parsed) ? parsed : [parsed]).flatMap((event) => toReport(event, received) ?? []);
    },
  };
}
