"use client";

import React, { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Heading, messageOf } from "@/components/auth/Fields";
import { apiUrl } from "@/lib/config";

/**
 * "I am here — stop it", from the warning email legaCrypt sends the Owner
 * while a release is under way.
 *
 * The stop token travels after the `#`, so a mail provider's link scanner
 * never sees it. Opening the link is the intent: stopping can only ever
 * delay a release, never expose anything.
 */
export default function StopReleasePage() {
  const [state, setState] = useState<"working" | "done" | "failed">("working");
  const [error, setError] = useState("");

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
        if (!res.ok || !data.success) throw new Error(data.error ?? "This link has already been used, or has expired.");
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
          title="Stopped. We are glad you are well."
          body="Nothing has been sent to anyone. The people who confirmed have been told it was a mistake. Your notes are exactly as they were."
        />
      ) : (
        <Heading
          title="We could not stop it from this link"
          body={`${error} If a release is still under way, open the legaCrypt app: the banner on the check-in screen stops it.`}
        />
      )}
    </div>
  );
}
