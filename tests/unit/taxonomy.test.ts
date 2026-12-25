/** The country packs (lib/taxonomy): complete, lossless, and only ever content. */
import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { CATEGORY_TREE, COUNTRY_OPTIONS, LOCALE_PACKS, locateSubcategory, resolveTaxonomy, withNotes, type CountryCode } from "@/lib/taxonomy";
import { phoneLanguage, rememberLanguage } from "@/lib/i18n/appLanguage";
import { LANGUAGES } from "@/lib/i18n/languages";
import { appCountry, chooseCountryOnThisPhone, phoneCountry, rememberCountry } from "@/lib/locale/appCountry";

const CODES = Object.keys(LOCALE_PACKS) as CountryCode[];
const shared = CATEGORY_TREE.flatMap((g) => g.subcategories.map((s) => s.id));
const idsIn = (country: CountryCode) => resolveTaxonomy(country).flatMap((g) => g.subcategories.map((s) => s.id));
const everyId = [...new Set(CODES.flatMap(idsIn))];

describe("the country packs", () => {
  test("are the ten approved countries and an international one, India first", () => {
    assert.deepEqual([...CODES].sort(), ["AU", "CA", "DE", "ES", "FR", "GB", "IN", "INTL", "IT", "PT", "US"]);
    assert.equal(COUNTRY_OPTIONS[0].code, "IN");
    assert.equal(COUNTRY_OPTIONS.at(-1)!.code, "INTL");
    for (const code of CODES) assert.equal(LOCALE_PACKS[code].code, code);
  });

  for (const code of CODES) {
    test(`${code}: names only sections that exist, with a label and a hint for each, and takes none away`, () => {
      const pack = LOCALE_PACKS[code];
      const ids = idsIn(code);
      for (const [id, o] of Object.entries(pack.subcategories ?? {})) {
        assert.ok(shared.includes(id), `${id} is not in the shared list`);
        assert.ok(o.label.trim() && o.helper.trim(), id);
      }
      for (const [group, added] of Object.entries(pack.additions ?? {}))
        for (const s of added) {
          assert.ok(s.id.startsWith(`${group}.`) && !shared.includes(s.id), s.id);
          assert.ok(s.label.trim() && s.helper.trim(), s.id);
        }
      for (const [group, order] of Object.entries(pack.order ?? {}))
        for (const id of order) assert.ok(id.startsWith(`${group}.`) && ids.includes(id), `${id} is put first but does not exist`);
      for (const id of shared) assert.ok(ids.includes(id), `${id} is missing`);
      assert.equal(new Set(ids).size, ids.length, "no section twice");
      const labels = resolveTaxonomy(code).flatMap((g) => g.subcategories.map((s) => s.label));
      assert.equal(new Set(labels).size, labels.length, "no two sections with one name");
    });
  }

  test("every section with a note in it is shown in every country, once, in its own group", () => {
    for (const code of CODES) {
      const tree = withNotes(resolveTaxonomy(code), everyId);
      const ids = tree.flatMap((g) => g.subcategories.map((s) => s.id));
      assert.deepEqual([...ids].sort(), [...everyId].sort(), code);
      for (const id of everyId) assert.equal(locateSubcategory(tree, id)!.group.id, id.split(".")[0]);
    }
    const plain = resolveTaxonomy("INTL");
    assert.equal(withNotes(plain, ["banks.accounts"]), plain, "nothing to add, nothing changed");
    assert.equal(withNotes(plain, ["nonsense.id"]).flatMap((g) => g.subcategories).length, shared.length);
  });
});

describe("the first country shown", () => {
  const phone = (languages: string[], stored?: string) => {
    const kept = new Map(stored ? [["legacrypt.country", stored]] : []);
    const g = globalThis as { window?: unknown; localStorage?: unknown };
    Object.defineProperty(g, "localStorage", { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } });
    g.window = { navigator: { languages }, localStorage: g.localStorage };
  };
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  test("is the phone's region; international where we have no pack", () => {
    for (const [languages, expected] of [
      [["en-IN"], "IN"],
      [["hi", "en-US"], "US"],
      [["de-DE", "en"], "DE"],
      [["de-AT", "de-DE"], "INTL"],
      [["zh-Hant-TW"], "INTL"],
      [["en"], "IN"],
    ] as const) {
      phone([...languages]);
      assert.equal(phoneCountry(), expected, languages.join());
    }
  });

  test("brings its language, if we have it on; English if not; and leaves it alone where families read several", () => {
    LANGUAGES.de.signedOffBy = "a test";
    try {
      phone(["en-IN"]);
      chooseCountryOnThisPhone("DE");
      assert.deepEqual([phoneCountry(), phoneLanguage()], ["DE", "de"]);
      chooseCountryOnThisPhone("FR");
      assert.equal(phoneLanguage(), "en", "French is not switched on, and German was for Germany");
      chooseCountryOnThisPhone("DE");
      rememberLanguage("en");
      assert.deepEqual([phoneCountry(), phoneLanguage()], ["DE", "en"], "the language can be changed on its own");
      rememberLanguage("de");
      chooseCountryOnThisPhone("IN");
      assert.equal(phoneLanguage(), "de");
    } finally {
      LANGUAGES.de.signedOffBy = null;
    }
  });

  test("a choice wins over the region, and the account wins over both", () => {
    phone(["en-IN"], "FR");
    assert.equal(phoneCountry(), "FR");
    rememberCountry("PT");
    assert.equal(phoneCountry(), "PT");
    assert.equal(appCountry({ country: "IT" }), "IT");
    assert.equal(appCountry({ country: null }), "PT");
    assert.equal(appCountry(null), "PT");
  });
});
