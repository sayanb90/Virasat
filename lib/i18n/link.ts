/**
 * legaCrypt - The language of a page opened from an emailed link.
 *
 * It travels in the link (`?lang=de`), so the page speaks the family's
 * language even when the link is broken or used up and we cannot tell whose
 * it was. English links carry nothing. It says nothing private: the parts
 * that do are after the `#`, which browsers never send.
 */

import { DEFAULT_LANGUAGE, languageFor, type LanguageCode } from "./languages";

/** Adds the language to an app path, before any `#`. */
export function withLanguage(path: string, lang: LanguageCode): string {
  if (lang === DEFAULT_LANGUAGE) return path;
  const [before, ...hash] = path.split("#");
  return `${before}${before.includes("?") ? "&" : "?"}lang=${lang}${hash.length ? `#${hash.join("#")}` : ""}`;
}

/** The language of the link that opened this page; English on the server and for anything unknown. */
export function linkLanguage(): LanguageCode {
  if (typeof window === "undefined") return DEFAULT_LANGUAGE;
  return languageFor({ language: new URLSearchParams(window.location.search).get("lang") ?? undefined });
}
