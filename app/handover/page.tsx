"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2, HeartHandshake } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DigitsField, ErrorText, Heading, messageOf } from "@/components/auth/Fields";
import { apiUrl } from "@/lib/config";
import { isPiece, pieceHash, type HolderRole } from "@/lib/handover/code";
import { longDate } from "@/lib/i18n/format";
import { serverError } from "@/lib/i18n/serverErrors";
import { useLinkLanguage } from "@/lib/i18n/useLinkLanguage";
import { readHandoverHash } from "@/lib/routes";

/**
 * The page a Witness or Beneficiary opens from the Owner's email
 * (the Authentication design page (Notion) §7).
 *
 * Their piece of the handover code is after the `#`, so the browser never
 * sends it anywhere by itself and a mail provider's link scanner never sees
 * it. "Check it works" sends only a hash of it. Confirming sends the piece
 * itself, with the 6-digit code we email them, because the release needs it.
 */

interface View {
  ownerName: string;
  role: HolderRole;
  name: string;
  emailHint: string;
  state: "none" | "waiting" | "cooling_off" | "delayed" | "delivered";
  confirmed: boolean;
}

type Step = "loading" | "broken" | "choose" | "checked" | "explain" | "code" | "done";

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(apiUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.error ?? GENERAL);
  return data as T;
}

/** Errors made here, shown as `broken.*` and `error.*` texts; anything else is the server's sentence. */
const INCOMPLETE = "broken.incomplete";
const LATER = "broken.later";
const GENERAL = "error.general";

/** Reads the link from the address bar and asks who it belongs to. */
async function loadHolder(hash: string): Promise<{ parsed: { linkId: string; piece: string }; holder: View }> {
  const parsed = readHandoverHash(hash);
  if (!parsed.linkId || !isPiece(parsed.piece)) throw new Error(INCOMPLETE);
  const res = await fetch(apiUrl(`/api/handover/holder?link=${encodeURIComponent(parsed.linkId)}`));
  const data = await res.json().catch(() => ({}));
  if (!data.success) throw new Error(data.error ?? LATER);
  return { parsed, holder: data as View };
}

export default function HandoverPage() {
  const { lang, t } = useLinkLanguage();
  const say = (error: string) =>
    error === INCOMPLETE || error === LATER || error === GENERAL ? t(error) : serverError(lang, error);
  const [step, setStep] = useState<Step>("loading");
  const [link, setLink] = useState({ linkId: "", piece: "" });
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<{ state: View["state"]; deliverOn?: string } | null>(null);

  useEffect(() => {
    loadHolder(window.location.hash).then(
      ({ parsed, holder }) => {
        setLink(parsed);
        setView(holder);
        setStep("choose");
      },
      (err: unknown) => {
        setError(messageOf(err));
        setStep("broken");
      }
    );
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setWorking(true);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setWorking(false);
    }
  };

  const check = () =>
    run(async () => {
      if (!view) return;
      await post("/api/handover/check", { link: link.linkId, hash: await pieceHash(view.role, link.piece) });
      setStep("checked");
    });

  const sendCode = () =>
    run(async () => {
      const data = await post<{ sentTo: string }>("/api/handover/code", { link: link.linkId });
      setSentTo(data.sentTo);
      setStep("code");
    });

  const confirm = () =>
    run(async () => {
      const data = await post<{ state: View["state"]; deliverOn?: string }>("/api/handover/confirm", {
        link: link.linkId,
        code,
        piece: link.piece,
      });
      setResult(data);
      setStep("done");
    });

  if (step === "loading") return null;

  if (step === "broken" || !view) {
    return (
      <div className="pb-10">
        <Heading
          title={t("broken.title")}
          body={say(error || INCOMPLETE)}
        />
      </div>
    );
  }

  const first = view.name.split(/\s+/)[0] || view.name;
  const owner = view.ownerName;
  const { role } = view;

  if (view.state === "delivered") {
    return (
      <div className="pb-10">
        <Heading
          title={t("sent.title", { owner })}
          body={t("sent.body", { owner })}
        />
      </div>
    );
  }

  if (view.state === "delayed") {
    return (
      <div className="pb-10">
        <Heading title={t("late.title")} body={t("late.body", { owner })} />
      </div>
    );
  }

  if (step === "checked") {
    return (
      <div className="pb-10">
        <CheckCircle2 className="mx-auto mt-10 h-14 w-14 text-[var(--success)]" strokeWidth={1.5} aria-hidden="true" />
        <Heading
          title={t("checked.title")}
          body={t("checked.body", { owner })}
        />
      </div>
    );
  }

  if (step === "done" && result) {
    return (
      <div className="pb-10">
        <HeartHandshake className="mx-auto mt-10 h-14 w-14 text-[var(--action)]" strokeWidth={1.5} aria-hidden="true" />
        {result.state === "cooling_off" && result.deliverOn ? (
          <Heading
            title={t("thanks.title")}
            body={t("thanks.both", { owner, date: longDate(lang, new Date(result.deliverOn)) })}
          />
        ) : (
          <Heading
            title={t("thanks.title")}
            body={t(`thanks.${role}`, { owner })}
          />
        )}
      </div>
    );
  }

  return (
    <div className="pb-10">
      <Heading
        title={t("hello", { name: first })}
        body={t(`intro.${role}`, { owner })}
      />

      {view.confirmed ? (
        <p role="status" className="mb-6 rounded-[14px] bg-[var(--action-soft)] p-4 text-[17px] leading-relaxed text-[var(--text)]">
          {t(view.state === "cooling_off" ? "already.both" : `already.${role}`)}
        </p>
      ) : step === "explain" ? (
        <div className="space-y-4">
          <p className="text-[17px] leading-relaxed text-[var(--text)]">
            {t("explain.code")}
          </p>
          <p className="text-[17px] leading-relaxed text-[var(--text-muted)]">
            {t(`explain.${role}`, { owner })}
          </p>
          <ErrorText>{error && say(error)}</ErrorText>
          <Button size="lg" onClick={sendCode} disabled={working} className="w-full">
            {working ? t("code.sending") : t("code.send", { email: view.emailHint })}
          </Button>
          <Button variant="quiet" onClick={() => setStep("choose")} disabled={working} className="w-full">
            {t("button.back")}
          </Button>
        </div>
      ) : step === "code" ? (
        <div className="space-y-4">
          <DigitsField
            id="holder-code"
            label={t("code.label")}
            value={code}
            onChange={setCode}
            hint={t("code.hint", { email: sentTo })}
            autoFocus
          />
          <ErrorText>{error && say(error)}</ErrorText>
          <Button size="lg" onClick={confirm} disabled={working || code.length !== 6} className="w-full">
            {working ? t("code.confirming") : t("code.confirm", { owner })}
          </Button>
          <Button variant="quiet" onClick={sendCode} disabled={working} className="w-full">
            {t("code.again")}
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <Button variant="secondary" size="lg" onClick={check} disabled={working} className="w-full">
            {working ? t("check.working") : t("check.button")}
          </Button>
          <p className="text-[15px] leading-relaxed text-[var(--text-muted)]">
            {t("check.note")}
          </p>
          <ErrorText>{error && say(error)}</ErrorText>
          <div className="border-t border-[var(--border)] pt-6">
            <Button variant="danger" size="lg" onClick={() => setStep("explain")} disabled={working} className="w-full">
              {t("passed.button", { owner })}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
