"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2, HeartHandshake } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DigitsField, ErrorText, Heading, messageOf } from "@/components/auth/Fields";
import { apiUrl } from "@/lib/config";
import { isPiece, pieceHash, type HolderRole } from "@/lib/handover/code";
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
  state: "none" | "waiting" | "cooling_off" | "delivered";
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
  if (!res.ok || !data.success) throw new Error(data.error ?? "Something went wrong. Please try again.");
  return data as T;
}

const INCOMPLETE =
  "Part of the link is missing. Please open it straight from the email, by tapping it, rather than copying it.";

/** Reads the link from the address bar and asks who it belongs to. */
async function loadHolder(hash: string): Promise<{ parsed: { linkId: string; piece: string }; holder: View }> {
  const parsed = readHandoverHash(hash);
  if (!parsed.linkId || !isPiece(parsed.piece)) throw new Error(INCOMPLETE);
  const res = await fetch(apiUrl(`/api/handover/holder?link=${encodeURIComponent(parsed.linkId)}`));
  const data = await res.json().catch(() => ({}));
  if (!data.success) throw new Error(data.error ?? "This link does not open. Please try again later.");
  return { parsed, holder: data as View };
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}

export default function HandoverPage() {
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
          title="This link does not open"
          body={error || INCOMPLETE}
        />
      </div>
    );
  }

  const first = view.name.split(/\s+/)[0] || view.name;
  const other = view.role === "witness" ? "a Beneficiary" : "a Witness";

  if (view.state === "delivered") {
    return (
      <div className="pb-10">
        <Heading
          title={`${view.ownerName}'s notes have been sent`}
          body={`Everything ${view.ownerName} left has already gone to the family by email. There is nothing more to do here.`}
        />
      </div>
    );
  }

  if (step === "checked") {
    return (
      <div className="pb-10">
        <CheckCircle2 className="mx-auto mt-10 h-14 w-14 text-[var(--success)]" strokeWidth={1.5} aria-hidden="true" />
        <Heading
          title="Your link works"
          body={`Please keep ${view.ownerName}'s email. Nobody has been told anything; ${view.ownerName} only sees that you checked.`}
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
            title="Thank you. We are so sorry."
            body={`Both a Witness and a Beneficiary have now confirmed. If ${view.ownerName} does not stop it, the notes go to the family by email on ${formatDate(result.deliverOn)}. We are warning ${view.ownerName} until then, in case this is a mistake.`}
          />
        ) : (
          <Heading
            title="Thank you. We are so sorry."
            body={`We have asked ${other} to confirm too, and told ${view.ownerName}, in case this is a mistake. Nothing is sent until both have confirmed and 21 days have passed.`}
          />
        )}
      </div>
    );
  }

  return (
    <div className="pb-10">
      <Heading
        title={`Hello ${first}`}
        body={
          view.role === "witness"
            ? `${view.ownerName} named you as a Witness in legaCrypt, which keeps their important papers for the family.`
            : `${view.ownerName} uses legaCrypt to keep their important papers for you and the family.`
        }
      />

      {view.confirmed ? (
        <p role="status" className="mb-6 rounded-[14px] bg-[var(--action-soft)] p-4 text-[17px] leading-relaxed text-[var(--text)]">
          You have already confirmed. {view.state === "cooling_off"
            ? "Both sides have confirmed, and the 21-day wait has begun."
            : `We are waiting for ${other} to confirm too.`}
        </p>
      ) : step === "explain" ? (
        <div className="space-y-4">
          <p className="text-[17px] leading-relaxed text-[var(--text)]">
            We are very sorry. Before anything happens, we email you a 6-digit code to make sure this
            is you.
          </p>
          <p className="text-[17px] leading-relaxed text-[var(--text-muted)]">
            Nothing is sent on your word alone. {other[0].toUpperCase() + other.slice(1)} must confirm
            too, and then we wait 21 days, warning {view.ownerName} all along. If {view.ownerName} is
            well, they stop it with one tap.
          </p>
          <ErrorText>{error}</ErrorText>
          <Button size="lg" onClick={sendCode} disabled={working} className="w-full">
            {working ? "Sending…" : `Email me a code at ${view.emailHint}`}
          </Button>
          <Button variant="quiet" onClick={() => setStep("choose")} disabled={working} className="w-full">
            Go back
          </Button>
        </div>
      ) : step === "code" ? (
        <div className="space-y-4">
          <DigitsField
            id="holder-code"
            label="The code we emailed you"
            value={code}
            onChange={setCode}
            hint={`We sent it to ${sentTo}. It is valid for 15 minutes.`}
            autoFocus
          />
          <ErrorText>{error}</ErrorText>
          <Button size="lg" onClick={confirm} disabled={working || code.length !== 6} className="w-full">
            {working ? "Confirming…" : `Confirm that ${view.ownerName} has passed away`}
          </Button>
          <Button variant="quiet" onClick={sendCode} disabled={working} className="w-full">
            Send a new code
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <Button variant="secondary" size="lg" onClick={check} disabled={working} className="w-full">
            {working ? "Checking…" : "Check it works"}
          </Button>
          <p className="text-[15px] leading-relaxed text-[var(--text-muted)]">
            Checking tells nobody anything. It only shows that your link still works.
          </p>
          <ErrorText>{error}</ErrorText>
          <div className="border-t border-[var(--border)] pt-6">
            <Button variant="danger" size="lg" onClick={() => setStep("explain")} disabled={working} className="w-full">
              {view.ownerName} has passed away
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
