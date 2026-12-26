# Before we can take payments (SCRUM-86)

What Razorpay needs before it gives live keys, what it costs, and what else
must be true. Read on Razorpay's own pages on 26 December 2026. They
change: check again before applying. The app is free until this is done.

## 1. The account

- [ ] A Razorpay account in the name of the business, with KYC passed. For a
      private limited company: the company's PAN, incorporation details, the
      signatory's identity documents and the bank account. A sole proprietor
      gives their own PAN and proof of the business. GST details if registered.
      [Activation checklist][kyc]
- [ ] A clear description of the business. Razorpay's terms refuse businesses
      "within the scope of laws which are not absolutely clear or are
      ambiguous". Say what we are: private, encrypted note storage, sold by
      subscription. Not wills, not legal services, not insurance. [Terms][terms]

## 2. The website

Without these Razorpay gives no live keys. [Website details][site]

| Razorpay asks for | Give it |
| --- | --- |
| Contact us | `/contact/` |
| Pricing details | `/pricing/` |
| Terms and conditions | `/terms/` |
| Privacy policy | `/privacy/` |
| Cancellation and refunds, with timelines | `/refunds/` |
| Shipping policy (nothing is shipped) | `/refunds/#delivery` |
| About us (asked for when details are changed) | `/contact/#who` |

- [ ] `deploy/site-details.txt` is filled in and the site is published
      (`docs/deploy.md` §3b). Razorpay checks the pages automatically.
- [ ] A lawyer has read the pages (`docs/legal-brief.md`).
- [ ] A sample invoice (PNG, JPG or PDF).
- [ ] A test account and password, if a customer signs in to pay. The plans
      page asks for a code by email instead, so ask Razorpay how its reviewer
      should get in.
- [ ] Someone reads the contact inbox. Razorpay may pose as a customer, buy,
      ask for a refund and write to support. [Terms][terms]

## 3. Products to switch on

- [ ] **Subscriptions**, with four plans at the amounts in
      `lib/billing/plans.ts` (the rupee plans include GST: Rs 23.60 and
      Rs 259.60). Put their ids in `deploy/.env`.
- [ ] **Payment Links**, for the plan for life.
- [ ] **International payments**, a separate request that Razorpay's banks must
      approve. It needs the terms, privacy, refund and shipping pages.
      [International cards][intl]
- [ ] Ask in writing whether *recurring* payments in US dollars are on for this
      account. Razorpay lists Subscriptions among the products that take
      foreign currency, by card only, for eligible accounts. [Overview][intl2]
- [ ] The webhook and its secret, with the events listed in
      `deploy/.env.example`.

## 4. What it costs

From [Razorpay's price list][price]. GST of 18% is added to the fee, not to
the payment. There is no set-up or yearly fee.

| | Fee |
| --- | --- |
| Cards, UPI and netbanking in India | 2% |
| Corporate cards | 2.15% |
| International cards | up to 3% |
| Subscriptions, by card | 0.9% on top |
| Subscriptions, by UPI or bank mandate | "on request": ask |
| Normal refund | free, but the fee on the payment is not given back ([Refunds][refund]) |

So a monthly plan of Rs 23.60 by Indian card costs about 81 paise in fees
(2.9%, plus GST on it), and $3 by foreign card about 14 cents.

A refund takes Razorpay 3 to 5 working days, and the bank 5 to 7 more. Our
refund page says up to 12. A failed renewal is tried again once a day for
three days, then the subscription is halted. [Retries][retry]

## 5. Things Razorpay will not check

- [ ] **GST registration.** We charge 18% in India, so we need a GSTIN and tax
      invoices. For sales abroad without GST, ask an accountant about the
      yearly Letter of Undertaking.
- [ ] **VAT abroad.** Selling a digital service to consumers in the EU means VAT
      at the customer's rate from the first sale: the EUR 10,000 threshold is
      not for sellers outside the EU ([EU One Stop Shop][oss]). The UK, Canada
      and Australia have rules of their own. `lib/billing/plans.ts` adds no tax
      outside India, so the tax would come out of the $3. Decide before selling
      there.
- [ ] **Withdrawal button.** Since 19 June 2026 a site that sells to EU
      consumers needs an online withdrawal function (Directive (EU) 2023/2673).
      The plans page needs one before we sell there.
- [ ] **Google Play.** An app may not lead people to another way to pay unless
      it is enrolled in one of Google's programmes ([Payments policy][play]).
      If the app links to a policy page, that page must not lead on to a page
      where one can pay.

## 6. Decisions still open

- What someone who never pays gets once plans start. The pages say nothing.
- Money back within 14 days: for everyone, or only where the law says so (the
  draft)?
- A date for the first paid plan. The pages promise none.

[kyc]: https://razorpay.com/blog/razorpay-merchant-activation-checklist/
[terms]: https://razorpay.com/terms/
[site]: https://razorpay.com/docs/payments/dashboard/account-settings/business-website-details/
[intl]: https://razorpay.com/docs/payments/international-payments/international-debit-credit-cards/
[intl2]: https://razorpay.com/docs/payments/international-payments/
[price]: https://razorpay.com/pricing/
[refund]: https://razorpay.com/docs/payments/refunds/normal/
[retry]: https://razorpay.com/docs/payments/subscriptions/payment-retries/
[oss]: https://vat-one-stop-shop.ec.europa.eu/one-stop-shop_en
[play]: https://support.google.com/googleplay/android-developer/answer/10281818
