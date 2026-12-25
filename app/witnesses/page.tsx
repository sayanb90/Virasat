"use client";

import { useT } from "@/lib/i18n/app/useT";
import React from "react";
import { Eyebrow, PageTitle } from "@/components/ui/Page";
import { HolderList } from "@/components/HolderList";
import { MAX_WITNESSES } from "@/lib/handover/limits";

export default function WitnessesPage() {
  const t = useT();
  return (
    <div className="pb-12">
      <Eyebrow>{t("Witnesses")}</Eyebrow>
      <PageTitle>{t("Witnesses")}</PageTitle>

      <p className="mb-4 text-[17px] leading-relaxed text-[var(--text-muted)]">
        {t("A Witness confirms the news if something happens to you. Name one or two people outside the family who would hear it: a close friend, your doctor, your lawyer.")}
      </p>
      <p className="mb-6 text-[17px] leading-relaxed text-[var(--text-muted)]">
        {t("Nothing is ever sent on one person's word. A Witness and a Beneficiary must both confirm, and then we wait 21 days, warning you all along. If you are well, one tap stops it. A Witness never receives your notes.")}
      </p>

      <HolderList role="witness" max={MAX_WITNESSES} />
    </div>
  );
}
