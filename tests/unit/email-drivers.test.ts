import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createBrevoDriver, htmlFromText } from "@/lib/email/drivers/brevo";
import { createResendDriver } from "@/lib/email/drivers/resend";
import { createSendGridDriver } from "@/lib/email/drivers/sendgrid";
import { driverFor, listOutbox, mailerStatus, productionMailProblem, resetOutbox, resolveDriver, sendEmail } from "@/lib/email";
import { realTransport, type Transport } from "@/lib/email/retry";
import type { EmailMessage } from "@/lib/email/types";

type Step = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

/** A transport that answers from a script and records what was asked of it. */
function fakeTransport(steps: Step[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const slept: number[] = [];
  const transport: Transport = {
    async fetch(url, init) {
      calls.push({ url, init });
      const step = steps.shift();
      if (!step) throw new Error("the fake transport ran out of answers");
      if (step instanceof Error) throw step;
      return new Response(step.body === undefined ? null : JSON.stringify(step.body), {
        status: step.status,
        headers: step.headers,
      });
    },
    async sleep(ms) {
      slept.push(ms);
    },
  };
  return { transport, calls, slept };
}

const MESSAGE: EmailMessage = {
  to: { email: "anita@example.com", name: "Anita" },
  subject: "Your notes from Ramesh",
  text: "Hello",
  html: "<p>Hello</p>",
  idempotencyKey: "handover-pdf:rel_1:ben_1:0",
  attachments: [{ filename: "File 1.pdf", contentType: "application/pdf", contentBase64: "JVBERi0=" }],
};
const FROM = { email: "no-reply@legacrypt.tensortlabs.com", name: "legaCrypt" };

describe("the Resend adapter", () => {
  test("sends one authenticated POST carrying the message, its attachment and an idempotency key", async () => {
    const fake = fakeTransport([{ status: 200, body: { id: "re_123" } }]);
    const result = await createResendDriver("re_test_key", fake.transport).send(MESSAGE, FROM);

    assert.deepEqual(result, { ok: true, providerId: "re_123" });
    assert.equal(fake.calls.length, 1);
    const { url, init } = fake.calls[0];
    assert.equal(url, "https://api.resend.com/emails");
    const headers = init.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Bearer re_test_key");
    assert.equal(headers["Idempotency-Key"], MESSAGE.idempotencyKey);
    assert.deepEqual(JSON.parse(init.body as string), {
      from: "legaCrypt <no-reply@legacrypt.tensortlabs.com>",
      to: ["Anita <anita@example.com>"],
      subject: MESSAGE.subject,
      text: "Hello",
      html: "<p>Hello</p>",
      attachments: [{ filename: "File 1.pdf", content: "JVBERi0=", content_type: "application/pdf" }],
    });
  });

  test("a provider error or a dropped connection is tried again, a second and then four seconds later", async () => {
    const fake = fakeTransport([{ status: 503 }, new TypeError("fetch failed"), { status: 200, body: { id: "re_9" } }]);
    const result = await createResendDriver("k", fake.transport).send(MESSAGE, FROM);
    assert.deepEqual(result, { ok: true, providerId: "re_9" });
    assert.equal(fake.calls.length, 3);
    assert.deepEqual(fake.slept, [1_000, 4_000]);
    // Every try carries the same key, so Resend delivers it once.
    const keys = fake.calls.map((c) => (c.init.headers as Record<string, string>)["Idempotency-Key"]);
    assert.deepEqual(new Set(keys), new Set([MESSAGE.idempotencyKey]));
  });

  test("a rate limit waits as long as the provider asks, up to 30 seconds", async () => {
    const fake = fakeTransport([
      { status: 429, headers: { "Retry-After": "7" } },
      { status: 429, headers: { "Retry-After": "600" } },
      { status: 200, body: { id: "re_1" } },
    ]);
    assert.ok((await createResendDriver("k", fake.transport).send(MESSAGE, FROM)).ok);
    assert.deepEqual(fake.slept, [7_000, 30_000]);
  });

  test("after three failed tries it gives up and says why", async () => {
    const fake = fakeTransport([{ status: 500 }, { status: 502 }, { status: 500, body: { message: "Internal error" } }]);
    const result = await createResendDriver("k", fake.transport).send(MESSAGE, FROM);
    assert.deepEqual(result, { ok: false, error: "Internal error" });
    assert.equal(fake.calls.length, 3);

    const offline = fakeTransport([new TypeError("fetch failed"), new TypeError("fetch failed"), new TypeError("getaddrinfo ENOTFOUND")]);
    assert.deepEqual(await createResendDriver("k", offline.transport).send(MESSAGE, FROM), { ok: false, error: "getaddrinfo ENOTFOUND" });
  });

  test("a refusal that would fail the same way again is not retried", async () => {
    const fake = fakeTransport([{ status: 422, body: { message: "The legacrypt.tensortlabs.com domain is not verified." } }]);
    const result = await createResendDriver("k", fake.transport).send(MESSAGE, FROM);
    assert.deepEqual(result, { ok: false, error: "The legacrypt.tensortlabs.com domain is not verified." });
    assert.equal(fake.calls.length, 1);
    assert.deepEqual(fake.slept, []);

    const noBody = fakeTransport([{ status: 401 }]);
    assert.deepEqual(await createResendDriver("k", noBody.transport).send(MESSAGE, FROM), { ok: false, error: "Resend returned 401." });
  });

  test("without a key it is not ready, and never calls out", async () => {
    const fake = fakeTransport([]);
    const driver = createResendDriver(undefined, fake.transport);
    assert.equal(driver.ready, false);
    assert.deepEqual(await driver.send(MESSAGE, FROM), { ok: false, error: "RESEND_API_KEY is not set." });
    assert.equal(fake.calls.length, 0);
  });
});

describe("message shapes", () => {
  const bare: EmailMessage = { to: { email: "anita@example.com" }, subject: "Code", text: "123456", idempotencyKey: "code:1" };
  const plainFrom = { email: "no-reply@legacrypt.tensortlabs.com" };

  test("Resend: a bare address, no HTML and no attachment are left out, and a body that is not JSON is no id", async () => {
    const fake = fakeTransport([{ status: 200 }]);
    assert.deepEqual(await createResendDriver("k", fake.transport).send(bare, plainFrom), { ok: true, providerId: undefined });
    assert.deepEqual(JSON.parse(fake.calls[0].init.body as string), {
      from: "no-reply@legacrypt.tensortlabs.com",
      to: ["anita@example.com"],
      subject: "Code",
      text: "123456",
    });
  });

  test("SendGrid: names, HTML and the attachment go where SendGrid expects them, and only when present", async () => {
    const full = fakeTransport([{ status: 202 }]);
    assert.deepEqual(await createSendGridDriver("sg_key", full.transport).send(MESSAGE, FROM), { ok: true, providerId: undefined });
    assert.equal((full.calls[0].init.headers as Record<string, string>).Authorization, "Bearer sg_key");
    assert.equal(full.calls[0].url, "https://api.sendgrid.com/v3/mail/send");
    assert.deepEqual(JSON.parse(full.calls[0].init.body as string), {
      personalizations: [{ to: [{ email: "anita@example.com", name: "Anita" }], custom_args: { idempotency_key: MESSAGE.idempotencyKey } }],
      from: { email: FROM.email, name: "legaCrypt" },
      subject: MESSAGE.subject,
      content: [
        { type: "text/plain", value: "Hello" },
        { type: "text/html", value: "<p>Hello</p>" },
      ],
      attachments: [{ content: "JVBERi0=", filename: "File 1.pdf", type: "application/pdf", disposition: "attachment" }],
    });

    const plain = fakeTransport([{ status: 400 }]);
    assert.deepEqual(await createSendGridDriver("k", plain.transport).send(bare, plainFrom), { ok: false, error: "SendGrid returned 400." });
    assert.deepEqual(JSON.parse(plain.calls[0].init.body as string), {
      personalizations: [{ to: [{ email: "anita@example.com" }], custom_args: { idempotency_key: "code:1" } }],
      from: { email: "no-reply@legacrypt.tensortlabs.com" },
      subject: "Code",
      content: [{ type: "text/plain", value: "123456" }],
    });

    const keyless = createSendGridDriver(undefined, plain.transport);
    assert.equal(keyless.ready, false);
    assert.deepEqual(await keyless.send(bare, plainFrom), { ok: false, error: "SENDGRID_API_KEY is not set." });
  });

  test("a thrown value that is not an Error still reads as a failure", async () => {
    const odd: Transport = { fetch: () => Promise.reject("boom"), sleep: async () => undefined };
    assert.deepEqual(await createResendDriver("k", odd).send(bare, plainFrom), { ok: false, error: "Request to Resend failed." });
    assert.deepEqual(await createSendGridDriver("k", odd).send(bare, plainFrom), { ok: false, error: "Request to SendGrid failed." });
  });

  test("the real transport's wait really waits", async () => {
    const start = Date.now();
    await realTransport.sleep(20);
    assert.ok(Date.now() - start >= 15);
  });
});

describe("the SendGrid adapter", () => {
  test("is tried again only after a rate limit, since it has no idempotency key", async () => {
    const limited = fakeTransport([{ status: 429 }, { status: 202, headers: { "x-message-id": "sg_1" } }]);
    assert.deepEqual(await createSendGridDriver("k", limited.transport).send(MESSAGE, FROM), { ok: true, providerId: "sg_1" });
    assert.deepEqual(limited.slept, [1_000]);

    // A 5xx may already have sent it: a second try could deliver it twice.
    const down = fakeTransport([{ status: 503, body: "unavailable" }]);
    assert.deepEqual(await createSendGridDriver("k", down.transport).send(MESSAGE, FROM), { ok: false, error: '"unavailable"' });
    assert.equal(down.calls.length, 1);

    const dropped = fakeTransport([new TypeError("socket hang up")]);
    assert.deepEqual(await createSendGridDriver("k", dropped.transport).send(MESSAGE, FROM), { ok: false, error: "socket hang up" });
    assert.equal(dropped.calls.length, 1);
  });
});

describe("the Brevo adapter", () => {
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");

  test("sends one authenticated POST: sender, recipient, both bodies, the hashed key and the attachment", async () => {
    const fake = fakeTransport([{ status: 201, body: { messageId: "<202612051200.1@smtp-relay.mailin.fr>" } }]);
    const result = await createBrevoDriver("xkeysib-test", fake.transport).send(MESSAGE, FROM);

    assert.deepEqual(result, { ok: true, providerId: "<202612051200.1@smtp-relay.mailin.fr>" });
    assert.equal(fake.calls.length, 1);
    const { url, init } = fake.calls[0];
    assert.equal(url, "https://api.brevo.com/v3/smtp/email");
    const headers = init.headers as Record<string, string>;
    assert.equal(headers["api-key"], "xkeysib-test");
    assert.equal(headers.Authorization, undefined);
    assert.deepEqual(JSON.parse(init.body as string), {
      sender: { email: FROM.email, name: "legaCrypt" },
      to: [{ email: "anita@example.com", name: "Anita" }],
      subject: MESSAGE.subject,
      textContent: "Hello",
      htmlContent: "<p>Hello</p>",
      // Our key holds internal ids, so only its hash goes into the message.
      headers: { IdempotencyKey: sha(MESSAGE.idempotencyKey) },
      attachment: [{ name: "File 1.pdf", content: "JVBERi0=" }],
    });
    assert.ok(!(init.body as string).includes("ben_1"));
  });

  test("a message with no HTML gets one made from its text, and no attachment key when there is none", async () => {
    const fake = fakeTransport([{ status: 201 }]);
    const bare: EmailMessage = {
      to: { email: "anita@example.com" },
      subject: "Code",
      text: "Your code is 123456.\nIt works for 10 minutes.\n\nIf this was not you, ignore it & <relax>.",
      idempotencyKey: "code:1",
    };
    assert.deepEqual(await createBrevoDriver("k", fake.transport).send(bare, { email: "no-reply@legacrypt.tensortlabs.com" }), { ok: true, providerId: undefined });
    const sent = JSON.parse(fake.calls[0].init.body as string);
    assert.deepEqual(sent.sender, { email: "no-reply@legacrypt.tensortlabs.com" });
    assert.deepEqual(sent.to, [{ email: "anita@example.com" }]);
    assert.equal(sent.attachment, undefined);
    assert.equal(
      sent.htmlContent,
      "<html><body><p>Your code is 123456.<br>It works for 10 minutes.</p><p>If this was not you, ignore it &amp; &lt;relax&gt;.</p></body></html>"
    );
    assert.equal(htmlFromText("  one line  "), "<html><body><p>one line</p></body></html>");
  });

  test("is tried again after a provider error, a rate limit or a dropped connection", async () => {
    const fake = fakeTransport([{ status: 429, headers: { "Retry-After": "2" } }, { status: 502 }, new TypeError("fetch failed"), { status: 201, body: { messageId: "m1" } }]);
    // Three failures use up the two retries, so the fourth answer is never asked for.
    const gaveUp = await createBrevoDriver("k", fake.transport).send(MESSAGE, FROM);
    assert.equal(gaveUp.ok, false);
    assert.deepEqual(fake.slept, [2_000, 4_000]);
    assert.equal(fake.calls.length, 3);

    const recovers = fakeTransport([{ status: 503 }, { status: 201, body: { messageId: "m2" } }]);
    assert.deepEqual(await createBrevoDriver("k", recovers.transport).send(MESSAGE, FROM), { ok: true, providerId: "m2" });
    assert.deepEqual(recovers.slept, [1_000]);
  });

  test("a repeat that Brevo recognises counts as sent: the first try was accepted", async () => {
    const fake = fakeTransport([{ status: 503 }, { status: 400, body: { code: "duplicate_request", message: "Request already processed" } }]);
    assert.deepEqual(await createBrevoDriver("k", fake.transport).send(MESSAGE, FROM), { ok: true });
  });

  test("a refusal is reported in Brevo's own words and not retried", async () => {
    const fake = fakeTransport([{ status: 400, body: { code: "permission_denied", message: "Sending is not enabled for this account." } }]);
    assert.deepEqual(await createBrevoDriver("k", fake.transport).send(MESSAGE, FROM), { ok: false, error: "Sending is not enabled for this account." });
    assert.equal(fake.calls.length, 1);

    const unreadable = fakeTransport([{ status: 401 }]);
    assert.deepEqual(await createBrevoDriver("k", unreadable.transport).send(MESSAGE, FROM), { ok: false, error: "Brevo returned 401." });
  });

  test("a failure with no message, or a thrown value that is not an Error, still reads as a failure", async () => {
    const offline = fakeTransport([new TypeError("a"), new TypeError("b"), new TypeError("getaddrinfo ENOTFOUND api.brevo.com")]);
    assert.deepEqual(await createBrevoDriver("k", offline.transport).send(MESSAGE, FROM), { ok: false, error: "getaddrinfo ENOTFOUND api.brevo.com" });
    const odd: Transport = { fetch: () => Promise.reject("boom"), sleep: async () => undefined };
    assert.deepEqual(await createBrevoDriver("k", odd).send(MESSAGE, FROM), { ok: false, error: "Request to Brevo failed." });
  });

  test("without a key it is not ready, and never calls out", async () => {
    const fake = fakeTransport([]);
    const driver = createBrevoDriver(undefined, fake.transport);
    assert.equal(driver.ready, false);
    assert.equal(driver.notReadyReason, "BREVO_API_KEY is not set.");
    assert.deepEqual(await driver.send(MESSAGE, FROM), { ok: false, error: "BREVO_API_KEY is not set." });
    assert.equal(fake.calls.length, 0);
  });
});

describe("choosing the driver for a message", () => {
  const env = (extra: Record<string, string>) => ({ NODE_ENV: "production", EMAIL_DRIVER: "brevo", BREVO_API_KEY: "k", RESEND_API_KEY: "r", ...extra }) as NodeJS.ProcessEnv;
  const plain: EmailMessage = { ...MESSAGE, attachments: undefined };

  test("names Brevo, and still names an unknown driver as a mistake", () => {
    assert.equal(resolveDriver(env({})).name, "brevo");
    assert.equal(resolveDriver(env({ EMAIL_DRIVER: "mailgun" })).ready, false);
    assert.match(resolveDriver(env({ EMAIL_DRIVER: "mailgun" })).notReadyReason!, /Use console, brevo, resend or sendgrid/);
  });

  test("everything goes through EMAIL_DRIVER unless a driver for files is set", () => {
    assert.equal(driverFor(MESSAGE, env({})).name, "brevo");
    assert.equal(driverFor(plain, env({})).name, "brevo");
  });

  test("with a driver for files, only a message with files uses it", () => {
    const both = env({ EMAIL_ATTACHMENT_DRIVER: " resend " });
    assert.equal(driverFor(MESSAGE, both).name, "resend");
    assert.equal(driverFor(plain, both).name, "brevo");
    assert.equal(driverFor({ ...MESSAGE, attachments: [] }, both).name, "brevo");
    assert.equal(driverFor(MESSAGE, env({ EMAIL_ATTACHMENT_DRIVER: "  " })).name, "brevo");
  });

  test("the status page names both drivers when there are two", () => {
    const saved = { ...process.env };
    Object.assign(process.env, { EMAIL_DRIVER: "brevo", BREVO_API_KEY: "k" });
    delete process.env.EMAIL_ATTACHMENT_DRIVER;
    try {
      assert.equal(mailerStatus().attachmentDriver, undefined);
      process.env.EMAIL_ATTACHMENT_DRIVER = "resend";
      assert.equal(mailerStatus().driver, "brevo");
      assert.equal(mailerStatus().attachmentDriver, "resend");
    } finally {
      for (const k of ["EMAIL_DRIVER", "BREVO_API_KEY", "EMAIL_ATTACHMENT_DRIVER"]) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });
});

describe("a production server and its email (SCRUM-230)", () => {
  const ready = {
    NODE_ENV: "production",
    EMAIL_DRIVER: "resend",
    RESEND_API_KEY: "re_x",
    EMAIL_FROM: "legaCrypt <no-reply@legacrypt.tensortlabs.com>",
    APP_URL: "https://legacrypt.tensortlabs.com",
  } as NodeJS.ProcessEnv;

  test("starts when Resend, the sender and the link address are all set", () => {
    assert.equal(productionMailProblem(ready), null);
  });

  test("starts with Brevo, and with a second driver for files when both are ready", () => {
    const brevo = { ...ready, EMAIL_DRIVER: "brevo", BREVO_API_KEY: "xkeysib-x", RESEND_API_KEY: undefined } as NodeJS.ProcessEnv;
    assert.equal(productionMailProblem(brevo), null);
    assert.equal(productionMailProblem({ ...brevo, EMAIL_ATTACHMENT_DRIVER: "resend", RESEND_API_KEY: "re_x" }), null);
  });

  test("a driver for files must be ready too, and cannot be console", () => {
    const brevo = { ...ready, EMAIL_DRIVER: "brevo", BREVO_API_KEY: "xkeysib-x", RESEND_API_KEY: undefined } as NodeJS.ProcessEnv;
    assert.match(productionMailProblem({ ...brevo, EMAIL_ATTACHMENT_DRIVER: "resend" })!, /RESEND_API_KEY is not set/);
    assert.match(productionMailProblem({ ...brevo, EMAIL_ATTACHMENT_DRIVER: "console" })!, /EMAIL_DRIVER is console/);
    assert.match(productionMailProblem({ ...brevo, BREVO_API_KEY: "" })!, /BREVO_API_KEY is not set/);
  });

  test("refuses to start without a way to send, a sender, or an https link address", () => {
    assert.match(productionMailProblem({ ...ready, EMAIL_DRIVER: undefined })!, /EMAIL_DRIVER is console/);
    assert.match(productionMailProblem({ ...ready, RESEND_API_KEY: "" })!, /RESEND_API_KEY is not set/);
    assert.match(productionMailProblem({ ...ready, EMAIL_DRIVER: "postfix" })!, /is not a driver/);
    assert.match(productionMailProblem({ ...ready, EMAIL_DRIVER: "sendgrid" })!, /SENDGRID_API_KEY is not set/);
    assert.match(productionMailProblem({ ...ready, EMAIL_FROM: undefined })!, /EMAIL_FROM is not set/);
    assert.match(productionMailProblem({ ...ready, APP_URL: undefined })!, /APP_URL must be/);
    assert.match(productionMailProblem({ ...ready, APP_URL: "http://localhost:3000" })!, /APP_URL must be/);
  });

  test("refuses to start when every email would go to one other inbox", () => {
    assert.match(productionMailProblem({ ...ready, EMAIL_REDIRECT_TO: "demo@example.com" })!, /EMAIL_REDIRECT_TO is set/);
    assert.equal(productionMailProblem({ ...ready, EMAIL_REDIRECT_TO: "demo@example.com", ALLOW_CONSOLE_EMAIL: "1" }), null);
  });

  test("the test harness, a declared throwaway server and development start without a provider", () => {
    const bare = { NODE_ENV: "production" } as NodeJS.ProcessEnv;
    assert.equal(productionMailProblem({ ...bare, LEGACRYPT_E2E: "1" }), null);
    assert.equal(productionMailProblem({ ...bare, ALLOW_CONSOLE_EMAIL: "1" }), null);
    assert.equal(productionMailProblem({ NODE_ENV: "development" } as NodeJS.ProcessEnv), null);
  });
});

describe("a send that fails", () => {
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  const warnings: string[] = [];
  const realWarn = console.warn;

  beforeEach(() => {
    resetOutbox();
    Object.assign(process.env, { EMAIL_DRIVER: "resend", RESEND_API_KEY: "re_x", EMAIL_FROM: "legaCrypt <no-reply@legacrypt.tensortlabs.com>" });
    console.warn = (line: string) => void warnings.push(line);
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
    for (const k of ["EMAIL_DRIVER", "RESEND_API_KEY", "EMAIL_FROM"]) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  test("is logged by kind, never by address, and stays in the outbox to be sent again", async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({ message: "Domain not verified" }), { status: 422 });
    const result = await sendEmail({ ...MESSAGE, attachments: undefined });
    assert.deepEqual(result, { ok: false, error: "Domain not verified", delivered: false });

    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^\[email\] handover-pdf not sent via resend: Domain not verified/);
    assert.ok(!warnings[0].includes("anita@example.com"));

    const [row] = listOutbox();
    assert.equal(row.status, "failed");
    assert.equal(row.idempotencyKey, MESSAGE.idempotencyKey);

    // The key was not closed: the next try goes out.
    globalThis.fetch = async () => new Response(JSON.stringify({ id: "re_ok" }), { status: 200 });
    assert.deepEqual(await sendEmail({ ...MESSAGE, attachments: undefined }), { ok: true, providerId: "re_ok", delivered: true });
  });
});
