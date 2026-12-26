"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MailWarning } from "lucide-react";
import { useSafety } from "@/components/Safety";
import { useAuth } from "@/lib/auth/client";
import { useT } from "@/lib/i18n/app/useT";

const LIST = { witness: "/witnesses", beneficiary: "/beneficiaries" } as const;

/**
 * Our emails to someone do not arrive: the Owner, or a person they named.
 * On every signed-in screen, because legaCrypt can only work if people can
 * be reached, and the Owner cannot be told of it by email.
 */
export function EmailTrouble() {
  const t = useT();
  const pathname = usePathname();
  const { user } = useAuth();
  const { status } = useSafety();
  const trouble = status?.emailTrouble;
  // On their own list the person's card says it, with the button to correct it.
  const people = trouble?.people.filter((p) => LIST[p.role] !== pathname) ?? [];
  if (!trouble || (!trouble.owner && people.length === 0)) return null;

  return (
    <div role="alert" className="my-4 space-y-4 rounded-[18px] border-2 border-[var(--marigold)] bg-white p-5">
      {trouble.owner && (
        <div>
          <Heading>{t("Our emails are not reaching you")}</Heading>
          <p className="mt-2 text-[17px] leading-relaxed text-[var(--text)] [overflow-wrap:anywhere]">
            {t("We write to {email} when we have not heard from you, and those emails do not arrive. Please check that this mailbox still works.", {
              email: user?.email ?? "",
            })}
          </p>
          <p className="mt-2 text-[17px] leading-relaxed text-[var(--text)]">
            {t("Until it does, please open legaCrypt now and then and tell us you are well. You can also turn on alerts on your phone.")}
          </p>
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
            <TroubleLink href="/heartbeat">{t("Safety check-in")}</TroubleLink>
            <TroubleLink href="/settings">{t("Settings")}</TroubleLink>
          </div>
        </div>
      )}
      {people.map((p) => (
        <div key={p.id}>
          <Heading>{t("Our emails to {name} are not arriving", { name: p.name })}</Heading>
          <p className="mt-2 text-[17px] leading-relaxed text-[var(--text)]">
            {t("The address you gave us does not work, so we could not reach them when it matters.")}
          </p>
          <div className="mt-3">
            <TroubleLink href={LIST[p.role]}>{t("Correct the address")}</TroubleLink>
          </div>
        </div>
      ))}
    </div>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="flex items-start gap-2 text-[20px] font-bold leading-snug text-[var(--text)]">
      <MailWarning className="mt-0.5 h-6 w-6 shrink-0 text-[var(--marigold)]" aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </h2>
  );
}

function TroubleLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex min-h-11 items-center text-[17px] font-semibold text-[var(--action)] hover:underline">
      {children}
    </Link>
  );
}
