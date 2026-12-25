import type { LocalePack } from "../types";

/** United Kingdom. Powers of attorney have other names in Scotland and Northern Ireland. */
export const GB_PACK: LocalePack = {
  code: "GB",
  name: "United Kingdom",
  language: "en",
  subcategories: {
    "insurance.property": { label: "Home & Contents Insurance", helper: "Buildings and contents policies, and the insurers" },
    "insurance.motor": { label: "Car Insurance", helper: "Policies covering your vehicles, and the names of the insurers" },
    "banks.accounts": { label: "Bank & Building Society Accounts", helper: "Your current and savings accounts, and the names of the banks or building societies" },
    "banks.retirement": { label: "State, Workplace & Private Pensions", helper: "Each pension and who pays it, including the State Pension and any from old jobs" },
    "assets.savings": { label: "ISAs, Premium Bonds & Savings", helper: "Your ISAs, Premium Bonds and savings accounts, who holds them, and where the papers are kept" },
    "assets.vehicles": { label: "Cars & Vehicles", helper: "Where the V5C log book, MOT and finance papers are kept for each vehicle" },
    "liabilities.secured": { label: "Mortgage & Secured Loans", helper: "Your mortgage and anything else secured on your home, and the lenders" },
    "home.utilities": { label: "Bills & Council Tax", helper: "Council tax, gas, electricity, water, phone and internet, and the names of the providers" },
    "family.ids": { label: "Passport, Licence & National Insurance", helper: "Where your passport, driving licence, National Insurance number and birth certificate are kept" },
    "family.lawyers": { label: "Solicitors & Advisers", helper: "Contact details for your solicitor, accountant or financial adviser" },
    "family.will": { label: "Will & Probate", helper: "Where your will is kept, which solicitor holds it, and who the executors are" },
    "family.care": { label: "Lasting Power of Attorney", helper: "Which powers of attorney you have made, who can act for you, and where the documents are kept. In Scotland and Northern Ireland they have other names" },
  },
  order: {
    family: ["family.will", "family.care", "family.wishes", "family.ids"],
  },
};
