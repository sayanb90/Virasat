"use client";

import { useT, type Translate } from "@/lib/i18n/app/useT";
import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { Eyebrow, PageTitle, EmptyState } from "@/components/ui/Page";
import { Button } from "@/components/ui/Button";
import { ErrorText } from "@/components/auth/Fields";
import { ACTIVITY, ARRIVAL, type AuditLogRecord } from "@/lib/state/activity";
import { useLocale } from "@/lib/locale/LocaleProvider";
import { apiFetch } from "@/lib/auth/client";

/** One entry in words. Entries from before events were recorded stay as they were written. */
function inWords(log: AuditLogRecord, t: Translate, describe: (section: string) => { subcategoryLabel: string }) {
  if (!("event" in log)) return { title: log.action, details: log.details, when: log.timestamp };
  const entry = ACTIVITY[log.event];
  const { date, section, ...facts } = log.facts ?? {};
  return {
    about: t(entry.about),
    title: t(entry.title),
    details: t(entry.details, {
      ...facts,
      ...(date ? { date: t.date(date) } : {}),
      ...(section ? { section: describe(String(section)).subcategoryLabel } : {}),
    }),
    when: t.dateTime(log.at),
    arrival: log.arrival && t(ARRIVAL[log.arrival]),
  };
}

export default function SecurityLogPage() {
  const t = useT();
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const { describe } = useLocale();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  const refresh = useCallback(() => {
    setLoading(true);
    setReloadToken((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch("/api/audit");
        const data = await res.json();
        if (!data.success) throw new Error(data.error);
        if (cancelled) return;
        setLogs(data.logs);
        setFailed(false);
      } catch (err) {
        console.error("Could not load the security log:", err);
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  return (
    <div className="pb-12">
      <Eyebrow>{t("Security log")}</Eyebrow>
      <PageTitle>{t("What legaCrypt has done")}</PageTitle>

      <div className="mb-6 flex gap-3 rounded-[16px] bg-[var(--action-soft)] p-4">
        <ShieldCheck
          className="mt-[2px] h-6 w-6 shrink-0 text-[var(--action)]"
          aria-hidden="true"
        />
        <p className="text-[16px] leading-relaxed text-[var(--text)]">
          {t("A record of every time your notes were scrambled, saved or checked. It never contains what you wrote — only that something happened, and when.")}
        </p>
      </div>

      {loading ? (
        <p className="py-10 text-center text-[17px] text-[var(--text-muted)]">{t("Loading…")}</p>
      ) : failed ? (
        <div className="space-y-5 py-6">
          <ErrorText>{t("We could not load this list. Please check your connection and try again.")}</ErrorText>
          <Button variant="secondary" onClick={refresh}>
            {t("Try again")}
          </Button>
        </div>
      ) : logs.length === 0 ? (
        <EmptyState body={t("Nothing has happened on your account yet. Entries will appear here as you use legaCrypt.")} />
      ) : (
        <>
          <ol className="space-y-3">
            {logs.map((log) => {
              const entry = inWords(log, t, describe);
              return (
                <li key={log.id} className="rounded-[16px] border border-[var(--border)] bg-white p-4">
                  <p className="text-[18px] font-bold leading-snug text-[var(--text)]">{entry.title}</p>
                  <p className="mt-1.5 text-[16px] leading-relaxed text-[var(--text-muted)]">{entry.details}{entry.arrival && ` ${entry.arrival}`}</p>
                  <p className="mt-2 text-[15px] text-[var(--text-faint)]">
                    {entry.when}
                    {entry.about && ` · ${entry.about}`}
                  </p>
                </li>
              );
            })}
          </ol>

          <Button variant="secondary" onClick={refresh} className="mt-5 w-full">
            <RefreshCw className="h-5 w-5" aria-hidden="true" />
            {t("Refresh")}
          </Button>
        </>
      )}
    </div>
  );
}
