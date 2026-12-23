/**
 * legaCrypt - Turning a message key into words.
 *
 * A key missing from a language falls back to English, never to the key.
 * What is filled in (names, a phone's name) is written by people, so it is
 * always escaped in HTML: a name must not be able to add a link to an email
 * a Witness receives.
 */

import { LANGUAGES, type LanguageCode } from "./languages";
import { MESSAGES, type MessageKey } from "./messages";

export type Params = Record<string, string | number>;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const lookup = (lang: LanguageCode, key: MessageKey) => MESSAGES[lang][key] ?? MESSAGES.en[key];

/** Fills in `{name}`. One pass, so a value that itself contains `{x}` is left as it is. */
function fill(template: string, params: Params, write: (value: string) => string): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? write(String(params[name])) : whole
  );
}

/** Plain text: subjects, buttons, the text part of an email. */
export function text(lang: LanguageCode, key: MessageKey, params: Params = {}): string {
  const plain = lookup(lang, key)
    .replace(/<q>(.*?)<\/q>/g, "“$1”")
    .replace(/<\/?b>/g, "");
  return fill(plain, params, (v) => v);
}

/** The same message as HTML, with everything filled in escaped. */
export function html(lang: LanguageCode, key: MessageKey, params: Params = {}): string {
  const marked = lookup(lang, key).replace(/<(\/?)[bq]>/g, "<$1strong>");
  return fill(marked, params, escapeHtml);
}

export function longDate(lang: LanguageCode, date: Date): string {
  return date.toLocaleDateString(LANGUAGES[lang].locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

export function longDateTime(lang: LanguageCode, date: Date): string {
  return date.toLocaleString(LANGUAGES[lang].locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });
}

/** "Meera and Anil", as the language writes it. */
export function list(lang: LanguageCode, names: string[]): string {
  return new Intl.ListFormat(LANGUAGES[lang].locale, { type: "conjunction" }).format(names);
}
