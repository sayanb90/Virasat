"use client";

import { useT } from "@/lib/i18n/app/useT";
import React from "react";
import { Eyebrow, PageTitle } from "@/components/ui/Page";
import { HolderList } from "@/components/HolderList";

export default function BeneficiaryPage() {
  const t = useT();
  return (
    <div className="pb-12">
      <Eyebrow>{t("Beneficiary")}</Eyebrow>
      <PageTitle>{t("Who receives your notes")}</PageTitle>

      <p className="mb-4 text-[17px] leading-relaxed text-[var(--text-muted)]">
        {t("These are the people your notes go to if something happens to you. Each one receives the notes you chose for them, and every note you left for nobody in particular, in one PDF locked with a code.")}
      </p>
      <p className="mb-6 text-[17px] leading-relaxed text-[var(--text-muted)]">
        {t("Send each person their email from your own mail. Without it they cannot ask for your notes, and nobody else, legaCrypt included, can open them.")}
      </p>

      <HolderList role="beneficiary" />
    </div>
  );
}
