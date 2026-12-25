/** The Owner's app in every language (lib/i18n/app). */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { APP, appText } from "@/lib/i18n/app";
import type { LanguageCode } from "@/lib/i18n/languages";
import { MESSAGES } from "@/lib/i18n/messages";
import { SERVER_ERRORS } from "@/lib/i18n/serverErrors";
import { appSentences } from "./appSentences";
import { EXPLAINED } from "./computedSentences";

const { sentences, computed } = appSentences();
const CODES = Object.keys(APP) as Array<keyof typeof APP>;
const needed = new Set(sentences.keys());
for (const c of computed) for (const s of EXPLAINED[c.code]?.() ?? []) needed.add(s);
const blanks = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();
const tags = (s: string) => (s.match(/<[^>]*>/g) ?? []).sort();

describe("the Owner's screens", () => {
  test("the search really finds the screens' sentences", () => {
    assert.ok(sentences.size > 200, `only ${sentences.size}`);
    for (const s of ["My notes", "Are you well?", "Save", "Every 6 months", "Name a Witness"]) assert.ok(needed.has(s), s);
  });

  test("a sentence that comes from a variable is explained, so it is translated too", () => {
    for (const c of computed) assert.ok(EXPLAINED[c.code], `${c.file}: t(${c.code}) — say in computedSentences.ts where its words come from`);
  });

  for (const lang of CODES) {
    test(`${lang}: every sentence is there, with the same blanks and marks, and nothing is left over`, () => {
      const missing = [...needed].filter((s) => !APP[lang][s] && !SERVER_ERRORS[s]);
      assert.deepEqual(missing, [], `not translated to ${lang}`);
      for (const [english, ours] of Object.entries(APP[lang])) {
        assert.ok(needed.has(english), `${lang}: no screen says this any more: ${english}`);
        assert.deepEqual(blanks(ours), blanks(english), `${lang}: ${english}`);
        assert.deepEqual(tags(ours), tags(english), `${lang}: ${english}`);
      }
    });

    test(`${lang}: the emails name the buttons as the screens do`, () => {
      assert.equal(MESSAGES[lang]["button.safe"], APP[lang]["I am safe and well"]);
      assert.ok(MESSAGES[lang]["registered.signin"].includes(`<q>${APP[lang]["Forgot your password?"]}</q>`));
      assert.equal(MESSAGES[lang]["warning.button"], APP[lang]["I am here — stop it"]);
    });
  }

  test("an unknown sentence is shown in English, and English is never looked up", () => {
    assert.equal(appText("de", "Something nobody translated, {name}", { name: "Meera" }), "Something nobody translated, Meera");
    assert.equal(appText("en" as LanguageCode, "Remove {name}", { name: "Anil" }), "Remove Anil");
    assert.equal(appText("de", "Remove {name}", { name: "Anil" }), "Anil entfernen");
  });
});
