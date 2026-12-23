"use client";

import React, { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { cancelRecoveryByLink } from "@/lib/auth/client";
import { Heading, messageOf } from "@/components/auth/Fields";
import { serverError } from "@/lib/i18n/serverErrors";
import { useLinkLanguage } from "@/lib/i18n/useLinkLanguage";

/**
 * "This is not me — stop it", from the recovery-started email.
 *
 * The cancel token travels after the `#`, so it is never sent to a server
 * by the browser or seen by a mail provider's link scanner. Opening the link
 * is the intent; there is nothing more to confirm, because cancelling can
 * only ever delay a recovery.
 */
export default function CancelRecoveryPage() {
  const { lang, t } = useLinkLanguage();
  const [state, setState] = useState<"working" | "done" | "failed">("working");
  const [error, setError] = useState("");

  useEffect(() => {
    const token = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    (async () => {
      try {
        await cancelRecoveryByLink(token);
        setState("done");
      } catch (err) {
        setError(messageOf(err));
        setState("failed");
      }
    })();
  }, []);

  if (state === "working") return null;

  return (
    <div className="pb-8">
      <ShieldCheck className="mx-auto mt-10 h-14 w-14 text-[var(--success)]" strokeWidth={1.5} aria-hidden="true" />
      {state === "done" ? (
        <Heading
          title={t("cancel.done.title")}
          body={t("cancel.done.body")}
        />
      ) : (
        <Heading title={t("stop.failed.title")} body={serverError(lang, error)} />
      )}
    </div>
  );
}
