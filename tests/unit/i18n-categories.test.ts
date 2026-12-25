/** The categories in every language (lib/i18n/categories). */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { CATEGORIES, categoryText, COVERS, inLanguage } from "@/lib/i18n/categories";
import { LANGUAGES, type LanguageCode } from "@/lib/i18n/languages";
import { CATEGORY_TREE, LOCALE_PACKS, resolveTaxonomy, type CountryCode } from "@/lib/taxonomy";

const words = (country: CountryCode) =>
  resolveTaxonomy(country).flatMap((g) => [g.label, ...g.subcategories.flatMap((s) => [s.label, s.helper])]);
const shared = CATEGORY_TREE.flatMap((g) => [g.label, ...g.subcategories.flatMap((s) => [s.label, s.helper])]);
const inUse = new Set([...shared, ...(Object.keys(LOCALE_PACKS) as CountryCode[]).flatMap(words)]);

describe("the categories in other languages", () => {
  for (const lang of Object.keys(CATEGORIES) as Array<keyof typeof CATEGORIES>) {
    test(`${lang}: the shared list and its own countries are complete, and nothing is left over`, () => {
      const needed = new Set([...shared, ...COVERS[lang].flatMap(words)]);
      assert.deepEqual([...needed].filter((s) => !CATEGORIES[lang][s]?.trim()), []);
      assert.deepEqual(Object.keys(CATEGORIES[lang]).filter((s) => !inUse.has(s)), [], "no longer in lib/taxonomy");
    });

    test(`${lang}: no two sections of a country have the same name`, () => {
      for (const country of ["INTL", ...COVERS[lang]] as CountryCode[]) {
        const labels = inLanguage(resolveTaxonomy(country), lang).flatMap((g) => g.subcategories.map((s) => s.label));
        const twice = labels.filter((l, i) => labels.indexOf(l) !== i);
        assert.deepEqual(twice, [], country);
      }
    });
  }

  test("every country whose language we have is covered by that language", () => {
    for (const pack of Object.values(LOCALE_PACKS)) {
      if (!pack.language || pack.language === "en") continue;
      assert.ok(COVERS[pack.language].includes(pack.code), `${pack.code} in ${pack.language}`);
    }
  });

  test("only the words change: ids, icons and order stay, and an unknown name stays English", () => {
    const tree = resolveTaxonomy("DE");
    const german = inLanguage(tree, "de");
    const shape = (t: typeof tree) => t.map((g) => [g.id, g.icon, g.subcategories.map((s) => s.id)]);
    assert.deepEqual(shape(german), shape(tree));
    assert.equal(german.find((g) => g.id === "family")!.subcategories[0].label, "Testament und Erbvertrag");
    assert.equal(categoryText("de", "401(k), IRA & Social Security"), "401(k), IRA & Social Security");
    for (const lang of Object.keys(LANGUAGES) as LanguageCode[]) assert.ok(categoryText(lang, "Uncategorised"));
  });
});
