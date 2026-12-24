"use client";

import { useT } from "@/lib/i18n/app/useT";
import { newNoteHref, noteHref } from "@/lib/routes";
import React, { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Plus } from "lucide-react";
import { useLocale } from "@/lib/locale/LocaleProvider";
import { describeSubcategory, locateSubcategory } from "@/lib/taxonomy";
import { useVaultSession } from "@/lib/vault/VaultSession";
import { UnlockScreen } from "@/components/UnlockScreen";
import { Breadcrumb, EmptyState } from "@/components/ui/Page";
import { ButtonLink } from "@/components/ui/Button";
import { decryptNoteBody, fetchNotes, type Note } from "@/lib/vault/notes";

const ALL = "__all__";

export default function CategoryView() {
  const t = useT();
  const subcategoryId = useSearchParams().get("sub") ?? "";
  const { country, taxonomy, ready } = useLocale();
  const { vaultKey } = useVaultSession();

  const [notes, setNotes] = useState<Note[]>([]);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  // The chip selection is derived from the route, with the user's override
  // scoped to the subcategory they chose it on. Navigating to a sibling
  // therefore resets the filter without needing an effect.
  const [override, setOverride] = useState<{ for: string; value: string } | null>(null);
  const filter = override?.for === subcategoryId ? override.value : subcategoryId;
  const selectFilter = (value: string) => setOverride({ for: subcategoryId, value });

  const location = locateSubcategory(taxonomy, subcategoryId);

  useEffect(() => {
    if (!vaultKey) return;
    let cancelled = false;

    (async () => {
      try {
        const all = await fetchNotes(vaultKey);
        if (cancelled) return;
        setNotes(all);

        // Preview text lives inside the ciphertext, so each card needs a
        // decrypt. Failures are per-note and must not blank the whole list.
        const entries = await Promise.all(
          all.map(async (note) => {
            try {
              const { body } = await decryptNoteBody(note, vaultKey);
              return [note.id, body] as const;
            } catch {
              return [note.id, ""] as const;
            }
          })
        );
        if (!cancelled) setPreviews(Object.fromEntries(entries));
      } catch (err) {
        console.error("Could not load notes:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [vaultKey]);

  if (!vaultKey) return <UnlockScreen />;
  if (!ready) return null;

  if (!location) {
    // The subcategory is not in the active locale, but notes filed under it
    // are still the user's. Show them with borrowed labels rather than
    // claiming the category — and so the notes — do not exist.
    const described = describeSubcategory(country, subcategoryId);
    const orphanNotes = notes.filter((n) => n.subcategoryId === subcategoryId);

    return (
      <div className="pb-28">
        <Breadcrumb
          parent={{ label: described.groupLabel, href: "/notes" }}
          current={described.subcategoryLabel}
        />
        <p className="mb-5 rounded-[14px] bg-[var(--marigold-soft)] px-4 py-3 text-[16px] leading-relaxed text-[var(--text)]">
          {t("This section does not apply in the country you have selected, so it is hidden from your categories. Your notes in it are safe, and will reappear if you switch back.")}
        </p>

        {orphanNotes.length === 0 ? (
          <EmptyState
            body={t("There is nothing filed here.")}
            action={<ButtonLink href="/notes" size="lg">{t("Back to categories")}</ButtonLink>}
          />
        ) : (
          <ul className="space-y-3">
            {orphanNotes.map((note) => (
              <li key={note.id}>
                <Link
                  href={noteHref(note.subcategoryId, note.id)}
                  className="block rounded-[16px] border border-[var(--border)] bg-white p-4 transition-colors hover:border-[var(--action-border)] hover:bg-[var(--action-soft)]"
                >
                  <p className="text-[19px] font-bold leading-snug text-[var(--text)]">
                    {note.title}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  const { group, subcategory: sub } = location;
  const groupSubIds = new Set(group.subcategories.map((s) => s.id));
  const groupNotes = notes.filter((n) => groupSubIds.has(n.subcategoryId));

  // Only offer a chip for siblings that actually hold something, so the row
  // stays short on a phone.
  const chipSubs = group.subcategories.filter(
    (s) => s.id === subcategoryId || groupNotes.some((n) => n.subcategoryId === s.id)
  );

  const visible = filter === ALL ? groupNotes : groupNotes.filter((n) => n.subcategoryId === filter);

  return (
    <div className="pb-28">
      <Breadcrumb parent={{ label: group.label, href: "/notes" }} current={sub.label} />

      {chipSubs.length > 1 && (
        <div className="-mx-4 mb-5 flex gap-2.5 overflow-x-auto px-4 pb-1">
          <Chip label={t("All")} active={filter === ALL} onClick={() => selectFilter(ALL)} />
          {chipSubs.map((s) => (
            <Chip
              key={s.id}
              label={s.label}
              active={filter === s.id}
              onClick={() => selectFilter(s.id)}
            />
          ))}
        </div>
      )}

      {loading ? (
        <p className="py-10 text-center text-[17px] text-[var(--text-muted)]">{t("Opening your notes…")}</p>
      ) : visible.length === 0 ? (
        <EmptyState
          title={t("Nothing here yet")}
          body={sub.helper}
          action={
            <ButtonLink href={newNoteHref(sub.id)} size="lg">
              {t("Add your first note")}
            </ButtonLink>
          }
        />
      ) : (
        <ul className="space-y-3">
          {visible.map((note) => {
            const preview = previews[note.id]?.trim();
            return (
              <li key={note.id}>
                <Link
                  href={noteHref(note.subcategoryId, note.id)}
                  className="block rounded-[16px] border border-[var(--border)] bg-white p-4 transition-colors hover:border-[var(--action-border)] hover:bg-[var(--action-soft)]"
                >
                  <p className="text-[19px] font-bold leading-snug text-[var(--text)]">
                    {note.title}
                  </p>
                  {preview && (
                    <p className="mt-1 line-clamp-2 text-[17px] leading-relaxed text-[var(--text-faint)]">
                      {preview}
                    </p>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {/* Floating add button, matching the reference app's anchored FAB. */}
      <Link
        href={newNoteHref(sub.id)}
        aria-label={t("Add a note under {category}", { category: sub.label })}
        className="fixed bottom-[max(28px,calc(env(safe-area-inset-bottom)+12px))] left-1/2 z-30 flex h-16 w-16 -translate-x-1/2 items-center justify-center rounded-[20px] bg-[var(--action)] text-white shadow-lg transition-colors hover:bg-[var(--action-hover)]"
      >
        <Plus className="h-8 w-8" aria-hidden="true" />
      </Link>
    </div>
  );
}

function Chip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-full px-5 text-[16px] font-semibold transition-colors ${
        active
          ? "bg-[var(--action)] text-white"
          : "bg-[var(--surface-sunken)] text-[var(--text-muted)] hover:bg-[var(--action-soft)] hover:text-[var(--action)]"
      }`}
    >
      {label}
    </button>
  );
}
