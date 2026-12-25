import type { LocalePack } from "../types";

/** Spain. */
export const ES_PACK: LocalePack = {
  code: "ES",
  name: "Spain",
  language: "es",
  subcategories: {
    "insurance.life": { label: "Life Insurance (Seguros de vida)", helper: "Each seguro de vida, the insurer, and where the policy is kept" },
    "banks.retirement": { label: "Pensions (Pensiones)", helper: "Which pensions are paid to you and by whom, and any private pension plan" },
    "family.will": { label: "Will & Notary (Testamento, notaría)", helper: "Which notary holds your will, and when you signed it" },
    "family.wishes": { label: "Advance Instructions (Instrucciones previas)", helper: "Where your instrucciones previas are kept, and who can speak for you. Some regions use another name" },
  },
  order: {
    family: ["family.will", "family.wishes", "family.ids"],
  },
};
