/**
 * legaCrypt - The languages, and which are switched on.
 *
 * One language per family (the Owner's decision, 12 December 2026): whatever
 * is set on the Owner's account is used for everything that goes out, to the
 * Owner, the Witnesses and the Beneficiaries alike.
 *
 * A language stays OFF until a native speaker has read its security texts
 * (recovery, the handover code) and is named in `signedOffBy`. A wrong word
 * there can lock a family out. While it is off nobody can choose it, and an
 * account that somehow has it is written to in English.
 */

export type LanguageCode = "en" | "de" | "es" | "fr" | "hi" | "pt" | "it";

export interface Language {
  code: LanguageCode;
  /** In the language itself, as a person looks for it in a list. */
  name: string;
  /** For dates and numbers. */
  locale: string;
  dir: "ltr" | "rtl";
  /** Who read the security texts, and when. null: switched off. */
  signedOffBy: string | null;
}

export const DEFAULT_LANGUAGE: LanguageCode = "en";

export const LANGUAGES: Record<LanguageCode, Language> = {
  en: { code: "en", name: "English", locale: "en-GB", dir: "ltr", signedOffBy: "source language" },
  de: { code: "de", name: "Deutsch", locale: "de-DE", dir: "ltr", signedOffBy: null },
  es: { code: "es", name: "Español", locale: "es-ES", dir: "ltr", signedOffBy: null },
  fr: { code: "fr", name: "Français", locale: "fr-FR", dir: "ltr", signedOffBy: null },
  hi: { code: "hi", name: "हिन्दी", locale: "hi-IN", dir: "ltr", signedOffBy: null },
  pt: { code: "pt", name: "Português", locale: "pt-PT", dir: "ltr", signedOffBy: null },
  it: { code: "it", name: "Italiano", locale: "it-IT", dir: "ltr", signedOffBy: null },
};

export function isLanguageOn(value: unknown): value is LanguageCode {
  return typeof value === "string" && Object.hasOwn(LANGUAGES, value) && LANGUAGES[value as LanguageCode].signedOffBy !== null;
}

/** The languages a person may choose, for Settings. */
export function languageOptions(): Array<{ code: LanguageCode; name: string }> {
  return Object.values(LANGUAGES)
    .filter((l) => isLanguageOn(l.code))
    .map(({ code, name }) => ({ code, name }));
}

/** The language to write to an account in: its own if it is on, or English. */
export function languageFor(account: { language?: string } | undefined | null): LanguageCode {
  return isLanguageOn(account?.language) ? account.language : DEFAULT_LANGUAGE;
}
