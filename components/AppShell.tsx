"use client";

import React, { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AppHeader } from "@/components/ui/AppHeader";
import { DrawerNav } from "@/components/ui/DrawerNav";
import { LocaleProvider } from "@/lib/locale/LocaleProvider";
import { VaultSessionProvider } from "@/lib/vault/VaultSession";
import { UnlockScreen } from "@/components/UnlockScreen";
import { CopyTrouble } from "@/components/CopyTrouble";
import { ReleaseWarning, SafetyProvider } from "@/components/Safety";
import { PlanBanner } from "@/components/billing/PlanBanner";
import { EmailTrouble } from "@/components/EmailTrouble";
import { RecoveryBanner } from "@/components/RecoveryBanner";
import { boot, sendPushToken, useAuth, watchBackground } from "@/lib/auth/client";
import { useAppLanguage } from "@/lib/i18n/appLanguage";
import { phoneAlerts } from "@/lib/push/alerts";

/** Routes that render without the app chrome, or outside the sign-in gate. */
// Pages for people without the app (Witnesses, Beneficiaries) carry no menu.
// Nor does the plans page, which is on our website.
const BARE_PREFIXES = ["/welcome", "/handover", "/plans"];
// An invited Witness is not a legaCrypt user, so the welcome flow must
// not stand between them and the invitation they were sent.
const PUBLIC_PREFIXES = ["/welcome", "/handover", "/claim", "/plans"];

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <LocaleProvider>
      <VaultSessionProvider>
        <SafetyProvider>
          <Shell>{children}</Shell>
        </SafetyProvider>
      </VaultSessionProvider>
    </LocaleProvider>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const { status, user } = useAuth();

  const isPublic = PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));
  const isBare = BARE_PREFIXES.some((p) => pathname.startsWith(p));

  // Reads the device once, and locks after five minutes in the background.
  useEffect(() => {
    void boot();
    return watchBackground();
  }, []);

  // What screen readers and the browser are told. Pages opened from an
  // emailed link set their own (lib/i18n/useLinkLanguage.ts), as does /plans.
  const lang = useAppLanguage(user);
  const setsItsOwn = pathname.startsWith("/handover") || pathname.startsWith("/welcome/recover/cancel") || pathname.startsWith("/plans");
  useEffect(() => {
    if (!setsItsOwn) document.documentElement.lang = lang;
  }, [lang, setsItsOwn]);

  // After each unlock, in the app: the OS may have renewed the push token.
  // This never asks for permission; Settings does, once.
  useEffect(() => {
    if (status !== "unlocked" || process.env.NEXT_PUBLIC_NATIVE !== "1") return;
    void phoneAlerts(sendPushToken)
      .then((a) => a?.refresh())
      .catch(() => {});
  }, [status]);

  // Nobody signed in on this phone: the welcome flow. Navigation belongs in
  // an effect rather than during render, and the guard keeps it to one push.
  useEffect(() => {
    if (status === "signed-out" && !isPublic) router.replace("/welcome");
  }, [status, isPublic, router]);

  if (!isPublic && (status === "starting" || status === "signed-out")) return null;

  if (isBare) {
    return (
      <div className="flex min-h-dvh flex-col bg-white">
        <main className="mx-auto flex w-full max-w-[640px] flex-1 flex-col px-4">{children}</main>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-white">
      <AppHeader onOpenMenu={() => setMenuOpen(true)} showStatus={status === "unlocked"} />
      <DrawerNav open={menuOpen} onClose={() => setMenuOpen(false)} />
      <main className="mx-auto flex w-full max-w-[640px] flex-1 flex-col px-4">
        {/* Every Owner screen, not just the note screens, needs tier two:
            settings and the safety timer are as sensitive as the notes. */}
        {status === "unlocked" && !isPublic && <ReleaseWarning />}
        {status === "unlocked" && !isPublic && <CopyTrouble />}
        {status === "unlocked" && !isPublic && <RecoveryBanner />}
        {status === "unlocked" && !isPublic && <PlanBanner />}
        {status === "unlocked" && !isPublic && <EmailTrouble />}
        {status === "unlocked" || isPublic ? children : <UnlockScreen />}
      </main>
    </div>
  );
}
