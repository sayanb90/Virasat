/** The language packs (SCRUM-324): complete, faithful to the English, and off until signed off. */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { LANGUAGES, isLanguageOn, languageFor, languageOptions, type LanguageCode } from "@/lib/i18n/languages";
import { MESSAGES, type MessageKey } from "@/lib/i18n/messages";
import { html, text } from "@/lib/i18n/translate";
import { fileSize, list, longDate } from "@/lib/i18n/format";
import { FAMILY, type FamilyKey } from "@/lib/i18n/family";
import { SERVER_ERRORS, serverError } from "@/lib/i18n/serverErrors";
import { withLanguage } from "@/lib/i18n/link";
import { holderEmail } from "@/lib/handover/invite";
import { readHandoverHash } from "@/lib/routes";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as fontkit from "fontkit";
import * as templates from "@/lib/email/templates";
import { invitationSubject } from "@/lib/email/templates";
import { sendEmail, sentForTesting, templateContext } from "@/lib/email";
import { dispatchDueEmails } from "@/lib/email/dispatch";
import { authStore } from "@/lib/auth/store";
import { resetVaultsForTesting, vaultFor } from "@/lib/state/mockDatabase";
import type { EmailMessage } from "@/lib/email/types";
import { quietConsole, resetServer } from "./harness";

const CODES = Object.keys(LANGUAGES) as LanguageCode[];
const KEYS = Object.keys(MESSAGES.en) as MessageKey[];
const placeholders = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();
const tags = (s: string) => (s.match(/<[^>]*>/g) ?? []).sort();

/** One of every email, in a language. */
function everyEmail(lang: LanguageCode, owner = "Meera", person = "Anil"): Array<[string, EmailMessage]> {
  const ctx = { appUrl: "https://legacrypt.test", lang };
  const to = "a@example.com";
  const ids = { releaseId: "r", holderId: "h", beneficiaryId: "b" };
  const at = new Date("2027-01-25T09:30:00Z");
  return [
    ...(["gentle", "urgent", "critical"] as const).flatMap((tone) =>
      [0, 1, 20].map((d): [string, EmailMessage] => [
        `${tone} ${d}`,
        templates.safetyCheckIn(ctx, { ownerName: owner, ownerEmail: to, tone, daysUntilRelease: d, notificationId: "n", cycleKey: "c" }),
      ])
    ),
    ["concern", templates.billingConcern(ctx, { ownerName: owner, ownerEmail: to, key: "k" })],
    ...(["signup", "new-device", "reset", "recover", "confirm", "billing"] as const).map((purpose): [string, EmailMessage] => [
      `code ${purpose}`,
      templates.verificationCode(ctx, { email: to, code: "482915", purpose, sendId: "s" }),
    ]),
    ["registered", templates.alreadyRegistered(ctx, { email: to, sendId: "s" })],
    ["device", templates.newDeviceSignedIn(ctx, { email: to, name: owner, deviceName: person, deviceId: "d" })],
    ["deleted", templates.accountDeleted(ctx, { email: to, name: owner, sendId: "s" })],
    ["password", templates.passwordChanged(ctx, { email: to, name: owner, sendId: "s" })],
    ["recovery", templates.recoveryStarted(ctx, { email: to, name: owner, releasableAt: at, cancelToken: "t", recoveryId: "r" })],
    ...(["witness", "beneficiary"] as const).map((role): [string, EmailMessage] => [
      `check ${role}`,
      templates.checkOnOwner(ctx, { to, name: person, ownerName: owner, role, cycleKey: "c", holderId: "h", invitation: "S" }),
    ]),
    ...(["witness", "beneficiary"] as const).map((role): [string, EmailMessage] => [
      `check ${role}, Owner unreachable`,
      templates.checkOnOwner(ctx, { to, name: person, ownerName: owner, role, cycleKey: "c", holderId: "h", invitation: "S", unreachable: true }),
    ]),
    ["confirm", templates.confirmOtherSide(ctx, { to, name: person, ownerName: owner, confirmerName: person, invitation: "S", role: "witness", ...ids })],
    ["confirm again", templates.confirmAgain(ctx, { to, name: person, ownerName: owner, role: "witness", invitation: "S", keyId: "k", ...ids })],
    ["warning dated", templates.releaseWarning(ctx, { to, ownerName: owner, confirmers: [person, owner], deliverOn: at, stopToken: "t", step: "s", ...ids })],
    ["warning first", templates.releaseWarning(ctx, { to, ownerName: owner, confirmers: [person], stopToken: "t", step: "s", ...ids })],
    ["stopped", templates.releaseStopped(ctx, { to, name: person, ownerName: owner, role: "witness", ...ids })],
    ["stopped, had notes", templates.releaseStopped(ctx, { to, name: person, ownerName: owner, role: "witness", received: true, ...ids })],
    ["no copy yet", templates.copyNotHere(ctx, { to, name: person, ownerName: owner, ...ids })],
    ["no notes", templates.noNotesForYou(ctx, { to, name: person, ownerName: owner, ...ids })],
    ...[1, 2].map((parts): [string, EmailMessage] => [
      `pdf ${parts}`,
      templates.familyPdf(ctx, { to, name: person, ownerName: owner, part: 1, parts, pdfBase64: "", copy: "v1", olderFrom: at, ...ids }),
    ]),
    ["handover", templates.handoverCode(ctx, { to, name: person, ownerName: owner, code: "7KQ2M9XRT4VBH8NC", copy: "v1", ...ids })],
  ];
}

describe("every language pack", () => {
  for (const code of CODES) {
    test(`${code}: has every message, with the same blanks and marks as the English`, () => {
      assert.deepEqual(Object.keys(MESSAGES[code]).sort(), [...KEYS].sort());
      for (const key of KEYS) {
        const ours = MESSAGES[code][key];
        assert.ok(ours.trim(), `${code} ${key} is empty`);
        assert.deepEqual(placeholders(ours), placeholders(MESSAGES.en[key]), `${code} ${key}: {blanks}`);
        assert.deepEqual(tags(ours), tags(MESSAGES.en[key]), `${code} ${key}: tags`);
        if (code !== "en" && !key.startsWith("pdf.filename")) assert.notEqual(ours, MESSAGES.en[key], `${code} ${key} was not translated`);
      }
    });

    test(`${code}: tells people to press the words that are on the button`, () => {
      const button = MESSAGES[code]["button.safe"];
      for (const key of ["ladder.action", "concern.action"] as const) assert.ok(MESSAGES[code][key].includes(`<q>${button}</q>`), key);
    });

    test(`${code}: every email is filled in, in both its parts`, () => {
      for (const [name, m] of everyEmail(code)) {
        for (const part of [m.subject, m.text, m.html!, m.attachments?.[0].filename ?? ""]) {
          assert.doesNotMatch(part, /\{\w+\}|undefined|\[object|Invalid Date/, `${code} ${name}`);
        }
        assert.doesNotMatch(m.text, /<\/?\w+/, `${code} ${name}: a tag in the plain text`);
        assert.doesNotMatch(m.html!, /<\/?[bq]>/, `${code} ${name}: our own mark in the HTML`);
        assert.match(m.html!, new RegExp(`<html lang="${code}" dir="ltr">`));
      }
    });
  }
});

describe("what a family member reads outside our emails", () => {
  const FKEYS = Object.keys(FAMILY.en) as FamilyKey[];
  for (const code of CODES) {
    test(`${code}: has every text, with the same blanks and marks as the English`, () => {
      assert.deepEqual(Object.keys(FAMILY[code]).sort(), [...FKEYS].sort());
      for (const key of FKEYS) {
        assert.ok(FAMILY[code][key].trim(), `${code} ${key} is empty`);
        assert.deepEqual(placeholders(FAMILY[code][key]), placeholders(FAMILY.en[key]), `${code} ${key}: {blanks}`);
        assert.deepEqual(tags(FAMILY[code][key]), tags(FAMILY.en[key]), `${code} ${key}: tags`);
        if (code !== "en") assert.notEqual(FAMILY[code][key], FAMILY.en[key], `${code} ${key} was not translated`);
      }
    });

    test(`${code}: the invitation names the button the page really has, and its link opens in the language`, () => {
      assert.ok(FAMILY[code]["invite.check"].includes(`<q>${FAMILY[code]["check.button"]}</q>`));
      for (const role of ["witness", "beneficiary"] as const) {
        const person = { name: "Anil Rao", email: "a@example.com", linkId: "link" };
        const mail = holderEmail({ role, ownerName: "Meera", person, piece: "0f", webBase: "https://legacrypt.test/", lang: code });
        assert.doesNotMatch(mail.subject + mail.body, /\{\w+\}|<\/?\w+>|undefined/);
        const link = new URL(mail.link);
        assert.equal(link.searchParams.get("lang"), code === "en" ? null : code);
        assert.deepEqual(readHandoverHash(link.hash), { linkId: "link", piece: "0f" });
        assert.ok(mail.body.includes(mail.link));
      }
    });

    test(`${code}: the PDF's fonts can draw every letter of its texts`, () => {
      const font = (f: string) => fontkit.create(readFileSync(path.join(__dirname, "../../public/fonts", f))) as unknown as { hasGlyphForCodePoint(c: number): boolean };
      const latin = [font("NotoSans-Regular.ttf"), font("NotoSans-Bold.ttf")];
      const hindi = [font("NotoSansDevanagari-Regular.ttf")];
      const date = longDate(code, new Date("2027-01-25"));
      for (const text of [date, ...FKEYS.filter((k) => k.startsWith("pdf.")).map((k) => FAMILY[code][k])]) {
        for (const ch of text) {
          const fonts = /[\u0900-\u097F]/.test(ch) ? hindi : latin;
          assert.ok(fonts.every((f) => f.hasGlyphForCodePoint(ch.codePointAt(0)!)), `${code}: "${ch}" in "${text}"`);
        }
      }
    });
  }

  test("each translated error is a sentence the server really says", () => {
    const code = ["lib/handover/release.ts", "lib/auth/flows.ts", "lib/auth/http.ts"].map((f) => readFileSync(path.join(__dirname, "../..", f), "utf8")).join("");
    for (const [sentence, translations] of Object.entries(SERVER_ERRORS)) {
      assert.ok(code.includes(`"${sentence}"`), `nobody says: ${sentence}`);
      assert.deepEqual(Object.keys(translations).sort(), CODES.filter((c) => c !== "en").sort());
    }
    assert.equal(serverError("de", "Something new"), "Something new", "English rather than nothing");
    // And the other way round: every sentence the handover pages can be answered with.
    const release = readFileSync(path.join(__dirname, "../../lib/handover/release.ts"), "utf8");
    for (const [, said] of release.matchAll(/fail\(\d+, "([^"]+)"/g)) assert.ok(SERVER_ERRORS[said], `not translated: ${said}`);
    assert.doesNotMatch(release, /fail\(\d+, `/, "a sentence with a name in it cannot be looked up");
  });

  test("a link carries its language before the #, and English carries nothing", () => {
    assert.equal(withLanguage("/handover/stop#tok", "en"), "/handover/stop#tok");
    assert.equal(withLanguage("/handover/stop#tok", "de"), "/handover/stop?lang=de#tok");
    assert.equal(withLanguage("/a?b=1#c#d", "hi"), "/a?b=1&lang=hi#c#d");
    for (const [name, m] of everyEmail("fr").filter(([n]) => /warning|recovery/.test(n))) assert.match(m.text, /\?lang=fr#t/, name);
  });

  test("a later email quotes the subject of the invitation that was really sent", () => {
    const german = { name: "Meera", language: "de" };
    assert.equal(invitationSubject(german, { sentAt: "t", sentIn: "en" }), "Please keep this email — from Meera");
    assert.equal(invitationSubject(german, { sentAt: "t" }), "Please keep this email — from Meera", "sent before we recorded it");
    assert.equal(invitationSubject({ name: "Meera" }, { sentAt: "t", sentIn: "de" }), "Bitte bewahren Sie diese E-Mail auf – von Meera");
    assert.equal(invitationSubject({ name: "Meera" }, {}), "Please keep this email — from Meera");
  });
});

describe("what people write is never markup", () => {
  test("a name cannot add a link or a tag to an email, in any language", () => {
    const evil = `<a href="https://evil.test">Tap here</a>`;
    for (const code of CODES) {
      for (const [name, m] of everyEmail(code, evil, evil)) {
        assert.ok(!m.html!.includes("<a href=\"https://evil.test"), `${code} ${name}`);
      }
    }
  });

  test("a name that looks like a blank is left alone, and an apostrophe survives in plain text", () => {
    assert.equal(text("en", "confirm.subject", { confirmer: "{owner}", owner: "Meera" }), "{owner} has told us about Meera");
    assert.equal(text("en", "check.subject", { owner: "O'Brien" }), "We have not heard from O'Brien");
    assert.equal(html("en", "hello", { name: "O'Brien & Co" }), "Hello O&#39;Brien &amp; Co,");
  });

  test("a Hindi name keeps its vowels in the file name", () => {
    const [, m] = everyEmail("hi", "मीरा शर्मा").find(([n]) => n === "pdf 1")!;
    assert.equal(m.attachments![0].filename, "मीरा शर्मा - आपके लिए नोट्स.pdf");
  });
});

test("dates and lists are written as the language writes them", () => {
  const d = new Date("2027-01-25T00:00:00Z");
  assert.equal(longDate("en", d), "25 January 2027");
  assert.equal(longDate("de", d), "25. Januar 2027");
  assert.equal(longDate("es", d), "25 de enero de 2027");
  assert.equal(list("en", ["Meera", "Anil"]), "Meera and Anil");
  assert.equal(list("de", ["Meera", "Anil"]), "Meera und Anil");
  assert.equal(fileSize("en", 1.5 * 1024 * 1024), "1.5 MB");
  assert.equal(fileSize("de", 1.5 * 1024 * 1024), "1,5 MB");
  assert.equal(fileSize("en", 10), "1 KB");
});

test("a reminder never says that silence sends the notes: it does not", () => {
  for (const [name, m] of everyEmail("en")) {
    if (/^(gentle|urgent|critical)/.test(name)) assert.doesNotMatch(m.text, /share|pass(ing)? .*notes|will send/i);
  }
});

describe("switching a language on", () => {
  let restore: () => void;
  beforeEach(() => {
    restore = quietConsole();
    resetServer();
    resetVaultsForTesting();
    process.env.LEGACRYPT_E2E = "1";
    sentForTesting().length = 0;
  });
  afterEach(() => {
    LANGUAGES.de.signedOffBy = null;
    delete process.env.LEGACRYPT_E2E;
    restore();
  });

  test("only English is on until a native speaker has signed a language off", () => {
    assert.deepEqual(languageOptions(), [{ code: "en", name: "English" }]);
    for (const code of CODES) assert.equal(isLanguageOn(code), code === "en");
    for (const bad of [undefined, null, 3, "", "xx", "constructor", "__proto__"]) assert.equal(isLanguageOn(bad), false);
    assert.equal(languageFor({ language: "de" }), "en", "off means English, whatever the account says");
    assert.equal(templateContext({ language: "de" }).lang, "en");
  });

  test("once on, the Owner's language reaches the Witness and the Beneficiary too", async () => {
    LANGUAGES.de.signedOffBy = "a test";
    authStore.users.set("u", { id: "u", name: "Meera", email: "meera@example.com", language: "de" } as never);
    const vault = vaultFor("u");
    const person = { createdAt: "t", linkId: "l".repeat(20) };
    vault.addWitness({ id: "w", name: "Priya", email: "priya@example.com", ...person } as never);
    vault.addBeneficiary({ id: "b", name: "Ravi", email: "ravi@example.com", relationship: "Son", ...person } as never);
    vault.simulatedElapsedDays = 400;
    await dispatchDueEmails(vault, authStore.users.get("u")!);
    const subjects = sentForTesting().map((m) => [m.to.email, m.subject]);
    for (const who of ["priya@example.com", "ravi@example.com"]) {
      assert.deepEqual(subjects.find(([to]) => to === who), [who, "Wir haben nichts von Meera gehört"]);
    }
    assert.ok(sentForTesting().every((m) => m.html!.includes('lang="de"')));
    assert.ok((await sendEmail(templates.passwordChanged(templateContext(authStore.users.get("u")), { email: "x@example.com", name: "M", sendId: "1" }))).ok);
  });
});
