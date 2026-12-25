"use client";

import { useT } from "@/lib/i18n/app/useT";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Eyebrow, PageTitle, EmptyState } from "@/components/ui/Page";
import type { VaultItemRecord } from "@/lib/state/mockDatabase";
import { apiFetch } from "@/lib/auth/client";

export default function InheritedNotesPage() {
  const t = useT();
  const [notes, setNotes] = useState<VaultItemRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch("/api/inherited");
        const data = await res.json();
        if (!cancelled && data.success) setNotes(data.notes);
      } catch (err) {
        console.error("Could not load inherited notes:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="pb-12">
      <Eyebrow>{t("Inherited notes")}</Eyebrow>
      <PageTitle>{t("Notes left to you")}</PageTitle>

      {loading ? (
        <p className="py-10 text-center text-[17px] text-[var(--text-muted)]">{t("Loading…")}</p>
      ) : notes.length === 0 ? (
        <EmptyState
          body={t("Notes from people who named you as their Beneficiary will appear here once they are ready to read. They show up only when the moment of transfer arrives.")}
          action={
            <Link
              href="/help"
              className="text-[18px] font-semibold text-[var(--action)] hover:underline"
            >
              {t("Learn how this works")}
            </Link>
          }
        />
      ) : (
        <ul className="space-y-3">
          {notes.map((note) => (
            <li
              key={note.id}
              className="rounded-[16px] border border-[var(--border)] bg-white p-4"
            >
              <p className="text-[19px] font-bold text-[var(--text)]">{note.title ?? t("A note left to you")}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
