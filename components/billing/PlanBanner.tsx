"use client";

import React, { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/app/useT";
import { loadPlan, plansAddress } from "@/lib/billing/client";
import type { Subscription } from "@/lib/billing/purchase";

/**
 * On every signed-in screen while a plan is unpaid or over: what the Owner
 * can and cannot do now. Calm on purpose. Nothing is lost, and nothing about
 * the family's side changes, so it must not look like the red warnings.
 */
export function PlanBanner() {
  const t = useT();
  const [plan, setPlan] = useState<Subscription | null>(null);

  // On opening, and on coming back: the Owner may have just paid on the website.
  useEffect(() => {
    let gone = false;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      loadPlan().then((p) => !gone && setPlan(p)).catch((err) => console.error("Could not read the plan:", err));
    };
    load();
    document.addEventListener("visibilitychange", load);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", load);
    };
  }, []);

  const late = plan?.state === "past_due";
  const ended = plan?.state === "grace" || plan?.state === "preserved";
  if (!late && !ended) return null;
  return (
    <div role="status" className="mb-4 mt-4 rounded-[16px] border border-[var(--border-strong)] bg-[var(--action-soft)] p-4 text-[17px] leading-relaxed">
      <p className="font-semibold text-[var(--text)]">
        {ended
          ? t("You can read your notes, but not add or change them, because your plan has ended.")
          : t("Soon you may not be able to add or change notes, because your last payment did not go through.")}
      </p>
      <p className="mt-2 text-[var(--text-muted)]">
        {t("Nothing is deleted, and your family will still receive your notes.")}{" "}
        {t("Plans are chosen and paid for on our website: {address}", { address: plansAddress() })}
      </p>
    </div>
  );
}
