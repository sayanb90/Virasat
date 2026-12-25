import type { LocalePack } from "../types";

/** France. A notary settles most estates and asks for the livret de famille first. */
export const FR_PACK: LocalePack = {
  code: "FR",
  name: "France",
  language: "fr",
  subcategories: {
    "insurance.life": { label: "Life Insurance (Assurance-vie)", helper: "Each assurance-vie contract, the insurer, and where the contract is kept" },
    "family.will": { label: "Will & Notary (Testament, notaire)", helper: "Which notary holds your will, or where you keep it" },
    "family.wishes": { label: "Advance Directives (Directives anticipées)", helper: "Where your directives anticipées are kept, and who your trusted person (personne de confiance) is" },
  },
  additions: {
    family: [
      {
        id: "family.livret",
        label: "Family Record Book (Livret de famille)",
        helper: "Where your livret de famille is kept, with any marriage or PACS contract",
        essential: true,
      },
    ],
  },
  order: {
    family: ["family.livret", "family.will", "family.wishes", "family.ids"],
  },
};
