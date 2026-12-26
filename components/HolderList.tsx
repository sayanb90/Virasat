"use client";

/**
 * The Witnesses and Beneficiaries screens. Both work the same way: name the
 * person here, then send them their email from your own mail app. The email
 * holds their piece of the handover code (the Authentication design page (Notion) §7), which
 * is why legaCrypt never sends it.
 */

import { useT } from "@/lib/i18n/app/useT";
import React, { useCallback, useEffect, useState } from "react";
import { Check, CheckCircle2, Copy, Mail, MailWarning, Plus, RefreshCw, Trash2, TriangleAlert, UserPlus } from "lucide-react";
import { EmptyState } from "@/components/ui/Page";
import { Button } from "@/components/ui/Button";
import { useSafety } from "@/components/Safety";
import { apiFetch, useAuth } from "@/lib/auth/client";
import { publicWebUrl } from "@/lib/config";
import { languageFor } from "@/lib/i18n/languages";
import type { HolderRole } from "@/lib/handover/code";
import {
  ensureHandover,
  fetchHandoverStatus,
  keepFamilyCopies,
  type FamilyCopySummary,
  type HandoverStatus,
} from "@/lib/handover/familyCopy";
import type { CopyState } from "@/lib/handover/copyState";
import { holderEmail, mailtoUrl, type HolderEmail } from "@/lib/handover/invite";
import type { HandoverSecrets } from "@/lib/handover/setup";
import { useVaultSession } from "@/lib/vault/VaultSession";

export interface Holder {
  id: string;
  name: string;
  email: string;
  linkId: string;
  relationship?: string;
  sentAt?: string;
  checkedAt?: string;
  /** Our emails to them do not arrive. */
  emailNotArriving?: boolean;
}

const COPY = {
  witness: {
    endpoint: "/api/witnesses",
    listKey: "witnesses",
    noun: "Witness",
    plural: "Witnesses",
    emptyTitle: "You have not named a Witness yet",
    emptyBody:
      "Your notes can only reach your family once a Witness and a Beneficiary have both confirmed. Choose someone outside the family who would hear the news: a close friend, your doctor, your lawyer.",
    addLabel: "Name a Witness",
    removeWarning: "Remove {name}? Everyone will need a new email from you, because the code changes when someone is removed.",
    full: "You have named {max} Witnesses, the most you can.",
  },
  beneficiary: {
    endpoint: "/api/beneficiaries",
    listKey: "beneficiaries",
    noun: "Beneficiary",
    plural: "Beneficiaries",
    emptyTitle: "You have not chosen anyone yet",
    emptyBody: "Until you name someone, your notes have nowhere to go. You can change your mind at any time.",
    addLabel: "Choose a Beneficiary",
    removeWarning: "Remove {name}? They will no longer receive any of your notes, and everyone will need a new email from you.",
    full: "You have named {max} Beneficiaries, the most you can.",
  },
} as const;

type Pending = { person: Holder; email: HolderEmail };

export function HolderList({ role, max }: { role: HolderRole; max?: number }) {
  const t = useT();
  const copy = COPY[role];
  const { vaultKey } = useVaultSession();
  const { user } = useAuth();
  const { refresh: refreshSafety } = useSafety();
  const [people, setPeople] = useState<Holder[]>([]);
  const [status, setStatus] = useState<HandoverStatus | null>(null);
  const [secrets, setSecrets] = useState<HandoverSecrets | null>(null);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [relationship, setRelationship] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [copied, setCopied] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const reload = useCallback(() => setReloadToken((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(copy.endpoint);
        const data = await res.json();
        if (cancelled || !data.success) return;
        setPeople(data[copy.listKey] as Holder[]);
        if (!vaultKey) return;
        // Makes the code if there is none yet, or a new one after someone
        // was removed. Then the people list is read again, because a new
        // code means everyone needs a new email.
        const before = await fetchHandoverStatus();
        const opened = await ensureHandover(vaultKey, before);
        const after = opened.version === before.handover?.version ? before : await fetchHandoverStatus();
        if (cancelled) return;
        setSecrets(opened);
        setStatus(after);
        if (opened.version !== before.handover?.version) {
          const again = await (await apiFetch(copy.endpoint)).json();
          if (!cancelled && again.success) setPeople(again[copy.listKey] as Holder[]);
        }
      } catch (err) {
        console.error(`Could not load ${copy.plural}:`, err);
        if (!cancelled) setError(t("We could not load this list. Please check your connection and try again."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadToken, vaultKey, copy, t]);

  // Beneficiaries: bring their family copies up to date while the screen is
  // open, so the status below is true. `refreshedFor` says which code and
  // list the last refresh covered; anything else is still being prepared.
  const refreshKey = secrets ? `${secrets.version}:${people.length}` : "";
  const [refreshedFor, setRefreshedFor] = useState("");
  useEffect(() => {
    if (role !== "beneficiary" || !vaultKey || !refreshKey || !user) return;
    let cancelled = false;
    keepFamilyCopies(vaultKey, user)
      .then(() => fetchHandoverStatus())
      .then((next) => !cancelled && setStatus(next))
      .catch((err) => console.warn("Could not prepare the family copies:", err))
      .finally(() => !cancelled && setRefreshedFor(refreshKey));
    return () => {
      cancelled = true;
    };
  }, [role, vaultKey, refreshKey, user]);
  const preparing = role === "beneficiary" && refreshKey !== "" && refreshedFor !== refreshKey;

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    setWorking(true);
    setError("");
    try {
      const res = await apiFetch(copy.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          ...(role === "beneficiary" ? { relationship: relationship.trim() } : {}),
        }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error ?? t("We could not add that person. Please try again."));
        return;
      }
      setName("");
      setEmail("");
      setRelationship("");
      setAdding(false);
      reload();
    } catch {
      setError(t("We could not add that person. Please try again."));
    } finally {
      setWorking(false);
    }
  };

  const remove = async (person: Holder) => {
    if (!window.confirm(t(copy.removeWarning, { name: person.name }))) return;
    setError("");
    try {
      const res = await apiFetch(`${copy.endpoint}?id=${encodeURIComponent(person.id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      console.error("Could not remove a person:", err);
      setError(t("We could not remove {name}. Please check your connection and try again.", { name: person.name }));
    }
    reload();
  };

  const send = (person: Holder) => {
    if (!secrets || !user) return;
    const message = holderEmail({
      role,
      ownerName: user.name,
      person,
      piece: role === "witness" ? secrets.witnessPiece : secrets.beneficiaryPiece,
      webBase: publicWebUrl(""),
      lang: languageFor(user),
    });
    setCopied(false);
    setPending({ person, email: message });
    window.location.href = mailtoUrl(message);
  };

  const copyEmail = async () => {
    if (!pending) return;
    const text = `To: ${pending.email.to}\nSubject: ${pending.email.subject}\n\n${pending.email.body}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      window.prompt(t("Copy this email and send it from your own mail:"), text);
    }
  };

  const confirmSent = async () => {
    if (!pending) return;
    setError("");
    try {
      const res = await apiFetch(`${copy.endpoint}?id=${encodeURIComponent(pending.person.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sent: true, language: languageFor(user) }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      console.error("Could not note that an email was sent:", err);
      setError(t("We could not note that you sent the email. Please check your connection and press the button again."));
      return;
    }
    setPending(null);
    reload();
  };

  const copies = new Map((status?.familyCopies ?? []).map((c) => [c.beneficiaryId, c]));
  const states = new Map((status?.copies ?? []).map((c) => [c.beneficiaryId, c.state]));
  const unsent = people.filter((p) => !p.sentAt).length;
  const full = max !== undefined && people.length >= max;

  return (
    <div>
      {secrets && unsent > 0 && people.length > 0 && (
        <p role="status" className="mb-4 rounded-[14px] bg-[var(--marigold-soft)] p-4 text-[16px] leading-relaxed text-[var(--text)]">
          {unsent === 1
            ? t("One person is still waiting for their email from you. It holds their part of the code, so it can only come from you.")
            : t("{count} people are still waiting for their email from you. It holds their part of the code, so it can only come from you.", { count: unsent })}
        </p>
      )}

      {loading ? (
        <p className="py-10 text-center text-[17px] text-[var(--text-muted)]">{t("Loading…")}</p>
      ) : people.length === 0 && !adding ? (
        <EmptyState
          title={t(copy.emptyTitle)}
          body={t(copy.emptyBody)}
          action={
            <Button size="lg" onClick={() => setAdding(true)}>
              <UserPlus className="h-5 w-5" aria-hidden="true" />
              {t(copy.addLabel)}
            </Button>
          }
        />
      ) : (
        <ul className="space-y-3">
          {people.map((person) => (
            <li
              key={person.id}
              data-testid="holder"
              className={`rounded-[16px] border p-4 ${
                person.emailNotArriving
                  ? "border-[var(--marigold)] bg-white"
                  : person.checkedAt ? "border-[#b6ddc8] bg-[var(--success-soft)]" : "border-[var(--border)] bg-white"
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[19px] font-bold leading-snug text-[var(--text)]">{person.name}</p>
                  {person.relationship && <p className="text-[16px] text-[var(--text-muted)]">{person.relationship}</p>}
                  <p className="mt-1 flex items-start gap-1.5 text-[16px] text-[var(--text-faint)]">
                    <Mail className="mt-[5px] h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 break-all">{person.email}</span>
                  </p>
                  {!person.emailNotArriving && <HolderStatus person={person} />}
                  {role === "beneficiary" && (
                    <FamilyCopyStatus copy={copies.get(person.id)} state={states.get(person.id)} preparing={preparing} />
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => remove(person)}
                  aria-label={t("Remove {name}", { name: person.name })}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-white hover:text-[var(--danger)]"
                >
                  <Trash2 className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {person.emailNotArriving && (
                <CorrectAddress
                  person={person}
                  endpoint={copy.endpoint}
                  onCorrected={() => {
                    setPending(null);
                    reload();
                    void refreshSafety();
                  }}
                />
              )}

              {pending?.person.id === person.id ? (
                <div className="mt-3 space-y-3 rounded-[12px] border border-[var(--border-strong)] bg-white p-3">
                  <p className="text-[16px] leading-relaxed text-[var(--text)]">
                    {t("Your mail app should have opened with the email written. Did you send it?")}
                  </p>
                  <div className="flex gap-3">
                    <Button variant="quiet" onClick={() => setPending(null)} className="flex-1">
                      {t("Not yet")}
                    </Button>
                    <Button onClick={confirmSent} className="flex-1">
                      <Check className="h-5 w-5" aria-hidden="true" />
                      {t("Yes, it is sent")}
                    </Button>
                  </div>
                  <Button variant="secondary" onClick={copyEmail} className="w-full">
                    <Copy className="h-5 w-5" aria-hidden="true" />
                    {copied ? t("Copied — paste it into an email to them") : t("No mail app? Copy the email instead")}
                  </Button>
                </div>
              ) : (
                <Button
                  variant={person.sentAt ? "quiet" : "secondary"}
                  onClick={() => send(person)}
                  disabled={!secrets || !user}
                  className="mt-3 w-full"
                >
                  {person.sentAt ? <RefreshCw className="h-5 w-5" aria-hidden="true" /> : <Mail className="h-5 w-5" aria-hidden="true" />}
                  {person.sentAt ? t("Send their email again") : t("Send their email")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {adding && (
        <form onSubmit={add} className="mt-4 space-y-3 rounded-[16px] border border-[var(--border-strong)] bg-white p-4">
          <Field id={`${role}-name`} label={t("Their name")} value={name} onChange={setName} placeholder={t("For example, Meera")} required />
          {role === "beneficiary" && (
            <Field id="ben-rel" label={t("How you know them")} value={relationship} onChange={setRelationship} placeholder={t("For example, daughter")} />
          )}
          <Field id={`${role}-email`} label={t("Their email address")} value={email} onChange={setEmail} placeholder="name@example.com" type="email" required />
          <div className="flex gap-3">
            <Button variant="quiet" onClick={() => setAdding(false)} disabled={working} className="flex-1">
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={working} className="flex-1">
              {working ? t("Adding…") : t("Add")}
            </Button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="mt-3 text-[16px] text-[var(--danger)]">
          {t(error)}
        </p>
      )}

      {!adding && people.length > 0 && !full && (
        <Button variant="secondary" onClick={() => setAdding(true)} className="mt-4 w-full">
          <Plus className="h-5 w-5" aria-hidden="true" />
          {t("Add another")}
        </Button>
      )}
      {full && (
        <p className="mt-4 text-[16px] text-[var(--text-muted)]">
          {t(copy.full, { max: max ?? 0 })}
        </p>
      )}
    </div>
  );
}

/** Our emails to this person bounce. Only the Owner can find out the right address. */
function CorrectAddress({ person, endpoint, onCorrected }: { person: Holder; endpoint: string; onCorrected: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(person.email);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = await apiFetch(`${endpoint}?id=${encodeURIComponent(person.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json();
      if (data.success) onCorrected();
      else setError(data.error);
    } catch (err) {
      console.error("Could not correct an address:", err);
      setError(t("We could not save the new address. Please check your connection and try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div role="alert" className="mt-3 rounded-[12px] bg-[var(--marigold-soft)] p-3">
      <p className="flex items-start gap-2 text-[17px] font-bold leading-snug text-[var(--text)]">
        <MailWarning className="mt-0.5 h-5 w-5 shrink-0 text-[var(--marigold)]" aria-hidden="true" />
        {t("This address does not work")}
      </p>
      <p className="mt-1.5 text-[16px] leading-relaxed text-[var(--text)]">
        {t("Our emails to {name} are not arriving. Please ask them for their right address and correct it here.", { name: person.name })}
      </p>
      {open ? (
        <form onSubmit={save} className="mt-3 space-y-3">
          <Field id={`${person.id}-email`} label={t("Their email address")} value={email} onChange={setEmail} type="email" required />
          <p className="text-[16px] leading-relaxed text-[var(--text)]">
            {t("After that, please send them their email again. The link in the old one stops working.")}
          </p>
          {error && <p className="text-[16px] font-semibold text-[var(--danger)]">{t(error)}</p>}
          <div className="flex gap-3">
            <Button variant="quiet" onClick={() => setOpen(false)} disabled={saving} className="flex-1">
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={saving || !email.trim() || email.trim() === person.email} className="flex-1">
              {saving ? t("Saving…") : t("Save")}
            </Button>
          </div>
        </form>
      ) : (
        <Button variant="secondary" onClick={() => setOpen(true)} className="mt-3 w-full">
          {t("Correct the address")}
        </Button>
      )}
    </div>
  );
}

function HolderStatus({ person }: { person: Holder }) {
  const t = useT();
  if (person.checkedAt) {
    return (
      <p className="mt-1.5 inline-flex items-center gap-1.5 text-[15px] font-semibold text-[var(--success)]">
        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
        {t("They checked their link works")}
      </p>
    );
  }
  return (
    <p className={`mt-1.5 text-[15px] font-semibold ${person.sentAt ? "text-[var(--text-muted)]" : "text-[var(--marigold)]"}`}>
      {person.sentAt ? t("Email sent") : t("Email not sent yet")}
    </p>
  );
}

function FamilyCopyStatus({
  copy,
  state,
  preparing,
}: {
  copy: FamilyCopySummary | undefined;
  /** What the server says of it; nothing yet while the screen loads. */
  state: CopyState | undefined;
  preparing: boolean;
}) {
  const t = useT();
  if (copy && state === "current") {
    return (
      <p className="mt-1 inline-flex items-center gap-1.5 text-[15px] text-[var(--success)]">
        <Check className="h-4 w-4" aria-hidden="true" />
        {copy.noteIds.length === 1
          ? t("Their copy of your notes is ready (1 note)")
          : t("Their copy of your notes is ready ({count} notes)", { count: copy.noteIds.length })}
      </p>
    );
  }
  if (preparing || !state || state === "none-needed") {
    return (
      <p className="mt-1 text-[15px] text-[var(--text-muted)]">
        {preparing || !state ? t("Preparing their copy of your notes…") : t("No notes for them yet")}
      </p>
    );
  }
  return (
    <p className="mt-1 flex items-start gap-1.5 text-[15px] font-semibold text-[var(--marigold)]">
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {state === "missing"
        ? t("Their copy of your notes is not ready")
        : state === "outdated"
          ? t("Their copy needs updating")
          : t("Their copy is ready, but something is left out of it")}
    </p>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  required,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  required?: boolean;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[15px] font-semibold text-[var(--action)]">
        {label}
      </label>
      <input
        id={id}
        type={type}
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="min-h-[56px] w-full rounded-[12px] border border-[var(--border-strong)] px-4 text-[18px] outline-none focus:border-[var(--action)]"
      />
    </div>
  );
}
