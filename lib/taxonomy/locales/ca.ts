import type { LocalePack } from "../types";

/** Canada. Quebec has its own names: an executor there is a liquidator. */
export const CA_PACK: LocalePack = {
  code: "CA",
  name: "Canada",
  subcategories: {
    "insurance.life": { label: "Life Insurance", helper: "Your life insurance policies, including any through an employer, the insurers, and where the policies are kept" },
    "insurance.motor": { label: "Auto Insurance", helper: "Policies covering your vehicles, and the names of the insurers" },
    "insurance.health": { label: "Health Card & Health Insurance", helper: "Where your provincial health card is kept, and any private or workplace health plan" },
    "banks.accounts": { label: "Bank Accounts", helper: "Your chequing and savings accounts, and the names of the banks or credit unions" },
    "banks.retirement": { label: "CPP, OAS, RRSP & RRIF", helper: "Which public pensions are paid to you, and who holds each RRSP, RRIF or workplace pension" },
    "assets.savings": { label: "TFSAs, GICs & Savings", helper: "Your TFSAs, GICs and savings accounts, and who holds them" },
    "liabilities.secured": { label: "Mortgage & Secured Loans", helper: "Your mortgage, home equity lines of credit and anything else secured on your property, and the lenders" },
    "liabilities.tax": { label: "Tax Returns & Dues", helper: "Where past returns and notices of assessment are kept, who prepares them, and anything still owed" },
    "family.ids": { label: "Passport, SIN & ID", helper: "Where your passport, driver's licence, Social Insurance Number and birth certificate are kept. You do not need to write the numbers here" },
    "family.will": { label: "Will & Executor", helper: "Where your will is kept, which lawyer or notary holds it, and who the executor is (in Quebec, the liquidator)" },
    "family.wishes": { label: "My Health Wishes", helper: "Where your written health wishes are kept, and who can decide for you. The name of the document depends on your province" },
  },
  additions: {
    banks: [
      {
        id: "banks.nominees",
        label: "Beneficiaries & Successor Holders",
        helper: "Who you have named on each TFSA, RRSP, RRIF, pension and life insurance policy, and when you last checked it",
        essential: true,
      },
    ],
  },
  order: {
    banks: ["banks.accounts", "banks.nominees", "banks.retirement"],
    family: ["family.will", "family.wishes", "family.ids"],
  },
};
