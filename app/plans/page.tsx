"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import NotFound from "@/app/not-found";
import { DigitsField, ErrorText, Field, Heading, INPUT, messageOf } from "@/components/auth/Fields";
import { PlanStatus } from "@/components/billing/PlanStatus";
import { Button } from "@/components/ui/Button";
import { askForCode, openWithCode, PlanError, readPlans, startPayment, stopFromWeb, type PlansPage } from "@/lib/billing/client";
import type { PlanListing } from "@/lib/billing/plans";
import type { Subscription } from "@/lib/billing/purchase";
import { IS_NATIVE_BUILD } from "@/lib/config";
import { useT, type Translate } from "@/lib/i18n/app/useT";
import { isLanguageOn, type LanguageCode } from "@/lib/i18n/languages";

/**
 * Choosing, paying for and stopping a plan, on our website.
 *
 * Not in the app: Google does not let an app sell this outside its own
 * payments (SCRUM-314). The Owner gets in with an emailed code. The password
 * is never asked for here, because it locks the notes.
 *
 * The payment itself is on Razorpay's own page, in another tab. This page
 * then asks our server until the server says it is paid: nothing the browser
 * says counts.
 */
export default IS_NATIVE_BUILD ? NotFound : Plans;

const ASK_EVERY_MS = 4000;

function Plans() {
  const [language, setLanguage] = useState<LanguageCode>();
  const t = useT(language);
  const [step, setStep] = useState<"email" | "code" | "plans" | "returned">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [ticket, setTicket] = useState("");
  const [page, setPage] = useState<PlansPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    document.documentElement.lang = t.lang;
  }, [t.lang]);

  // Razorpay sends people back here in its own tab after a one-time payment.
  // Its word in the address bar proves nothing, so none is repeated.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the address bar, which prerendering has not got
    if (new URLSearchParams(window.location.search).has("razorpay_payment_link_id")) setStep("returned");
  }, []);

  const show = useCallback((p: PlansPage) => {
    setPage(p);
    if (isLanguageOn(p.language)) setLanguage(p.language);
    setStep("plans");
  }, []);

  /** The half hour is over: back to the start, and say why. */
  const failed = useCallback((err: unknown) => {
    setError(messageOf(err));
    if (err instanceof PlanError && err.status === 401) {
      setTicket("");
      setCode("");
      setStep("email");
    }
  }, []);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const reload = useCallback(async () => {
    try {
      show(await readPlans(ticket));
    } catch (err) {
      // A lost connection while waiting is tried again; an ended visit is not.
      if (err instanceof PlanError && err.status === 401) failed(err);
    }
  }, [ticket, show, failed]);

  if (step === "returned") {
    return (
      <Heading
        title={t("Thank you")}
        body={t("If the payment went through, your plan shows in legaCrypt within a few minutes. You can close this page.")}
      />
    );
  }

  if (step === "email") {
    return (
      <form
        className="pb-10"
        onSubmit={(e) => {
          e.preventDefault();
          void attempt(async () => {
            await askForCode(email);
            setStep("code");
          });
        }}
      >
        <Heading title={t("Your legaCrypt plan")} body={t("Type the email address you use for legaCrypt, and we will send you a code.")} />
        <div className="space-y-6">
          <Field id="email" label={t("Email address")}>
            <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} />
          </Field>
          <ErrorText>{t(error)}</ErrorText>
          <Button type="submit" size="lg" disabled={busy || !email.trim()}>
            {t("Send me a code")}
          </Button>
          <p className="text-[16px] leading-relaxed text-[var(--text-muted)]">
            {t("We never ask for your legaCrypt password on a web page. If one does, close it.")}
          </p>
        </div>
      </form>
    );
  }

  if (step === "code") {
    return (
      <form
        className="pb-10"
        onSubmit={(e) => {
          e.preventDefault();
          void attempt(async () => {
            const { token } = await openWithCode(email, code);
            setTicket(token);
            show(await readPlans(token));
          });
        }}
      >
        <Heading title={t("Check your email")} body={t("If {email} has a legaCrypt account, a code of six numbers is on its way.", { email })} />
        <div className="space-y-6">
          <DigitsField id="code" label={t("The code from the email")} value={code} onChange={setCode} autoFocus />
          <ErrorText>{t(error)}</ErrorText>
          <Button type="submit" size="lg" disabled={busy || code.length !== 6}>
            {t("Continue")}
          </Button>
          <Button
            size="lg"
            variant="quiet"
            disabled={busy}
            onClick={() => {
              setError("");
              setCode("");
              setStep("email");
            }}
          >
            {t("Use a different email address")}
          </Button>
        </div>
      </form>
    );
  }

  if (!page) return null;
  const s = page.subscription;
  const closed = s.state === "archived" || s.state === "released";
  const stop = async () => {
    try {
      const subscription = await stopFromWeb(ticket);
      setPage({ ...page, subscription });
    } catch (err) {
      failed(err);
      throw err;
    }
  };
  return (
    <div className="pb-12">
      <Heading title={t("Your legaCrypt plan")} body={page.email} />
      <PlanStatus subscription={s} t={t} onStop={stop} />
      {!closed && !s.lifetime && page.purchasable && <Choose page={page} ticket={ticket} t={t} reload={reload} onError={failed} />}
      <ErrorText>{t(error)}</ErrorText>
    </div>
  );
}

/** Is this what they set out to buy? Only the server's word for it counts. */
function has(s: Subscription, plan: PlanListing["plan"]): boolean {
  return plan === "lifetime" ? s.lifetime : s.plan === plan && s.renews && s.state === "active";
}

function Choose({
  page,
  ticket,
  t,
  reload,
  onError,
}: {
  page: PlansPage;
  ticket: string;
  t: Translate;
  reload: () => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [chosen, setChosen] = useState<{ listing: PlanListing; url: string } | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const s = page.subscription;
  const done = chosen !== null && has(s, chosen.listing.plan);

  useEffect(() => {
    if (!waiting || done) return;
    const timer = setInterval(() => void reload(), ASK_EVERY_MS);
    return () => clearInterval(timer);
  }, [waiting, done, reload]);

  const choose = async (listing: PlanListing) => {
    setBusy(true);
    setError("");
    try {
      setChosen({ listing, url: (await startPayment(ticket, listing.plan)).url });
      setWaiting(false);
    } catch (err) {
      setError(messageOf(err));
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  // With a plan running, the only other thing to buy is the one that ends all paying.
  const offered = page.plans.filter((p) => p.plan === "lifetime" || !(s.renews && s.state === "active"));

  if (chosen && !done) {
    const { listing, url } = chosen;
    const once = listing.plan === "lifetime";
    return (
      <section className="mt-8 rounded-[18px] border-2 border-[var(--action)] p-5" aria-labelledby="chosen">
        <h2 id="chosen" className="text-[20px] font-bold text-[var(--text)]">
          {nameOf(t, listing)}: {priceOf(t, listing)}
        </h2>
        <ul className="mt-3 space-y-2 text-[17px] leading-relaxed text-[var(--text-muted)]">
          {once ? (
            <>
              <li>{t("This is one payment. Nothing more is ever taken.")}</li>
              {s.renews && <li>{t("The plan you have now stops by itself once this is paid.")}</li>}
            </>
          ) : (
            <>
              <li>{listing.plan === "yearly" ? t("It is taken every year until you stop it.") : t("It is taken every month until you stop it.")}</li>
              <li>{t("You can stop whenever you like, here or in the app, and keep what you have paid for.")}</li>
              {s.paidUntil && !s.renews && s.state === "active" && (
                <li>{t("The first payment is taken on {date}, when what you have already paid for ends.", { date: t.date(s.paidUntil) })}</li>
              )}
            </>
          )}
          <li>{t("You pay on a page of Razorpay, our payment company. We never see your card or bank details.")}</li>
        </ul>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => setWaiting(true)}
          data-ui="button"
          className="mt-5 inline-flex min-h-[60px] w-full items-center justify-center gap-2.5 rounded-[14px] bg-[var(--action)] px-6 text-[18px] font-semibold text-white hover:bg-[var(--action-hover)]"
        >
          {t("Go to the payment page")}
          <ExternalLink className="h-5 w-5" aria-hidden="true" />
        </a>
        {waiting && (
          <p role="status" className="mt-4 rounded-[14px] bg-[var(--action-soft)] p-4 text-[17px] leading-relaxed text-[var(--text)]">
            {t("When you have paid, come back here. This page changes by itself, usually within a minute.")}
          </p>
        )}
        <Button size="lg" variant="quiet" className="mt-3" onClick={() => setChosen(null)}>
          {t("Choose something else")}
        </Button>
      </section>
    );
  }

  return (
    <section className="mt-8" aria-label={t("Plans")}>
      {done && (
        <p role="status" className="mb-6 rounded-[14px] bg-[var(--success-soft)] p-4 text-[17px] font-semibold leading-relaxed text-[var(--text)]">
          {t("Thank you. Your plan is in place.")}
        </p>
      )}
      <ul className="space-y-4">
        {offered.map((listing) => (
          <li key={listing.plan} className="rounded-[18px] border border-[var(--border-strong)] p-5">
            <h2 className="text-[20px] font-bold text-[var(--text)]">{nameOf(t, listing)}</h2>
            <p className="mt-1 text-[20px] text-[var(--text)]">{priceOf(t, listing)}</p>
            {listing.price.gst > 0 && (
              <p className="text-[16px] text-[var(--text-muted)]">
                {t("{net} and {percent}% GST", { net: t.money(listing.price.net, listing.price.currency), percent: listing.price.gstPercent })}
              </p>
            )}
            {listing.savesVsMonthly ? (
              <p className="text-[16px] text-[var(--text-muted)]">
                {t("{amount} less than paying every month for a year", { amount: t.money(listing.savesVsMonthly, listing.price.currency) })}
              </p>
            ) : null}
            <Button size="lg" variant="secondary" className="mt-4" disabled={busy} onClick={() => choose(listing)}>
              {listing.plan === "monthly" ? t("Choose monthly") : listing.plan === "yearly" ? t("Choose yearly") : t("Choose for life")}
            </Button>
          </li>
        ))}
      </ul>
      <div className="mt-4">
        <ErrorText>{t(error)}</ErrorText>
      </div>
    </section>
  );
}

function nameOf(t: Translate, { plan }: PlanListing): string {
  return plan === "monthly" ? t("Monthly") : plan === "yearly" ? t("Yearly") : t("For life");
}

/** What is really taken, tax included. */
function priceOf(t: Translate, { interval, price }: PlanListing): string {
  const amount = t.money(price.total, price.currency);
  if (interval === "month") return t("{amount} a month", { amount });
  return interval === "year" ? t("{amount} a year", { amount }) : t("{amount}, once", { amount });
}
