import type { LocalePack } from "../types";

/** Portugal. A registered living will runs out, so its date matters. */
export const PT_PACK: LocalePack = {
  code: "PT",
  name: "Portugal",
  language: "pt",
  subcategories: {
    "insurance.life": { label: "Life Insurance (Seguros de vida)", helper: "Each seguro de vida, the insurer, and where the policy is kept" },
    "banks.retirement": { label: "Pensions (Pensões)", helper: "Which pensions are paid to you and by whom, and any private pension plan" },
    "family.will": { label: "Will & Heirs (Testamento, herdeiros)", helper: "Which notary holds your will, and who should look after the estate" },
    "family.wishes": { label: "Living Will (Testamento vital)", helper: "Where your testamento vital is kept, whether it is registered with RENTEV, and the date it runs out" },
  },
  order: {
    family: ["family.will", "family.wishes", "family.ids"],
  },
};
