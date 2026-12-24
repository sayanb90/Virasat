"use client";

import { useT } from "@/lib/i18n/app/useT";
import { Eyebrow, PageTitle, EmptyState } from "@/components/ui/Page";

export default function HelpPage() {
  const t = useT();
  return (
    <div className="pb-10">
      <Eyebrow>{t("Help Centre")}</Eyebrow>
      <PageTitle>{t("Help Centre")}</PageTitle>
      <EmptyState
        body={t("Guides on setting up your notes, choosing a Beneficiary and understanding the check-in will live here.")}
      />
    </div>
  );
}
