import { createHash } from "node:crypto";
import type { EmailAddress, EmailDriver, EmailMessage, SendResult } from "../types";
import { brevoWebhook } from "./brevoWebhook";
import { postWithRetry, rateLimitedOrDown, realTransport, type Transport } from "../retry";

const ENDPOINT = "https://api.brevo.com/v3/smtp/email";

function party(a: EmailAddress): { email: string; name?: string } {
  return { email: a.email, ...(a.name ? { name: a.name } : {}) };
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Brevo will not take a message without an HTML body, and ours may have only
 * text (the text is mandatory, the HTML is not: types.ts). The HTML made here
 * says exactly what the text says, so no one is told less by reading either.
 */
export function htmlFromText(text: string): string {
  const paragraphs = text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`);
  return `<html><body>${paragraphs.join("")}</body></html>`;
}

/**
 * Brevo, "Transactional email" API. One authenticated POST, no SDK.
 *
 * It carries our idempotency key, hashed, in the IdempotencyKey header that
 * Brevo's reference documents, so the internal ids in our keys never appear
 * in a message's headers. A retry that Brevo recognises comes back as a
 * `duplicate_request` error, which means the first try was accepted, so it
 * counts as sent. How Brevo applies the key has not been confirmed against
 * the live API yet (the Runbook (Notion) §5.1 lists it among the checks).
 *
 * Brevo's help centre says an attachment should stay under 4 MB and a whole
 * message under 20 MB. The API reference states no limit. A family PDF is
 * kept under the 20 MB as an email carries it (lib/handover/limits.ts), but
 * can be over 4 MB. This driver
 * does not refuse a file itself: a message Brevo rejects for size stays open
 * in the outbox with Brevo's own reason in the log. EMAIL_ATTACHMENT_DRIVER
 * (lib/email/index.ts) sends messages with files through another provider.
 */
export function createBrevoDriver(
  apiKey: string | undefined,
  transport: Transport = realTransport,
  webhookToken?: string
): EmailDriver {
  return {
    name: "brevo",
    ready: Boolean(apiKey),
    delivers: true,
    notReadyReason: apiKey ? undefined : "BREVO_API_KEY is not set.",
    webhook: brevoWebhook(webhookToken),

    async send(message: EmailMessage, from: EmailAddress): Promise<SendResult> {
      if (!apiKey) return { ok: false, error: "BREVO_API_KEY is not set." };

      try {
        const res = await postWithRetry(
          transport,
          ENDPOINT,
          {
            method: "POST",
            headers: { "api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
              sender: party(from),
              to: [party(message.to)],
              subject: message.subject,
              textContent: message.text,
              htmlContent: message.html ?? htmlFromText(message.text),
              headers: { IdempotencyKey: createHash("sha256").update(message.idempotencyKey).digest("hex") },
              ...(message.attachments?.length
                ? { attachment: message.attachments.map((a) => ({ name: a.filename, content: a.contentBase64 })) }
                : {}),
            }),
          },
          { retryOn: rateLimitedOrDown, retryNetworkErrors: true }
        );

        const body = (await res.json().catch(() => null)) as { messageId?: string; code?: string; message?: string } | null;

        if (res.ok) return { ok: true, providerId: body?.messageId };
        if (body?.code === "duplicate_request") return { ok: true };
        return { ok: false, error: body?.message ?? `Brevo returned ${res.status}.` };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Request to Brevo failed." };
      }
    },
  };
}
