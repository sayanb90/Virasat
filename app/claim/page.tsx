"use client";

import { useT } from "@/lib/i18n/app/useT";
import React from "react";
import { Mail } from "lucide-react";
import { Eyebrow, PageTitle } from "@/components/ui/Page";

/**
 * Where a Beneficiary used to open released notes.
 *
 * That page read the Owner's vault without signing in, which only worked
 * while the server had a single, open vault. With accounts it cannot work,
 * and by design it should not: notes are now handed over by email, as a
 * password-protected PDF and a separate email with the code
 * (the Authentication design page (Notion) §7, built in phase 3b). Older release emails still
 * link here, so the page stays and says what happens instead.
 */
export default function ClaimPage() {
  const t = useT();
  return (
    <div className="pb-12">
      <Eyebrow>{t("For family")}</Eyebrow>
      <PageTitle>{t("Notes left in your care")}</PageTitle>

      <div className="flex items-start gap-4 rounded-[18px] bg-[var(--action-soft)] p-5">
        <Mail className="mt-1 h-7 w-7 shrink-0 text-[var(--action)]" aria-hidden="true" />
        <div className="space-y-3 text-[17px] leading-relaxed text-[var(--text)]">
          <p>
            {t.rich("When someone leaves notes to you in legaCrypt, they reach you <b>by email</b>: one email with the notes as a locked PDF, and a separate email with the code that opens it.")}
          </p>
          <p>{t("There is nothing to sign in to here, and you do not need the legaCrypt app.")}</p>
          <p className="text-[var(--text-muted)]">
            {t("If you have been sent a legaCrypt email asking you to confirm something, please use the button in that email.")}
          </p>
        </div>
      </div>
    </div>
  );
}
