"use client";

import { useSafety } from "@/components/Safety";
import { useT } from "@/lib/i18n/app/useT";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Check, ChevronRight, Minus, Plus } from "lucide-react";
import { Eyebrow, PageTitle } from "@/components/ui/Page";
import { Button } from "@/components/ui/Button";
import { useLocale } from "@/lib/locale/LocaleProvider";
import { useVaultSession } from "@/lib/vault/VaultSession";
import { COUNTRY_OPTIONS, LOCALE_PACKS, type CountryCode } from "@/lib/taxonomy";
import type { AccountSettings } from "@/lib/state/mockDatabase";
import { apiFetch, makeNewRecoveryKit, prepareToSetUpAgain, setCountry, setLanguage, signOut, useAuth } from "@/lib/auth/client";
import { refreshFamilyCopiesInBackground } from "@/lib/handover/familyCopy";
import type { LanguageCode } from "@/lib/i18n/languages";
import { clearKitPending } from "@/lib/auth/kitReminder";
import { RecoveryKit } from "@/components/auth/RecoveryKit";
import { SetUpPhone } from "@/components/auth/SetUpPhone";
import { ChangePassword } from "@/components/auth/ChangePassword";
import { DeleteAccount } from "@/components/settings/DeleteAccount";
import { YourPhones } from "@/components/settings/YourPhones";
import { PhoneAlertsSetting } from "@/components/settings/PhoneAlertsSetting";
import { PlanStatus } from "@/components/billing/PlanStatus";
import { loadPlan, plansAddress, stopMyPlan } from "@/lib/billing/client";
import type { Subscription } from "@/lib/billing/purchase";
import { useBiometrics } from "@/lib/device/useBiometrics";
import { ErrorText, messageOf } from "@/components/auth/Fields";

interface CycleOption {
  days: number;
  label: string;
}

interface VacationPreset {
  days: number;
  label: string;
}

export default function SettingsPage() {
  const t = useT();
  const { country, taxonomy } = useLocale();
  const { vaultKey, vaultKeyHex, lock } = useVaultSession();
  const { refresh } = useSafety();

  const [open, setOpen] = useState<string | null>(null);
  const [settings, setSettings] = useState<AccountSettings | null>(null);
  const [cycleOptions, setCycleOptions] = useState<CycleOption[]>([]);
  const [vacationPresets, setVacationPresets] = useState<VacationPreset[]>([]);
  const [onVacation, setOnVacation] = useState(false);
  const [languages, setLanguages] = useState<Array<{ code: LanguageCode; name: string }>>([]);
  const [settingsError, setSettingsError] = useState("");
  const [languageError, setLanguageError] = useState("");
  const [saving, setSaving] = useState(false);
  const [revealKey, setRevealKey] = useState(false);
  const { user, device } = useAuth();
  const [newKit, setNewKit] = useState<string | null>(null);
  const [kitError, setKitError] = useState("");
  const biometrics = useBiometrics();
  const [settingUpAgain, setSettingUpAgain] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  const makeKit = async () => {
    setKitError("");
    try {
      setNewKit((await makeNewRecoveryKit()).recoveryCode);
    } catch (err) {
      setKitError(messageOf(err));
    }
  };

  const [plan, setPlan] = useState<Subscription | null>(null);
  useEffect(() => {
    // Nothing is shown if it cannot be read; the banner is what must not be missed.
    void loadPlan().then(setPlan, () => {});
  }, []);
  const stopPlan = async () => setPlan(await stopMyPlan());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch("/api/settings");
        const data = await res.json();
        if (cancelled) return;
        if (!data.success) throw new Error(data.error);
        setSettings(data.settings);
        setLanguages(data.languages ?? []);
        setCycleOptions(data.cycleOptions);
        setVacationPresets(data.vacationPresets ?? []);
        setOnVacation(data.onVacation);
      } catch (err) {
        console.error("Could not load settings:", err);
        if (!cancelled) setSettingsError("We could not load your settings. Please check your connection and try again.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const patch = async (body: Record<string, unknown>) => {
    setSaving(true);
    setSettingsError("");
    try {
      const res = await apiFetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setSettings(data.settings);
      setOnVacation(data.onVacation);
      void refresh();
    } catch (err) {
      console.error("Could not save settings:", err);
      setSettingsError("We could not save that. Please check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  const chooseLanguage = async (language: LanguageCode) => {
    if (language === t.lang) return;
    setSaving(true);
    setLanguageError("");
    try {
      await setLanguage(language);
      // The PDFs already made for the family carry the old language.
      if (vaultKey && user) refreshFamilyCopiesInBackground(vaultKey, { name: user.name, language }, { force: true });
    } catch (err) {
      setLanguageError(messageOf(err));
    } finally {
      setSaving(false);
    }
  };

  const chooseCountry = async (next: CountryCode) => {
    if (next === country) return;
    setSaving(true);
    setSettingsError("");
    try {
      await setCountry(next);
      // The section names are in the family's PDFs too.
      if (vaultKey && user) refreshFamilyCopiesInBackground(vaultKey, user, { force: true });
    } catch (err) {
      console.error("Could not save the country:", err);
      setSettingsError("We could not save that. Please check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  /** The country's own language, when we have it and it is not in use. */
  const suggested = languages.find((l) => l.code === LOCALE_PACKS[country].language && l.code !== "en" && l.code !== t.lang);

  const toggle = (id: string) => setOpen((prev) => (prev === id ? null : id));
  const subcategoryCount = taxonomy.reduce((n, g) => n + g.subcategories.length, 0);

  return (
    <div className="pb-12">
      <Eyebrow>{t("Settings")}</Eyebrow>
      <PageTitle>{t("Settings")}</PageTitle>

      <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
        <Accordion
          id="country"
          label={t("Country")}
          open={open === "country"}
          onToggle={toggle}
          summary={t(COUNTRY_OPTIONS.find((c) => c.code === country)?.name ?? "")}
        >
          <p className="mb-4 text-[17px] leading-relaxed text-[var(--text-muted)]">
            {t("Your country decides which categories and examples legaCrypt shows you. Your notes are not moved or changed when you switch.")}
          </p>
          <div className="space-y-2">
            {COUNTRY_OPTIONS.map((option) => (
              <Choice
                key={option.code}
                label={t(option.name)}
                selected={option.code === country}
                disabled={saving}
                onSelect={() => chooseCountry(option.code)}
              />
            ))}
          </div>
          <ErrorText>{t(settingsError)}</ErrorText>
          {suggested && (
            <div className="mt-4 rounded-[14px] bg-[var(--action-soft)] p-4">
              <p className="mb-3 text-[17px] leading-relaxed text-[var(--text)]">
                {t("Would you like legaCrypt in {language} too?", { language: suggested.name })}
              </p>
              <Button disabled={saving} onClick={() => chooseLanguage(suggested.code)}>
                {suggested.name}
              </Button>
            </div>
          )}
          <p className="mt-4 text-[15px] text-[var(--text-faint)]">
            {t("Showing {categories} categories and {sections} sections.", { categories: taxonomy.length, sections: subcategoryCount })}
          </p>
        </Accordion>

        {/* Only once a second language has been signed off (lib/i18n/languages.ts). */}
        {languages.length > 1 && (
          <Accordion
            id="language"
            label={t("Language")}
            open={open === "language"}
            onToggle={toggle}
            summary={languages.find((l) => l.code === t.lang)?.name}
          >
            <p className="mb-4 text-[17px] leading-relaxed text-[var(--text-muted)]">
              {t("legaCrypt uses this language for you and for everyone you have named: every email, the handover pages and the PDF of your notes. Your notes stay as you wrote them.")}
            </p>
            <div className="space-y-2">
              {languages.map((l) => (
                <Choice key={l.code} label={l.name} selected={l.code === t.lang} disabled={saving} onSelect={() => chooseLanguage(l.code)} />
              ))}
            </div>
            <ErrorText>{t(languageError)}</ErrorText>
          </Accordion>
        )}

        <Accordion
          id="checkin"
          label={t("Check-in interval")}
          open={open === "checkin"}
          onToggle={toggle}
          summary={t(cycleOptions.find((o) => o.days === settings?.checkInCycleDays)?.label ?? "")}
        >
          <p className="mb-4 text-[17px] leading-relaxed text-[var(--text-muted)]">
            {t("How long legaCrypt stays completely silent before it begins gently checking that you are alright. Nothing is ever passed on until the whole period has run out and you have not answered.")}
          </p>
          <div className="space-y-2">
            {cycleOptions.map((option) => (
              <Choice
                key={option.days}
                label={t(option.label)}
                selected={settings?.checkInCycleDays === option.days}
                disabled={saving}
                onSelect={() => patch({ checkInCycleDays: option.days })}
              />
            ))}
          </div>
          <ErrorText>{t(settingsError)}</ErrorText>
          <SettingsLink href="/heartbeat" label={t("See where you are in the cycle")} />
        </Accordion>

        <Accordion
          id="vacation"
          label={t("Vacation mode")}
          open={open === "vacation"}
          onToggle={toggle}
          summary={onVacation ? t("On") : t("Off")}
        >
          <p className="mb-4 text-[17px] leading-relaxed text-[var(--text-muted)]">
            {t("Going somewhere without a phone signal? Vacation mode pauses the safety timer so you will not be chased while you are away.")}
          </p>

          {onVacation && settings?.vacationUntil ? (
            <>
              <p className="mb-4 rounded-[12px] bg-[var(--success-soft)] px-4 py-3 text-[17px] leading-relaxed text-[var(--text)]">
                {t.rich("Paused until <b>{date}</b>. We will not contact you before then, and the time you are away is added back when you return.", { date: t.date(settings.vacationUntil) })}
              </p>
              <Button
                size="lg"
                disabled={saving}
                onClick={() => patch({ vacationDays: null })}
              >
                {t("I'm back — resume now")}
              </Button>
            </>
          ) : (
            <>
              <p className="mb-3 text-[15px] font-semibold text-[var(--action)]">
                {t("How long will you be away?")}
              </p>
              <div className="grid grid-cols-2 gap-3">
                {vacationPresets.map((preset) => (
                  <Button
                    key={preset.days}
                    variant="secondary"
                    disabled={saving}
                    onClick={() => patch({ vacationDays: preset.days })}
                  >
                    {t(preset.label)}
                  </Button>
                ))}
              </div>
              <p className="mt-4 text-[16px] leading-relaxed text-[var(--text-faint)]">
                {t("Six months is the longest pause at one time. You can pause again as soon as you are back, as often as you need.")}
              </p>
            </>
          )}
          <ErrorText>{t(settingsError)}</ErrorText>
        </Accordion>

        {/* Only once billing is on: while legaCrypt is free there is no plan to show. */}
        {plan && (
          <Accordion id="plan" label={t("Your plan")} open={open === "plan"} onToggle={toggle}>
            <PlanStatus subscription={plan} t={t} onStop={stopPlan} />
            <p className="mt-4 text-[17px] leading-relaxed text-[var(--text-muted)]">
              {t("Plans are chosen and paid for on our website: {address}", { address: plansAddress() })}
            </p>
          </Accordion>
        )}

        <Accordion id="data" label={t("My data")} open={open === "data"} onToggle={toggle}>
          <p className="text-[17px] leading-relaxed text-[var(--text-muted)]">
            {t("Everything you write is scrambled on your device before it is saved. legaCrypt stores only the scrambled version and never holds your password, so nobody here can read your notes.")}
          </p>
          <SettingsLink href="/audit" label={t("View your security log")} />
          <SettingsLink href="/backup" label={t("Make a backup")} />
        </Accordion>

        <Accordion
          id="key"
          label={t("Your encryption key")}
          open={open === "key"}
          onToggle={toggle}
        >
          <p className="mb-4 text-[17px] leading-relaxed text-[var(--text-muted)]">
            {t("This key locks every note. It was made on your phone when you joined and is never sent to us. Your password, Face ID, PIN and Recovery Kit each open a locked copy of it.")}
          </p>

          {revealKey ? (
            <p className="break-all rounded-[12px] bg-[var(--surface-sunken)] p-4 font-mono text-[14px] text-[var(--text)]">
              {vaultKeyHex || t("Unlock your notes to see this.")}
            </p>
          ) : (
            <Button variant="secondary" onClick={() => setRevealKey(true)}>
              {t("Show my key")}
            </Button>
          )}

          <div className="mt-5">
            <Button variant="danger" onClick={lock}>
              {t("Lock legaCrypt now")}
            </Button>
          </div>
        </Accordion>

        <Accordion
          id="signin"
          label={t("Signing in")}
          open={open === "signin"}
          onToggle={toggle}
          summary={user?.email}
        >
          <p className="mb-4 text-[17px] leading-relaxed text-[var(--text-muted)]">
            {t.rich("Signed in as <b>{email}</b>.", { email: user?.email ?? "" })}{" "}
            {device?.biometric
              ? t("This phone opens with {method} or your PIN.", { method: t(biometrics.label) })
              : t("This phone opens with your PIN.")}
          </p>

          {/* After a new face or fingerprint switched it off, or if it was
              never turned on. Setting the phone up again also sets the PIN. */}
          {device && !device.biometric && biometrics.available ? (
            settingUpAgain ? (
              <div className="mb-6 rounded-[16px] border border-[var(--border-strong)] p-4">
                <SetUpPhone onDone={() => setSettingUpAgain(false)} />
              </div>
            ) : (
              <div className="mb-6">
                <Button
                  variant="secondary"
                  onClick={() => {
                    prepareToSetUpAgain();
                    setSettingUpAgain(true);
                  }}
                >
                  {t("Turn on {method}", { method: t(biometrics.label) })}
                </Button>
              </div>
            )
          ) : null}

          <PhoneAlertsSetting />

          <h3 className="mb-1 mt-2 text-[16px] font-semibold text-[var(--text)]">{t("Your phones")}</h3>
          <div className="mb-6">
            <YourPhones />
          </div>

          {newKit ? (
            <RecoveryKit
              code={newKit}
              email={user?.email ?? ""}
              onDone={() => {
                setNewKit(null);
                clearKitPending();
              }}
            />
          ) : (
            <>
              <p className="mb-3 text-[16px] leading-relaxed text-[var(--text-muted)]">
                {t("Lost your Recovery Kit, or think someone else has seen it? Make a new one. The old one stops working straight away.")}
              </p>
              <Button variant="secondary" onClick={makeKit}>
                {t("Make a new Recovery Kit")}
              </Button>
              <ErrorText>{t(kitError)}</ErrorText>
            </>
          )}

          <div className="mt-6">
            {changingPassword ? (
              <div className="rounded-[16px] border border-[var(--border-strong)] p-4">
                <ChangePassword />
              </div>
            ) : (
              <Button variant="secondary" onClick={() => setChangingPassword(true)}>
                {t("Change my password")}
              </Button>
            )}
          </div>

          <div className="mt-5">
            <Button variant="danger" onClick={() => void signOut()}>
              {t("Sign out of this phone")}
            </Button>
          </div>
        </Accordion>

        <Accordion id="delete" label={t("Delete my account")} open={open === "delete"} onToggle={toggle}>
          <DeleteAccount />
        </Accordion>

        <Accordion id="version" label={t("App version")} open={open === "version"} onToggle={toggle}>
          <p className="text-[17px] text-[var(--text-muted)]">legaCrypt 0.3.0</p>
        </Accordion>
      </div>

      <h2 className="mb-1 mt-9 text-[15px] font-semibold text-[var(--text-faint)]">{t("Your account")}</h2>
      <ul className="divide-y divide-[var(--border)]">
        <li><SettingsRow href="/beneficiaries" label={t("Beneficiary")} /></li>
        <li><SettingsRow href="/witnesses" label={t("Witnesses")} /></li>
        <li><SettingsRow href="/audit" label={t("Security log")} /></li>
        <li><SettingsRow href="/help" label={t("Get support")} /></li>
      </ul>
    </div>
  );
}

function Choice({
  label,
  selected,
  onSelect,
  disabled,
}: {
  label: string;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      aria-pressed={selected}
      className={`flex min-h-[56px] w-full items-center justify-between rounded-[14px] border px-4 text-left text-[18px] transition-colors disabled:opacity-50 ${
        selected
          ? "border-[var(--action)] bg-[var(--action-soft)] font-semibold text-[var(--action)]"
          : "border-[var(--border-strong)] bg-white text-[var(--text)] hover:bg-[var(--surface-sunken)]"
      }`}
    >
      <span>{label}</span>
      {selected && <Check className="h-6 w-6 shrink-0" aria-hidden="true" />}
    </button>
  );
}

function Accordion({
  id,
  label,
  summary,
  open,
  onToggle,
  children,
}: {
  id: string;
  label: string;
  summary?: string;
  open: boolean;
  onToggle: (id: string) => void;
  children: React.ReactNode;
}) {
  const panelId = `settings-${id}`;
  return (
    <div>
      <h2>
        <button
          type="button"
          onClick={() => onToggle(id)}
          aria-expanded={open}
          aria-controls={panelId}
          className="flex min-h-[64px] w-full items-center gap-3 text-left"
        >
          <span className="flex-1 text-[19px] text-[var(--text)]">{label}</span>
          {summary && !open && (
            <span className="text-[17px] text-[var(--text-faint)]">{summary}</span>
          )}
          <span className="shrink-0 text-[var(--text-faint)]" aria-hidden="true">
            {open ? <Minus className="h-6 w-6" /> : <Plus className="h-6 w-6" />}
          </span>
        </button>
      </h2>
      {open && <div id={panelId} className="pb-6">{children}</div>}
    </div>
  );
}

function SettingsLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="mt-4 inline-flex min-h-[48px] items-center gap-1.5 text-[18px] font-semibold text-[var(--action)] hover:underline"
    >
      {label}
      <ChevronRight className="h-5 w-5" aria-hidden="true" />
    </Link>
  );
}

function SettingsRow({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="flex min-h-[64px] items-center justify-between gap-3 text-[19px] font-bold text-[var(--ink-800)] transition-colors hover:text-[var(--action)]"
    >
      {label}
      <ChevronRight className="h-6 w-6 shrink-0 text-[var(--text-faint)]" aria-hidden="true" />
    </Link>
  );
}
