"use client";

import { useT, type Translate } from "@/lib/i18n/app/useT";
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CircleCheck, Pause, ShieldCheck, TriangleAlert } from "lucide-react";
import { Eyebrow, PageTitle } from "@/components/ui/Page";
import { Button } from "@/components/ui/Button";
import type { PhaseInfo } from "@/lib/state/heartbeatMachine";
import { apiFetch } from "@/lib/auth/client";
import { useSafety } from "@/components/Safety";
import { list } from "@/lib/i18n/format";
import { withTimeout } from "@/lib/withTimeout";

interface SafetyState {
  simulatedElapsedDays: number;
  phaseInfo: PhaseInfo;
  lastCheckInDate: string;
  onVacation: boolean;
  vacationUntil: string | null;
  checkInCycleDays: number;
}

/** Plain-language status, deliberately free of phase numbers and percentages. */
function describe(state: SafetyState, t: Translate): {
  tone: "calm" | "paused" | "attention";
  headline: string;
  detail: string;
} {
  if (state.onVacation && state.vacationUntil) {
    return {
      tone: "paused",
      headline: t("Your safety timer is paused"),
      detail: t("You told us you are away until {date}. We will not contact you before then, and the time you are away is added back when you return.", {
        date: t.date(state.vacationUntil),
      }),
    };
  }

  if (state.phaseInfo.isTriggered) {
    return {
      tone: "attention",
      headline: t("We have asked your people to check on you"),
      detail:
        t("We did not hear from you in time, so we have asked your Witnesses and Beneficiaries to look in on you. Nothing is sent unless one of each confirms and 21 more days pass. Check in now if you are alright."),
    };
  }

  if (state.phaseInfo.phase === 0) {
    return {
      tone: "calm",
      headline: t("You are all set"),
      detail:
        t("There is nothing for you to do. legaCrypt stays quiet and will only get in touch if a long time passes without hearing from you."),
    };
  }

  return {
    tone: "attention",
    headline: t("We have been trying to reach you"),
    detail:
      state.phaseInfo.daysRemaining === 1
        ? t("Please confirm you are well. If we do not hear from you within 1 day, we will ask the people you chose to check on you.")
        : t("Please confirm you are well. If we do not hear from you within {days} days, we will ask the people you chose to check on you.", {
            days: state.phaseInfo.daysRemaining,
          }),
  };
}

export default function SafetyCheckInPage() {
  const t = useT();
  const [state, setState] = useState<SafetyState | null>(null);
  const [saving, setSaving] = useState(false);
  const [justCheckedIn, setJustCheckedIn] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState("");
  const { status: safety, copyTrouble, refresh } = useSafety();
  const readiness = safety?.readiness;
  /** Beneficiaries who would not receive all their notes as they are now. */
  const behind = (safety?.copies ?? []).filter((c) => c.state !== "current" && c.state !== "none-needed").map((c) => c.name);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await withTimeout(async (signal) => (await apiFetch("/api/heartbeat", { signal })).json());
        if (cancelled) return;
        if (data.success) setState(data);
        setFailed(!data.success);
      } catch (err) {
        console.error("Could not load safety state:", err);
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const checkIn = useCallback(async () => {
    setSaving(true);
    setError("");
    setJustCheckedIn(false);
    try {
      const data = await withTimeout(async (signal) =>
        (await apiFetch("/api/heartbeat", { method: "POST", signal })).json()
      );
      if (!data.success) throw new Error(data.error);
      setJustCheckedIn(true);
      setReloadToken((n) => n + 1);
      await refresh(); // a check-in also stops a release
    } catch (err) {
      console.error("Check-in failed:", err);
      setError(t("We could not reach legaCrypt, so your check-in may not have been noted. Please check your connection and press the button again."));
    } finally {
      setSaving(false);
    }
  }, [refresh, t]);

  if (!state && failed) {
    return (
      <div role="alert" className="py-14 text-center">
        <p className="mb-5 text-[17px] leading-relaxed text-[var(--text)]">
          {t("We could not find out how things stand. Please check your connection and try again.")}
        </p>
        <Button
          onClick={() => {
            setFailed(false);
            setReloadToken((n) => n + 1);
            void refresh();
          }}
        >
          {t("Try again")}
        </Button>
      </div>
    );
  }
  if (!state) {
    return <p className="py-14 text-center text-[17px] text-[var(--text-muted)]">{t("Loading…")}</p>;
  }

  const status = describe(state, t);
  const Icon =
    status.tone === "calm" ? CircleCheck : status.tone === "paused" ? Pause : TriangleAlert;
  const accent =
    status.tone === "calm"
      ? { bg: "var(--success-soft)", fg: "var(--success)" }
      : status.tone === "paused"
        ? { bg: "var(--action-soft)", fg: "var(--action)" }
        : { bg: "var(--marigold-soft)", fg: "var(--marigold)" };

  const lastCheckIn = t.date(state.lastCheckInDate);

  return (
    <div className="pb-12">
      <Eyebrow>{t("Safety check-in")}</Eyebrow>
      <PageTitle>{t("Are you well?")}</PageTitle>

      {readiness?.missing.some((m) => m !== "copy") && !safety?.release && (
        <div role="alert" className="mb-6 rounded-[18px] bg-[var(--marigold-soft)] p-5">
          <h2 className="text-[20px] font-bold leading-snug text-[var(--text)]">{t("Your notes cannot reach your family yet")}</h2>
          <p className="mt-2 text-[17px] leading-relaxed text-[var(--text)]">
            {readiness.missing.includes("witness") && readiness.missing.includes("beneficiary")
              ? t("Name a Witness and a Beneficiary, and send each of them their email from your own mail.")
              : readiness.missing.includes("witness")
                ? t("Name a Witness and send them their email from your own mail. A Witness and a Beneficiary must both confirm before anything is sent.")
                : readiness.missing.includes("beneficiary")
                  ? t("Name a Beneficiary and send them their email from your own mail.")
                  : t("Your code has to change, so everyone needs a new email from you.")}
          </p>
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
            <Link href="/witnesses" className="text-[17px] font-semibold text-[var(--action)] hover:underline">{t("Witnesses")}</Link>
            <Link href="/beneficiaries" className="text-[17px] font-semibold text-[var(--action)] hover:underline">{t("Beneficiaries")}</Link>
          </div>
        </div>
      )}

      {/* Still being made. When it cannot be, every screen says so above (components/CopyTrouble.tsx). */}
      {behind.length > 0 && !copyTrouble && safety?.release?.state !== "delivered" && (
        <p role="status" className="mb-6 rounded-[14px] bg-[var(--marigold-soft)] p-4 text-[17px] leading-relaxed text-[var(--text)]">
          {t("The newest copy of your notes is not ready yet for: {names}.", { names: list(t.lang, behind) })}
        </p>
      )}

      {/* "Nothing for you to do" would not be true while a copy is behind. */}
      {!(status.tone === "calm" && (behind.length > 0 || copyTrouble)) && (
        <div
          className="rounded-[18px] p-5"
          style={{ backgroundColor: accent.bg }}
        >
          <Icon
            className="mb-3 h-10 w-10"
            style={{ color: accent.fg }}
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <h2 className="text-[22px] font-bold leading-snug text-[var(--text)]">
            {status.headline}
          </h2>
          <p className="mt-2 text-[17px] leading-relaxed text-[var(--text)]">{status.detail}</p>
        </div>
      )}

      {justCheckedIn && (
        <p role="status" className="mt-4 text-[17px] font-semibold text-[var(--success)]">
          {t("Thank you — we have noted that you are well.")}
        </p>
      )}

      {error && (
        <p role="alert" className="mt-4 text-[17px] font-semibold leading-relaxed text-[var(--danger)]">
          {error}
        </p>
      )}

      {!state.onVacation && (
        <div className="mt-6">
          <Button size="lg" onClick={checkIn} disabled={saving}>
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            {saving ? t("One moment…") : t("I am safe and well")}
          </Button>
        </div>
      )}

      <dl className="mt-9 divide-y divide-[var(--border)] border-y border-[var(--border)]">
        <div className="flex items-baseline justify-between gap-4 py-4">
          <dt className="text-[17px] text-[var(--text-muted)]">{t("Last heard from you")}</dt>
          <dd className="text-[17px] font-semibold text-[var(--text)]">{lastCheckIn}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 py-4">
          <dt className="text-[17px] text-[var(--text-muted)]">{t("You check in")}</dt>
          <dd className="text-[17px] font-semibold text-[var(--text)]">
            {state.checkInCycleDays === 365
              ? t("Once a year")
              : t("Every {days} days", { days: state.checkInCycleDays })}
          </dd>
        </div>
        {!state.onVacation && !state.phaseInfo.isTriggered && (
          <div className="flex items-baseline justify-between gap-4 py-4">
            <dt className="text-[17px] text-[var(--text-muted)]">{t("Quiet for another")}</dt>
            <dd className="text-[17px] font-semibold text-[var(--text)]">
              {state.phaseInfo.daysRemaining === 1 ? t("1 day") : t("{days} days", { days: state.phaseInfo.daysRemaining })}
            </dd>
          </div>
        )}
      </dl>

      <div className="mt-8 flex flex-wrap gap-x-6 gap-y-3">
        <Link
          href="/settings"
          className="text-[18px] font-semibold text-[var(--action)] hover:underline"
        >
          {state.onVacation ? t("Manage vacation mode") : t("Going away? Pause check-ins")}
        </Link>
        <Link
          href="/beneficiaries"
          className="text-[18px] font-semibold text-[var(--action)] hover:underline"
        >
          {t("Who receives your notes")}
        </Link>
      </div>
    </div>
  );
}
