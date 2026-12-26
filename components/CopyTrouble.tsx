"use client";

import React, { useEffect, useRef, useSyncExternalStore } from "react";
import Link from "next/link";
import { FileWarning } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useSafety } from "@/components/Safety";
import { useAuth } from "@/lib/auth/client";
import { copyWork, keepFamilyCopies, type CopyProblem, type HandoverStatus } from "@/lib/handover/familyCopy";
import { MAX_FILE_BYTES } from "@/lib/handover/limits";
import { useT, type Translate } from "@/lib/i18n/app/useT";
import { fileSize } from "@/lib/i18n/format";
import { noteHref } from "@/lib/routes";
import { useVaultSession } from "@/lib/vault/VaultSession";

/** Coming back to the app asks the server again; not every glance needs a new attempt. */
const TRY_AGAIN_MS = 60_000;

/** Whether this phone should make copies now, going by what the server last said. */
function shouldMake(status: HandoverStatus | null): boolean {
  if (!status?.readiness.missing.includes("copy") || status.release?.state === "delivered") return false;
  // A new code would stop a release under way. That is the Owner's to decide, not ours.
  return !(status.release && status.handover?.rotateNeeded);
}

/**
 * Keeps every Beneficiary's copy up to date, and says so when it cannot. On
 * every signed-in screen: nobody but the Owner can put this right, and the
 * family would find out only when it is too late.
 */
export function CopyTrouble() {
  const t = useT();
  const { status, refresh } = useSafety();
  const { vaultKey } = useVaultSession();
  const { user } = useAuth();
  const work = useSyncExternalStore(copyWork.subscribe, copyWork.get, copyWork.getServer);
  const tried = useRef<{ vaultKey: CryptoKey; at: number } | null>(null);

  // A refresh that failed last time, or never ran: made up for at the next opening.
  useEffect(() => {
    if (!vaultKey || !user || !shouldMake(status)) return;
    if (tried.current?.vaultKey === vaultKey && Date.now() - tried.current.at < TRY_AGAIN_MS) return;
    tried.current = { vaultKey, at: Date.now() };
    void keepFamilyCopies(vaultKey, user);
  }, [status, vaultKey, user]);

  const mine = vaultKey && work.vaultKey === vaultKey ? work : null;
  const finished = mine?.finished ?? 0;
  useEffect(() => {
    if (finished) void refresh();
  }, [finished, refresh]);

  if (!mine || !user || !vaultKey || !(mine.failed || mine.problems.length) || status?.release?.state === "delivered") return null;
  const again = mine.failed || mine.problems.some((p) => p.kind === "not-sent");
  return (
    <div role="alert" className="mt-4 rounded-[18px] bg-[var(--marigold-soft)] p-5">
      <h2 className="flex items-start gap-2 text-[20px] font-bold leading-snug text-[var(--text)]">
        <FileWarning className="mt-0.5 h-6 w-6 shrink-0 text-[var(--marigold)]" aria-hidden="true" />
        {t("Your family would not receive everything")}
      </h2>
      {mine.failed ? (
        <p className="mt-2 text-[17px] leading-relaxed text-[var(--text)]">
          {t("We could not bring the copies of your notes for your family up to date. Please check your connection and try again.")}
        </p>
      ) : (
        mine.problems.slice(0, 3).map((p, i) => (
          <div key={i} className="mt-2">
            <p className="text-[17px] leading-relaxed text-[var(--text)] [overflow-wrap:anywhere]">{inWords(p, t)}</p>
            {"note" in p && (
              <Link
                href={noteHref(p.note.subcategoryId, p.note.id)}
                className="inline-flex min-h-[44px] items-center text-[17px] font-semibold text-[var(--action)] hover:underline"
              >
                {t("Open this note")}
              </Link>
            )}
          </div>
        ))
      )}
      {again && (
        <Button variant="secondary" onClick={() => void keepFamilyCopies(vaultKey, user)} disabled={mine.running} className="mt-3 w-full">
          {mine.running ? t("One moment…") : t("Try again")}
        </Button>
      )}
    </div>
  );
}

function inWords(p: CopyProblem, t: Translate): string {
  if (p.kind === "not-sent") {
    return t("The newest copy of your notes for {name} is not with us yet. Until it is, {name} could miss your latest changes.", { name: p.person });
  }
  const about = { name: p.person, title: p.note.title };
  if (p.kind === "unreadable") {
    return t("Your note <q>{title}</q> does not open, so {name} would receive it without its words. Please write it again.", about);
  }
  const size = fileSize(t.lang, p.size);
  return p.kind === "file"
    ? t("The file in your note <q>{title}</q> is {size}, too large for any email. {name} would receive the note without it. Please replace it with a file smaller than {max}.", {
        ...about,
        size,
        max: fileSize(t.lang, MAX_FILE_BYTES),
      })
    : t("The files in your notes for {name} are too large together. The largest is in your note <q>{title}</q> ({size}), and {name} would receive that note without it. Please make that file smaller, or remove it.", {
        ...about,
        size,
      });
}
