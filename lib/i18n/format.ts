/** legaCrypt - Dates, lists and numbers, as each language writes them. */

import { LANGUAGES, type LanguageCode } from "./languages";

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

/** "1.5 MB" or "12 KB". */
export function fileSize(lang: LanguageCode, bytes: number): string {
  const mb = bytes >= 1024 * 1024;
  const value = mb ? bytes / 1024 / 1024 : Math.max(1, Math.round(bytes / 1024));
  const digits = mb ? 1 : 0;
  const n = value.toLocaleString(LANGUAGES[lang].locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${n} ${mb ? "MB" : "KB"}`;
}
