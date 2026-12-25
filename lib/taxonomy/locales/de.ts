import type { LocalePack } from "../types";

/** Germany. The English names carry the German one, because that is the word on the paper. */
export const DE_PACK: LocalePack = {
  code: "DE",
  name: "Germany",
  language: "de",
  subcategories: {
    "banks.retirement": { label: "Pensions (Rente)", helper: "Your state pension, any company or private pensions, and who pays each one" },
    "assets.realestate": { label: "Property (Grundbuch)", helper: "Where the purchase contract and the land register extracts (Grundbuchauszug) are kept" },
    "family.will": { label: "Will (Testament, Erbvertrag)", helper: "Where your will or inheritance contract is kept, and whether it is registered or held by a notary or a court" },
    "family.care": { label: "Power of Attorney (Vorsorgevollmacht)", helper: "Who holds your Vorsorgevollmacht, and where the original is kept" },
    "family.wishes": { label: "Living Will (Patientenverfügung)", helper: "Where your Patientenverfügung is kept, and who knows about it" },
  },
  order: {
    family: ["family.will", "family.care", "family.wishes", "family.ids"],
  },
};
