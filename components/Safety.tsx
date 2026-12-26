"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { apiFetch, useAuth } from "@/lib/auth/client";
import { copyWork, fetchHandoverStatus, type HandoverStatus } from "@/lib/handover/familyCopy";
import { useT } from "@/lib/i18n/app/useT";
import { list } from "@/lib/i18n/format";
import { useVaultSession } from "@/lib/vault/VaultSession";
import { withTimeout } from "@/lib/withTimeout";

/**
 * How things stand with the Owner's safety, for every signed-in screen.
 *
 * One rule: the app never looks fine unless the server has just said so. If
 * we cannot ask, the header says we are not connected, and a "stop" that got
 * no answer is reported as not done.
 */
export type SafetyLight = "checking" | "well" | "attention" | "unknown";

interface Safety {
  light: SafetyLight;
  status: HandoverStatus | null;
  /** The phone tried to bring the family's copies up to date and could not (./CopyTrouble.tsx). */
  copyTrouble: boolean;
  refresh: () => Promise<void>;
}

const SafetyContext = createContext<Safety>({ light: "checking", status: null, copyTrouble: false, refresh: async () => {} });
export const useSafety = () => useContext(SafetyContext);

export function SafetyProvider({ children }: { children: React.ReactNode }) {
  const { status: signedIn, user } = useAuth();
  const { vaultKey } = useVaultSession();
  const work = useSyncExternalStore(copyWork.subscribe, copyWork.get, copyWork.getServer);
  // Whose it is, so that one account's state is never shown to the next.
  const owner = signedIn === "unlocked" ? (user?.email ?? null) : null;
  const [answer, setAnswer] = useState<{ owner: string; status: HandoverStatus | null; reached: boolean } | null>(null);
  const asked = useRef(0);

  const refresh = useCallback(async () => {
    if (!owner) return;
    const turn = ++asked.current;
    const status = await withTimeout((signal) => fetchHandoverStatus(signal)).catch((err) => {
      console.error("Could not find out how things stand:", err);
      return null;
    });
    if (turn !== asked.current) return;
    // Unanswered: keep what we knew, so a warning never vanishes with the connection.
    setAnswer((before) =>
      status
        ? { owner, status, reached: true }
        : { owner, status: before?.owner === owner ? before.status : null, reached: false }
    );
  }, [owner]);

  // On opening, and on coming back to the app: a release can start meanwhile.
  useEffect(() => {
    void refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  const mine = answer && answer.owner === owner ? answer : null;
  const status = mine?.status ?? null;
  const copyTrouble =
    vaultKey !== null && work.vaultKey === vaultKey && (work.failed || work.problems.length > 0) && status?.release?.state !== "delivered";
  const light: SafetyLight = !mine
    ? "checking"
    : status?.release || status?.checkInDue || copyTrouble || status?.emailTrouble.owner || status?.emailTrouble.people.length
      ? "attention"
      : mine.reached
        ? "well"
        : "unknown";
  const value = useMemo(() => ({ light, status, copyTrouble, refresh }), [light, status, copyTrouble, refresh]);
  return <SafetyContext.Provider value={value}>{children}</SafetyContext.Provider>;
}

/**
 * Someone has reported the Owner dead. Shown on every signed-in screen, with
 * the one button that stops it, because the Owner may open the app anywhere.
 */
export function ReleaseWarning() {
  const t = useT();
  const { status, refresh } = useSafety();
  const [stopping, setStopping] = useState(false);
  /** The release we stopped, by when it started: another may begin later. */
  const [stopped, setStopped] = useState<string | null>(null);
  /** Who already had notes and code when it was stopped. */
  const [hadNotes, setHadNotes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const release = status?.release;
  const sentTo = release?.sentTo ?? [];

  const stop = async () => {
    if (!release) return;
    setStopping(true);
    setError("");
    try {
      const data = await withTimeout(async (signal) =>
        (await apiFetch("/api/handover/stop", { method: "POST", signal })).json()
      );
      if (data.success) {
        setStopped(release.startedAt);
        setHadNotes(sentTo);
      } else setError(data.error);
      await refresh();
    } catch (err) {
      console.error("Stopping the release failed:", err);
      setError("We could not reach legaCrypt, so this may not have been stopped. Please check your connection and press the button again.");
    } finally {
      setStopping(false);
    }
  };

  if (release?.state === "delivered") {
    return (
      <p role="status" className="mt-4 rounded-[16px] border border-[var(--border-strong)] p-4 text-[17px] leading-relaxed text-[var(--text)]">
        {t("Your notes have already been sent to your family.")}
      </p>
    );
  }
  if (!release || release.startedAt === stopped) {
    return stopped ? (
      <p role="status" className="mt-4 rounded-[16px] bg-[var(--success-soft)] p-4 text-[17px] font-semibold leading-relaxed text-[var(--text)]">
        {hadNotes.length
          ? t("Stopped. These people already had your notes, and we have told them you are well: {names}. Your code has to change, so everyone needs a new email from you.", {
              names: list(t.lang, hadNotes),
            })
          : t("Stopped. Your notes are not being sent to anyone.")}
      </p>
    ) : null;
  }
  return (
    <div role="alert" className="mt-4 rounded-[18px] border-2 border-[var(--danger)] bg-white p-5">
      <h2 className="flex items-start gap-2 text-[22px] font-bold leading-snug text-[var(--text)]">
        <TriangleAlert className="mt-1 h-6 w-6 shrink-0 text-[var(--danger)]" aria-hidden="true" />
        {t("Someone has told us you have passed away")}
      </h2>
      <p className="mt-2 text-[17px] leading-relaxed text-[var(--text)]">
        {t(release.confirmedBy.length > 1 ? "{names} have confirmed it." : "{names} has confirmed it.", {
          names: list(t.lang, release.confirmedBy),
        })}{" "}
        {sentTo.length
          ? t("Your notes have already gone to: {names}. The rest goes as soon as we can send it, unless you stop it.", { names: list(t.lang, sentTo) })
          : release.coolingOffEndsAt
          ? t("Your notes go to your family on {date} unless you stop it.", { date: t.date(release.coolingOffEndsAt) })
          : t("Nothing is sent until a Witness and a Beneficiary have both confirmed and 21 days have passed.")}
      </p>
      {error && <p className="mt-3 text-[17px] font-semibold leading-relaxed text-[var(--danger)]">{t(error)}</p>}
      <Button size="lg" variant="danger" onClick={stop} disabled={stopping} className="mt-4 w-full">
        {stopping ? t("Stopping…") : t("I am here — stop it")}
      </Button>
    </div>
  );
}
