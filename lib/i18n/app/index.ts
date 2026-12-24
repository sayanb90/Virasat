/**
 * legaCrypt - The Owner's app, in their language.
 *
 * Keyed by the English sentence (see ./useT.tsx). Not listed means English:
 * a sentence is never replaced by a key or left blank.
 */

import { fillText, type Params } from "../fill";
import type { LanguageCode } from "../languages";
import { serverError } from "../serverErrors";
import { de } from "./de";
import { es } from "./es";
import { fr } from "./fr";
import { hi } from "./hi";
import { it } from "./it";
import { pt } from "./pt";

export const APP: Record<Exclude<LanguageCode, "en">, Record<string, string>> = { de, es, fr, hi, pt, it };

/** `raw` leaves the blanks and the <b> marks in, for ./useT.tsx to draw. */
export function appText(lang: LanguageCode, english: string, params: Params = {}, raw = false): string {
  // Errors from the API reach the screens as English sentences too.
  const found = lang === "en" ? english : (APP[lang][english] ?? serverError(lang, english));
  return raw ? found : fillText(found, params);
}
