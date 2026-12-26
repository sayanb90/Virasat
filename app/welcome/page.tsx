"use client";

import { publicWebUrl } from "@/lib/config";
import { useT } from "@/lib/i18n/app/useT";
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { GraduationCap } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { BottomBar } from "@/components/ui/BottomBar";
import { useLocale } from "@/lib/locale/LocaleProvider";
import { rememberLanguage } from "@/lib/i18n/appLanguage";
import { languageOptions } from "@/lib/i18n/languages";
import { chooseCountryOnThisPhone } from "@/lib/locale/appCountry";
import { COUNTRY_OPTIONS } from "@/lib/taxonomy";

const STEPS = [
  {
    title: "Tell us where you live",
    body: "This decides which categories and examples legaCrypt shows you. You can change it later.",
  },
  {
    title: "Sign in, then unlock with your face",
    body: "Sign in with your email, or with Apple, Google or Facebook. After that, legaCrypt opens with Face ID or a PIN, so nobody else can read your notes.",
  },
  {
    title: "Your notes are encrypted",
    body: "Everything you write is scrambled on your own device, using the same kind of encryption banks rely on.",
  },
  {
    title: "Keep your own backup",
    body: "You can save a copy of your notes to your own Google Drive or iCloud. The copy stays encrypted, and your notes are never stored in a form we can read.",
  },
];

const languages = languageOptions();

export default function WelcomePage() {
  const t = useT();
  const router = useRouter();
  const { country } = useLocale();
  const [accepted, setAccepted] = useState(false);

  return (
    <div className="flex flex-1 flex-col pb-4">
      <div className="flex-1">
        {/* First, for someone who cannot read the rest. Shown once a second
            language has been signed off (lib/i18n/languages.ts). */}
        {languages.length > 1 && (
          <div className="pt-4">
            <Select
              id="welcome-language"
              label={t("Language")}
              value={t.lang}
              onChange={rememberLanguage}
              options={languages.map((l) => ({ value: l.code, name: l.name }))}
            />
          </div>
        )}
        <div className="mb-7 flex justify-center pt-6">
          <GraduationCap
            className="h-16 w-16 text-[var(--ink-700)]"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </div>

        <h1 className="text-center text-[30px] font-bold leading-tight tracking-[-0.02em] text-[var(--text)]">
          {t("Let's get started")}
        </h1>
        <p className="mb-9 mt-2 text-center text-[20px] leading-snug text-[var(--text-muted)]">
          {t("with these simple steps")}
        </p>

        <ol className="space-y-8">
          {STEPS.map((step, index) => (
            <li key={step.title} className="flex gap-4">
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--action)] text-[17px] font-bold text-white"
                aria-hidden="true"
              >
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-[19px] font-bold leading-snug text-[var(--text)]">
                  {t(step.title)}
                </h2>
                <p className="mt-1.5 text-[17px] leading-relaxed text-[var(--text-muted)]">
                  {t(step.body)}
                </p>

                {index === 0 && (
                  <div className="mt-4 space-y-4">
                    <Select
                      id="welcome-country"
                      label={t("Country of residence")}
                      value={country}
                      onChange={chooseCountryOnThisPhone}
                      options={COUNTRY_OPTIONS.map((o) => ({ value: o.code, name: t(o.name) }))}
                    />

                    <label className="flex cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        checked={accepted}
                        onChange={(e) => setAccepted(e.target.checked)}
                        className="mt-1 h-6 w-6 shrink-0 accent-[var(--action)]"
                      />
                      <span className="text-[17px] leading-relaxed text-[var(--text)]">
                        {t("I accept legaCrypt's terms and conditions")}
                      </span>
                    </label>
                    <p className="flex flex-wrap gap-x-6 text-[17px]">
                      <a href={publicWebUrl("/terms/")} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[48px] items-center font-semibold text-[var(--action)] underline">
                        {t("Read the terms")}
                      </a>
                      <a href={publicWebUrl("/privacy/")} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[48px] items-center font-semibold text-[var(--action)] underline">
                        {t("Read the privacy policy")}
                      </a>
                    </p>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      </div>

      <BottomBar>
        <Button
          size="lg"
          disabled={!accepted}
          onClick={() => router.push("/welcome/sign-in")}
        >
          {t("Continue")}
        </Button>
      </BottomBar>
    </div>
  );
}

function Select<T extends string>({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: T;
  onChange: (next: T) => void;
  options: Array<{ value: T; name: string }>;
}) {
  return (
    <div className="rounded-[14px] border border-[var(--border-strong)] bg-white px-4 py-3 focus-within:border-[var(--action)]">
      <label htmlFor={id} className="block text-[15px] font-semibold text-[var(--action)]">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="min-h-[40px] w-full bg-transparent pr-6 pt-1 text-[19px] text-[var(--text)] outline-none"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.name}
          </option>
        ))}
      </select>
    </div>
  );
}
