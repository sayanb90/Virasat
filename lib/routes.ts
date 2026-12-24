/**
 * legaCrypt - App URLs that carry runtime values.
 *
 * The app builds as a static export, so only paths known at build time can be
 * real routes. Note ids and invite tokens are created at runtime, so they
 * travel in the query string instead of the path. Building them here keeps
 * that rule in one place.
 *
 * Subcategory ids travel there too, though they are known at build time.
 * They contain dots ("banks.nominees"), and the native shell's local server
 * treats a last path segment with a dot as a file name: a reload on
 * /notes/banks.nominees would find no file and show a blank screen. Every app
 * path is therefore extensionless.
 */

import type { LanguageCode } from "./i18n/languages";
import { withLanguage } from "./i18n/link";

export function categoryHref(subcategoryId: string): string {
  return `/notes/category?sub=${encodeURIComponent(subcategoryId)}`;
}

export function newNoteHref(subcategoryId: string): string {
  return `/notes/new?sub=${encodeURIComponent(subcategoryId)}`;
}

export function noteHref(subcategoryId: string, noteId: string): string {
  return `/notes/view?sub=${encodeURIComponent(subcategoryId)}&id=${encodeURIComponent(noteId)}`;
}

/**
 * The link in the email the Owner sends a Witness or Beneficiary
 * (the Authentication design page (Notion) §7). Everything travels after the `#`: browsers
 * never send that part to a server, and mail providers' link scanners do
 * not see it, so their piece of the code reaches nobody until they confirm.
 */
export function handoverPath(linkId: string, piece: string, lang: LanguageCode = "en"): string {
  return withLanguage(`/handover#l=${encodeURIComponent(linkId)}&k=${encodeURIComponent(piece)}`, lang);
}

/** Reads a handover link's `#` part back. */
export function readHandoverHash(hash: string): { linkId: string; piece: string } {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  return { linkId: params.get("l") ?? "", piece: params.get("k") ?? "" };
}
