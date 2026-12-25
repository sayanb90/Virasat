"use client";

import { useT } from "@/lib/i18n/app/useT";
import { localDateTime } from "@/lib/i18n/format";
import React, { useRef, useState, useSyncExternalStore } from "react";
import { Download, ShieldCheck, Trash2, Upload } from "lucide-react";
import { Eyebrow, PageTitle } from "@/components/ui/Page";
import { Button } from "@/components/ui/Button";
import { useVaultSession } from "@/lib/vault/VaultSession";
import { UnlockScreen } from "@/components/UnlockScreen";
import { fetchStoredNotes, restoreNote } from "@/lib/vault/notes";
import {
  BackupFormatError,
  backupFileName,
  buildBackup,
  downloadBackup,
  forgetBackup,
  getHistoryServerSnapshot,
  getHistorySnapshot,
  parseBackup,
  recordBackup,
  subscribeHistory,
} from "@/lib/vault/backup";

export default function BackupPage() {
  const t = useT();
  const { vaultKey } = useVaultSession();
  const history = useSyncExternalStore(
    subscribeHistory,
    getHistorySnapshot,
    getHistoryServerSnapshot
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const restoreInput = useRef<HTMLInputElement>(null);

  // History lives in this browser only; the backup files themselves are
  // wherever the user chose to put them.

  const makeBackup = async () => {
    if (!vaultKey) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const notes = await fetchStoredNotes(vaultKey);
      const backup = buildBackup(notes);
      const fileName = backupFileName(new Date(backup.createdAt));
      downloadBackup(backup, fileName);

      recordBackup({
        id: `bk-${Date.now()}`,
        createdAt: backup.createdAt,
        noteCount: backup.noteCount,
        fileName,
      });
      setMessage(
        backup.noteCount === 1
          ? t("Saved 1 note to {file}.", { file: fileName })
          : t("Saved {count} notes to {file}.", { count: backup.noteCount, file: fileName })
      );
    } catch (err) {
      console.error("Backup failed:", err);
      setError(t("We could not make a backup just now. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const restore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !vaultKey) return;

    setBusy(true);
    setError("");
    setMessage("");
    try {
      const backup = parseBackup(await file.text());

      let restored = 0;
      for (const note of backup.notes) {
        if (await restoreNote(note, vaultKey)) restored += 1;
      }

      setMessage(
        backup.notes.length === 1
          ? t("Restored {restored} of 1 note. Open My notes to check them.", { restored })
          : t("Restored {restored} of {count} notes. Open My notes to check them.", { restored, count: backup.notes.length })
      );
    } catch (err) {
      if (err instanceof BackupFormatError) {
        setError(err.message);
      } else {
        console.error("Restore failed:", err);
        setError(t("We could not read that backup. Please try another file."));
      }
    } finally {
      setBusy(false);
    }
  };

  if (!vaultKey) return <UnlockScreen />;

  return (
    <div className="pb-12">
      <Eyebrow>{t("Backup")}</Eyebrow>
      <PageTitle>{t("Backup")}</PageTitle>

      <div className="mb-6 flex gap-3 rounded-[16px] bg-[var(--action-soft)] p-4">
        <ShieldCheck
          className="mt-[2px] h-6 w-6 shrink-0 text-[var(--action)]"
          aria-hidden="true"
        />
        <p className="text-[16px] leading-relaxed text-[var(--text)]">
          {t("A backup file stays encrypted. Nothing is unscrambled to make it, so it is safe to keep on Google Drive, iCloud or a USB stick — and just as unreadable as it is here without your passphrase.")}
        </p>
      </div>

      <div className="space-y-3">
        <Button size="lg" onClick={makeBackup} disabled={busy}>
          <Download className="h-5 w-5" aria-hidden="true" />
          {busy ? t("Working…") : t("Make a new backup")}
        </Button>

        <Button
          variant="secondary"
          size="lg"
          onClick={() => restoreInput.current?.click()}
          disabled={busy}
        >
          <Upload className="h-5 w-5" aria-hidden="true" />
          {t("Restore from a backup file")}
        </Button>
        <input
          ref={restoreInput}
          type="file"
          accept="application/json,.json"
          onChange={restore}
          className="hidden"
        />
      </div>

      {message && (
        <p role="status" className="mt-4 text-[17px] text-[var(--success)]">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-4 text-[17px] text-[var(--danger)]">
          {t(error)}
        </p>
      )}

      <h2 className="mt-10 text-[22px] font-bold text-[var(--text)]">{t("Backup history")}</h2>
      <p className="mt-2 text-[17px] leading-relaxed text-[var(--text-muted)]">
        {t("Every backup you have made from this device. Removing one here only clears it from this list — we never touch the file itself, so delete it from your own drive if you no longer want it.")}
      </p>

      {history.length === 0 ? (
        <p className="mt-6 text-[17px] text-[var(--text-faint)]">
          {t("You have not made a backup yet.")}
        </p>
      ) : (
        <ul className="mt-5 space-y-2">
          {history.map((entry) => (
            <li
              key={entry.id}
              className="flex items-center gap-3 rounded-[14px] border border-[var(--border)] bg-white p-4"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[17px] font-semibold text-[var(--text)]">
                  {entry.fileName}
                </p>
                <p className="text-[16px] text-[var(--text-muted)]">
                  {localDateTime(t.lang, new Date(entry.createdAt))} · {entry.noteCount === 1 ? t("1 note") : t("{count} notes", { count: entry.noteCount })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => forgetBackup(entry.id)}
                aria-label={t("Remove {file} from this list", { file: entry.fileName })}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-sunken)] hover:text-[var(--danger)]"
              >
                <Trash2 className="h-5 w-5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
