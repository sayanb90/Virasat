import type { LocalePack } from "../types";

/** Australia. Super is passed on by a nomination held by the fund, and some nominations run out: hence the date. */
export const AU_PACK: LocalePack = {
  code: "AU",
  name: "Australia",
  language: "en",
  subcategories: {
    "insurance.life": { label: "Life Insurance", helper: "Your life insurance, including any held through your super, the insurers, and where the policies are kept" },
    "insurance.property": { label: "Home & Contents Insurance", helper: "Building and contents policies, and the insurers" },
    "insurance.motor": { label: "Car Insurance", helper: "Policies covering your vehicles, and the names of the insurers" },
    "insurance.health": { label: "Medicare & Private Health Cover", helper: "Where your Medicare card is kept, and the name of any private health fund" },
    "banks.retirement": { label: "Super & Age Pension", helper: "The name of each super fund, and whether the Age Pension is paid to you" },
    "liabilities.secured": { label: "Mortgage & Secured Loans", helper: "Your mortgage and anything else secured on your property, and the lenders" },
    "liabilities.tax": { label: "Tax & Legal Dues", helper: "Where past tax returns are kept, your tax agent's details, and anything still owed" },
    "family.ids": { label: "Passport, Licence & ID", helper: "Where your passport, driver licence and birth certificate are kept" },
    "family.lawyers": { label: "Solicitors & Advisers", helper: "Contact details for your solicitor, accountant or financial adviser" },
    "family.will": { label: "Will & Executor", helper: "Where your will is kept, which solicitor holds it, and who the executor is" },
    "family.wishes": { label: "Advance Care Directive", helper: "Where your advance care directive is kept, and who can make medical decisions for you" },
  },
  additions: {
    banks: [
      {
        id: "banks.nominees",
        label: "Super Death Benefit Nominations",
        helper: "Who you have nominated with each super fund, whether the nomination is binding, and the date you signed it",
        essential: true,
      },
    ],
  },
  order: {
    banks: ["banks.accounts", "banks.retirement", "banks.nominees"],
    family: ["family.will", "family.wishes", "family.ids"],
  },
};
