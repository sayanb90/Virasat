"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ErrorText, Field, INPUT, messageOf } from "@/components/auth/Fields";
import { Button } from "@/components/ui/Button";
import { deleteAccount, leaveDeletedAccount } from "@/lib/auth/client";
import { clearKitPending } from "@/lib/auth/kitReminder";
import { useT } from "@/lib/i18n/app/useT";

/**
 * Settings → Delete my account. What is lost comes first, and above all that
 * the family will get nothing. A backup file is no way back: it is locked
 * with this account's key, so the notes must be copied out by hand.
 */
export function DeleteAccount() {
  const t = useT();
  const [sure, setSure] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  if (done) {
    return (
      <div role="status">
        <p className="mb-2 text-[18px] font-semibold text-[var(--text)]">{t("Your account is deleted.")}</p>
        <p className="mb-5 text-[17px] leading-relaxed text-[var(--text-muted)]">
          {t("We have sent you an email to say so. You can now remove legaCrypt from your phone.")}
        </p>
        <Button size="lg" onClick={leaveDeletedAccount}>
          {t("Finish")}
        </Button>
      </div>
    );
  }

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await deleteAccount(password);
          clearKitPending();
          setDone(true);
        } catch (err) {
          setError(messageOf(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <ul className="mb-4 list-disc space-y-2 pl-5 text-[17px] leading-relaxed text-[var(--text)]">
        <li>{t("Your notes and everything attached to them are deleted. Nobody can bring them back.")}</li>
        <li>{t("Your family will not receive your notes. The emails you sent your Witnesses and Beneficiaries stop working.")}</li>
        <li>{t("If you have a plan, it is stopped. What is left of the time you paid for is lost.")}</li>
      </ul>
      <p className="mb-4 text-[17px] leading-relaxed text-[var(--text-muted)]">
        {t("Copy down anything you want to keep first. A backup file cannot be opened once the account is gone.")}{" "}
        <Link href="/notes" className="font-semibold text-[var(--action)] underline">
          {t("See my notes")}
        </Link>
      </p>
      {sure ? (
        <div className="space-y-4">
          <Field id="delete-password" label={t("Your password, to show that it is you")}>
            <input
              id="delete-password"
              type="password"
              autoComplete="current-password"
              className={INPUT}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <ErrorText>{t(error)}</ErrorText>
          <Button type="submit" size="lg" variant="danger" disabled={busy || !password}>
            {busy ? t("Deleting…") : t("Delete my account for good")}
          </Button>
          <Button
            size="lg"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setSure(false);
              setPassword("");
              setError("");
            }}
          >
            {t("Keep my account")}
          </Button>
        </div>
      ) : (
        <Button variant="danger" onClick={() => setSure(true)}>
          {t("I want to delete my account")}
        </Button>
      )}
    </form>
  );
}
