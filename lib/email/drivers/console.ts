import type { EmailAddress, EmailDriver, EmailMessage, SendResult } from "../types";
import { brevoWebhook } from "./brevoWebhook";

/**
 * The development and test driver. Sends nothing; records everything.
 *
 * This is the default on purpose. A half-configured deployment should print
 * mail to the log, not post it to a provider with someone's real address on
 * it — and tests need to assert what *would* have gone out without a network
 * call or an API key.
 *
 * So it does not deliver, and a release never goes on with it: no 21 days
 * start and no notes count as sent. In the test harness it does, because
 * there the tests read the outbox, which is everyone's inbox.
 *
 * It reads Brevo's delivery reports, with the same secret and the same
 * checks, so the tests can bounce an email through the real route.
 */
export function createConsoleDriver(env: Record<string, string | undefined> = process.env): EmailDriver {
  return {
    name: "console",
    ready: true,
    delivers: env.LEGACRYPT_E2E === "1" || env.NODE_ENV === "test",
    webhook: brevoWebhook(env.BREVO_WEBHOOK_TOKEN),

    async send(message: EmailMessage, from: EmailAddress): Promise<SendResult> {
      if (process.env.NODE_ENV !== "test") {
        console.log(
          [
            "",
            "──────────── legaCrypt email (not sent: console driver) ────────────",
            `From:    ${from.name ? `${from.name} <${from.email}>` : from.email}`,
            `To:      ${message.to.name ? `${message.to.name} <${message.to.email}>` : message.to.email}`,
            `Subject: ${message.subject}`,
            `Key:     ${message.idempotencyKey}`,
            ...(message.attachments ?? []).map(
              (a) => `Attached: ${a.filename} (${Math.round((a.contentBase64.length * 3) / 4 / 1024)} KB, ${a.contentType})`
            ),
            "",
            message.text,
            "──────────────────────────────────────────────────────────────────",
            "",
          ].join("\n")
        );
      }
      return { ok: true, providerId: `console-${message.idempotencyKey}` };
    },
  };
}
