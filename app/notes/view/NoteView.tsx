"use client";

import { useT } from "@/lib/i18n/app/useT";
import React, { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { categoryHref, newNoteHref } from "@/lib/routes";
import { Calendar, Paperclip, Trash2, UserRound } from "lucide-react";
import { useLocale } from "@/lib/locale/LocaleProvider";
import { describeSubcategory, locateSubcategory } from "@/lib/taxonomy";
import { useVaultSession } from "@/lib/vault/VaultSession";
import { useAuth } from "@/lib/auth/client";
import { UnlockScreen } from "@/components/UnlockScreen";
import { NoteForm } from "@/components/NoteForm";
import { Breadcrumb, EmptyState } from "@/components/ui/Page";
import { Button, ButtonLink } from "@/components/ui/Button";
import { BottomBar } from "@/components/ui/BottomBar";
import { refreshFamilyCopiesInBackground } from "@/lib/handover/familyCopy";
import { decryptNoteBody, deleteNote, fetchBeneficiaries, fetchNotes, type Note } from "@/lib/vault/notes";
import type { BeneficiaryRecord } from "@/lib/state/mockDatabase";

export default function NoteView() {
  const t = useT();
  // Both travel in the query string: note ids are minted at runtime, and the
  // app is a static export. `sub` is carried as well as `id` because the
  // breadcrumb and back link are drawn before the note loads — and still have
  // to make sense if it turns out not to exist.
  const params = useSearchParams();
  const subcategoryId = params.get("sub") ?? "";
  const noteId = params.get("id") ?? "";
  const router = useRouter();
  const { country, taxonomy, ready } = useLocale();
  const { vaultKey } = useVaultSession();
  const { user } = useAuth();

  const [note, setNote] = useState<Note | null>(null);
  const [body, setBody] = useState("");
  const [fileName, setFileName] = useState<string | undefined>();
  const [beneficiaries, setBeneficiaries] = useState<BeneficiaryRecord[]>([]);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Bumping this re-runs the fetch effect (used after an edit is saved).
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (!vaultKey) return;
    let cancelled = false;

    (async () => {
      try {
        const all = await fetchNotes(vaultKey);
        if (cancelled) return;

        const found = all.find((n) => n.id === noteId) ?? null;
        setNote(found);

        if (found) {
          try {
            const decrypted = await decryptNoteBody(found, vaultKey);
            if (cancelled) return;
            setBody(decrypted.body);
            setFileName(decrypted.fileName);
          } catch {
            if (!cancelled) setError(t("We could not open this note with your current passphrase."));
          }
        }
      } catch (err) {
        console.error("Could not load note:", err);
        if (!cancelled) setError(t("We could not load this note."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [vaultKey, noteId, reloadToken, t]);

  useEffect(() => {
    fetchBeneficiaries().then(setBeneficiaries).catch(() => setBeneficiaries([]));
  }, []);

  const location = locateSubcategory(taxonomy, subcategoryId);
  // A note filed under another market's subcategory (e.g. the India-only
  // banks.nominees, after switching to International) is still the user's
  // note. Fall back to the cross-pack lookup for its labels rather than
  // telling them it does not exist.
  const labels = location
    ? { groupLabel: location.group.label, subcategoryLabel: location.subcategory.label }
    : describeSubcategory(country, subcategoryId);

  const handleDelete = async () => {
    if (!note) return;
    const ok = window.confirm(
      t("Delete <q>{title}</q>? Your family will no longer receive this note. This cannot be undone.", { title: note.title })
    );
    if (!ok) return;

    try {
      await deleteNote(note.id);
      if (vaultKey && user) refreshFamilyCopiesInBackground(vaultKey, user);
      router.replace(categoryHref(subcategoryId));
    } catch (err) {
      console.error("Delete failed:", err);
      setError(t("We could not delete this note. Please try again."));
    }
  };

  if (!vaultKey) return <UnlockScreen />;
  if (!ready) return null;

  if (loading) {
    return <p className="py-14 text-center text-[17px] text-[var(--text-muted)]">{t("Opening your note…")}</p>;
  }

  if (!note) {
    return (
      <EmptyState
        title={t("We could not find that note")}
        body={t("It may have been deleted, or the link may be out of date.")}
        action={<ButtonLink href="/notes" size="lg">{t("Back to categories")}</ButtonLink>}
      />
    );
  }

  if (editing) {
    return (
      <NoteForm
        mode="edit"
        groupLabel={labels.groupLabel}
        subcategoryLabel={labels.subcategoryLabel}
        subcategoryId={subcategoryId}
        vaultKey={vaultKey}
        beneficiaries={beneficiaries}
        noteId={note.id}
        initialTitle={note.title}
        initialBody={body}
        initialFileName={fileName}
        initialBeneficiaryId={note.assignedBeneficiaryIds[0]}
        onCancel={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          setLoading(true);
          setReloadToken((n) => n + 1);
        }}
      />
    );
  }

  const recipient = beneficiaries.find((b) => b.id === note.assignedBeneficiaryIds[0]);
  const updated = new Date(note.updatedAt);

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex-1">
        <Breadcrumb parent={{ label: labels.groupLabel, href: "/notes" }} current={labels.subcategoryLabel} />

        <h1 className="text-[30px] font-bold leading-tight tracking-[-0.02em] text-[var(--text)]">
          {note.title}
        </h1>

        <p className="mt-2 flex items-center gap-2 text-[16px] text-[var(--text-faint)]">
          <Calendar className="h-[18px] w-[18px]" aria-hidden="true" />
          <time dateTime={note.updatedAt}>
            {t.date(updated)}
          </time>
        </p>

        {error && (
          <p role="alert" className="mt-4 text-[16px] text-[var(--danger)]">
            {error}
          </p>
        )}

        {body.trim() ? (
          <p className="mt-6 whitespace-pre-wrap text-[19px] leading-relaxed text-[var(--text)]">
            {body}
          </p>
        ) : (
          <p className="mt-6 text-[17px] italic text-[var(--text-faint)]">
            {t("This note has a title but no details yet.")}
          </p>
        )}

        {fileName && (
          <div className="mt-6 flex items-center gap-3 rounded-[12px] bg-[var(--surface-sunken)] px-4 py-3">
            <Paperclip className="h-5 w-5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-[17px] text-[var(--text)]">{fileName}</span>
          </div>
        )}

        {recipient && beneficiaries.length > 1 && (
          <p className="mt-6 flex items-center gap-2 text-[17px] text-[var(--text-muted)]">
            <UserRound className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
            {t("Goes to {name}", { name: recipient.name })}
          </p>
        )}

        <div className="mt-10">
          <Button variant="danger" onClick={handleDelete}>
            <Trash2 className="h-5 w-5" aria-hidden="true" />
            {t("Delete this note")}
          </Button>
        </div>
      </div>

      <BottomBar>
        <ButtonLink href={newNoteHref(subcategoryId)} variant="quiet" className="flex-1">
          {t("New note")}
        </ButtonLink>
        <Button onClick={() => setEditing(true)} className="flex-1">
          {t("Edit")}
        </Button>
      </BottomBar>
    </div>
  );
}
