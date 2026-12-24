import type { LanguageCode } from "../languages";
import { fillText, type Params } from "../fill";
import { de } from "./de";
import { en, type FamilyKey, type FamilyMessages } from "./en";
import { es } from "./es";
import { fr } from "./fr";
import { hi } from "./hi";
import { it } from "./it";
import { pt } from "./pt";

export const FAMILY: Record<LanguageCode, FamilyMessages> = { en, de, es, fr, hi, pt, it };
export type { FamilyKey } from "./en";

/** A text for a family member, as plain text. React and the PDF both escape for themselves. */
export function familyText(lang: LanguageCode, key: FamilyKey, params: Params = {}): string {
  return fillText(FAMILY[lang][key] ?? en[key], params);
}
