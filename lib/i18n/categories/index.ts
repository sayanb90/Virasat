/**
 * legaCrypt - The names and hints of the categories, in the family's language.
 *
 * Keyed by the English in lib/taxonomy. Each language has the shared list
 * and the countries where it is spoken; a German living in the United States
 * sees the American names, "401(k)" and all, in English. A name missing from
 * a language is shown in English, never left blank.
 */

import type { CategoryGroupDef, CountryCode } from "../../taxonomy/types";
import type { LanguageCode } from "../languages";
import { de } from "./de";
import { es } from "./es";
import { fr } from "./fr";
import { hi } from "./hi";
import { it } from "./it";
import { pt } from "./pt";

export const CATEGORIES: Record<Exclude<LanguageCode, "en">, Record<string, string>> = { de, es, fr, hi, it, pt };

/** The country packs each language must cover (tests/unit/i18n-categories.test.ts). */
export const COVERS: Record<Exclude<LanguageCode, "en">, CountryCode[]> = {
  de: ["DE"],
  es: ["ES", "US"],
  fr: ["FR", "CA"],
  hi: ["IN"],
  it: ["IT"],
  pt: ["PT"],
};

export function categoryText(lang: LanguageCode, english: string): string {
  return lang === "en" ? english : (CATEGORIES[lang][english] ?? english);
}

/** The whole tree, as lib/taxonomy resolved it, in a language. */
export function inLanguage(tree: CategoryGroupDef[], lang: LanguageCode): CategoryGroupDef[] {
  if (lang === "en") return tree;
  const say = (english: string) => categoryText(lang, english);
  return tree.map((g) => ({
    ...g,
    label: say(g.label),
    subcategories: g.subcategories.map((s) => ({ ...s, label: say(s.label), helper: say(s.helper) })),
  }));
}
