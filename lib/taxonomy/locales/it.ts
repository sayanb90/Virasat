import type { LocalePack } from "../types";

/** Italy. */
export const IT_PACK: LocalePack = {
  code: "IT",
  name: "Italy",
  language: "it",
  subcategories: {
    "banks.retirement": { label: "Pensions (Pensione INPS)", helper: "Which pensions are paid to you, by INPS or anyone else" },
    "assets.realestate": { label: "Property (Immobili, catasto)", helper: "Where the deeds and the land registry papers (visura catastale) are kept" },
    "family.will": { label: "Will & Notary (Testamento, notaio)", helper: "What kind of will you have made, and who holds it" },
    "family.wishes": { label: "Advance Treatment Wishes (DAT)", helper: "Where your DAT (disposizioni anticipate di trattamento) are kept, and who your trusted person is" },
  },
  order: {
    family: ["family.will", "family.wishes", "family.ids"],
  },
};
