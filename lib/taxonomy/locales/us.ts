import type { LocalePack } from "../types";

/** United States. Many accounts here pass by a form held by the bank or fund, so "who I have named" leads. */
export const US_PACK: LocalePack = {
  code: "US",
  name: "United States",
  language: "en",
  subcategories: {
    "insurance.life": { label: "Life Insurance", helper: "Your life insurance policies, including any through an employer, the insurers, and where the policies are kept" },
    "insurance.property": { label: "Home & Renters Insurance", helper: "Policies covering your home and what is in it, and the insurers" },
    "insurance.motor": { label: "Auto Insurance", helper: "Policies covering your vehicles, and the names of the insurers" },
    "insurance.health": { label: "Health Insurance & Medicare", helper: "Medicare, Medicaid, employer or private health plans, and where the cards are kept" },
    "banks.accounts": { label: "Bank Accounts", helper: "Your checking and savings accounts, and the names of the banks or credit unions" },
    "banks.brokerage": { label: "Brokerage & Mutual Funds", helper: "Investment accounts, and the names of the brokers or fund companies" },
    "banks.retirement": { label: "401(k), IRA & Social Security", helper: "Each 401(k), 403(b), IRA or pension and who runs it, and whether Social Security is being paid to you" },
    "assets.realestate": { label: "Real Estate", helper: "Where the deed, mortgage papers, title insurance and property tax bills are kept" },
    "assets.vehicles": { label: "Cars & Vehicles", helper: "Where the title, registration and any loan papers are kept for each vehicle" },
    "liabilities.secured": { label: "Mortgage & Secured Loans", helper: "Your mortgage, home equity loans and anything else secured on your property, and the lenders" },
    "liabilities.student": { label: "Student Loans", helper: "Federal and private student loans, and who services them" },
    "liabilities.tax": { label: "Federal & State Taxes", helper: "Where past tax returns are kept, who prepares them, and anything still owed" },
    "family.ids": { label: "Social Security, Passport & ID", helper: "Where your Social Security card, passport, driver's license and birth certificate are kept. You do not need to write the numbers here" },
    "family.will": { label: "Will & Trusts", helper: "Where your will or living trust is kept, which lawyer has a copy, and who the executor or trustee is" },
    "family.wishes": { label: "Advance Directive & Health Care Proxy", helper: "Where your advance directive or living will is kept, and who can make medical decisions for you" },
  },
  additions: {
    banks: [
      {
        id: "banks.nominees",
        label: "Beneficiary Designations",
        helper: "Who you have named on each retirement account, life insurance policy and bank account, and when you last checked it",
        essential: true,
      },
    ],
  },
  order: {
    banks: ["banks.accounts", "banks.nominees", "banks.retirement"],
    family: ["family.will", "family.wishes", "family.ids"],
  },
};
