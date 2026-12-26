"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorText, messageOf } from "@/components/auth/Fields";
import type { Subscription } from "@/lib/billing/purchase";
import type { Translate } from "@/lib/i18n/app/useT";

/**
 * What the Owner has, in the app's Settings and on the plans page. It leads
 * with what they can still do, never with what they owe, and says nothing
 * about why a payment failed.
 */
export function PlanStatus({ subscription: s, t, onStop }: { subscription: Subscription; t: Translate; onStop: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");

  const stop = async () => {
    setStopping(true);
    setError("");
    try {
      await onStop();
      setAsking(false);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setStopping(false);
    }
  };

  const lines: string[] = [];
  if (s.state === "released") lines.push(t("Your notes have already been sent to your family."));
  else if (s.state === "archived") lines.push(t("This account is closed to changes. You can still read your notes."));
  else if (s.lifetime) lines.push(t("You have legaCrypt for life. There is nothing more to pay."));
  else if (s.state === "past_due") {
    lines.push(t("Your last payment did not go through. Everything still works for now."));
    lines.push(t("If it stays unpaid, you will be able to read your notes, but not add or change them. Nothing is deleted."));
  } else if (s.state === "grace" || s.state === "preserved") {
    lines.push(t("Your plan has ended. You can read your notes, but not add or change them. Nothing has been deleted, and your family will still receive them."));
  } else if (!s.plan) lines.push(t("You have not chosen a plan yet."));
  else {
    lines.push(s.plan === "yearly" ? t("You have the yearly plan.") : t("You have the monthly plan."));
    if (s.renews) {
      if (s.paidUntil) lines.push(t("It is paid until {date}, and renews by itself.", { date: t.date(s.paidUntil) }));
    } else {
      lines.push(t("You have stopped it, so nothing more will be taken."));
      if (s.paidUntil) {
        lines.push(t("Everything works until {date}. After that you can read your notes, but not add or change them. Nothing is deleted.", { date: t.date(s.paidUntil) }));
      }
    }
  }
  if (s.renews && s.market === "india") lines.push(t("Your bank or UPI app tells you before each payment is taken."));

  return (
    <div>
      {lines.map((line, i) => (
        <p key={line} className={i ? "mt-2 text-[17px] leading-relaxed text-[var(--text-muted)]" : "text-[18px] font-semibold leading-relaxed text-[var(--text)]"}>
          {line}
        </p>
      ))}

      {s.renews &&
        (asking ? (
          <div className="mt-4 rounded-[16px] border border-[var(--border-strong)] p-4">
            <p className="mb-4 text-[17px] leading-relaxed text-[var(--text)]">
              {s.paidUntil
                ? t("Nothing more will be taken from today. What you have paid for lasts until {date}.", { date: t.date(s.paidUntil) })
                : t("Nothing more will be taken from today.")}
            </p>
            <div className="space-y-3">
              <Button size="lg" variant="danger" disabled={stopping} onClick={stop}>
                {stopping ? t("Stopping…") : t("Yes, stop my plan")}
              </Button>
              <Button size="lg" variant="secondary" disabled={stopping} onClick={() => setAsking(false)}>
                {t("Keep my plan")}
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="secondary" className="mt-4" onClick={() => setAsking(true)}>
            {t("Stop my plan")}
          </Button>
        ))}
      <div className="mt-3">
        <ErrorText>{t(error)}</ErrorText>
      </div>
    </div>
  );
}
