"use client";

import React, { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Heading, messageOf } from "@/components/auth/Fields";
import { apiUrl } from "@/lib/config";
import { list } from "@/lib/i18n/format";
import { serverError } from "@/lib/i18n/serverErrors";
import { useLinkLanguage } from "@/lib/i18n/useLinkLanguage";

/**
 * "I am here — stop it", from the warning email legaCrypt sends the Owner
 * while a release is under way.
 *
 * The stop token travels after the `#`, so a mail provider's link scanner
 * never sees it. Opening the link is the intent: stopping can only ever
 * delay a release, never expose anything.
 */
export default function StopReleasePage() {
  const { lang, t } = useLinkLanguage();
  const [state, setState] = useState<"working" | "done" | "failed">("working");
  const [error, setError] = useState("");
  /** People who already had notes when it was stopped. */
  const [hadNotes, setHadNotes] = useState<string[]>([]);

  useEffect(() => {
    const token = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    (async () => {
      try {
        const res = await fetch(apiUrl("/api/handover/stop"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error ?? "There is nothing to stop. This link may already have been used.");
        setHadNotes(Array.isArray(data.hadNotes) ? data.hadNotes : []);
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
          title={t("stop.done.title")}
          body={hadNotes.length ? t("stop.part.body", { names: list(lang, hadNotes) }) : t("stop.done.body")}
        />
      ) : (
        <Heading
          title={t("stop.failed.title")}
          body={`${serverError(lang, error)} ${t("stop.failed.hint")}`}
        />
      )}
    </div>
  );
}
