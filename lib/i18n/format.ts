/** legaCrypt - Dates, lists and numbers, as each language writes them. */

import { LANGUAGES, type LanguageCode } from "./languages";

const DAY = { day: "numeric", month: "long", year: "numeric" } as const;

/** In UTC, so an email, a page and a PDF all name the same day. */
export function longDate(lang: LanguageCode, date: Date): string {
  return date.toLocaleDateString(LANGUAGES[lang].locale, { ...DAY, timeZone: "UTC" });
}

/** In the reader's own time zone, for things that happened to them. */
export function localDate(lang: LanguageCode, date: Date): string {
  return date.toLocaleDateString(LANGUAGES[lang].locale, DAY);
}

export function localDateTime(lang: LanguageCode, date: Date): string {
  return date.toLocaleString(LANGUAGES[lang].locale, { ...DAY, hour: "numeric", minute: "2-digit" });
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

/** "₹23.60", or "₹220" when there is nothing after the point. */
export function money(lang: LanguageCode, minorUnits: number, currency: string): string {
  return new Intl.NumberFormat(LANGUAGES[lang].locale, {
    style: "currency",
    currency,
    // "US$3", not "$3": a Canadian or Australian has another dollar in mind.
    currencyDisplay: "symbol",
    minimumFractionDigits: minorUnits % 100 ? 2 : 0,
  }).format(minorUnits / 100);
}

/** "1.5 MB" or "12 KB". */
export function fileSize(lang: LanguageCode, bytes: number): string {
  const mb = bytes >= 1024 * 1024;
  const value = mb ? bytes / 1024 / 1024 : Math.max(1, Math.round(bytes / 1024));
  const digits = mb ? 1 : 0;
  const n = value.toLocaleString(LANGUAGES[lang].locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${n} ${mb ? "MB" : "KB"}`;
}
