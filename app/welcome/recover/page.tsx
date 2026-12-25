"use client";

import { useT } from "@/lib/i18n/app/useT";
import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Clock, MailCheck, Smartphone, FileKey } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { BottomBar } from "@/components/ui/BottomBar";
import { DigitsField, ErrorText, Field, Heading, INPUT, messageOf, passwordProblem } from "@/components/auth/Fields";
import { DeviceUnlock } from "@/components/auth/DeviceUnlock";
import { SetUpPhone } from "@/components/auth/SetUpPhone";
import { RecoveryKit } from "@/components/auth/RecoveryKit";
import {
  beginKitRecovery,
  boot,
  chooseNewPassword,
  completeKitRecovery,
  forgetKitRecovery,
  getAuthState,
  kitRecoveryStatus,
  startKitRecovery,
  startResetOnThisPhone,
  submitCode,
  useAuth,
} from "@/lib/auth/client";
import { normaliseRecoveryCode } from "@/lib/crypto/keys";

/**
 * Forgotten password (the Authentication design page (Notion) 3.6).
 *
 *   A — this phone still works:  Face ID / PIN → email code → new password
 *   B — the phone is lost too:   email code → Recovery Kit → 72-hour hold → new password
 */
type Step =
  | { k: "loading" }
  | { k: "choose" }
  | { k: "a-email" }
  | { k: "a-verify" }
  | { k: "a-password" }
  | { k: "b-email" }
  | { k: "b-code" }
  | { k: "b-kit" }
  | { k: "b-waiting"; releasableAt: number }
  | { k: "b-ready" }
  | { k: "b-new-kit"; code: string; email: string }
  | { k: "b-setup" }
  | { k: "b-ended" };

export default function RecoverPage() {
  const t = useT();
  const router = useRouter();
  const { device } = useAuth();
  const [step, setStep] = useState<Step>({ k: "loading" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await boot();
      const r = await kitRecoveryStatus();
      if (cancelled) return;
      if (r.state === "waiting") setStep({ k: "b-waiting", releasableAt: r.releasableAt! });
      else if (r.state === "ready") setStep({ k: "b-ready" });
      else if (r.state === "cancelled") setStep({ k: "b-ended" });
      else setStep({ k: "choose" });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const done = () => router.replace("/notes");

  switch (step.k) {
    case "loading":
      return null;
    case "choose":
      return (
        <Screen>
          <Heading title={t("Forgot your password?")} body={t("That is all right. There are two ways back in.")} />
          <div className="space-y-4">
            {device && (
              <Choice
                icon={<Smartphone className="h-7 w-7" aria-hidden="true" />}
                title={t("I still have this phone")}
                body={t("Use Face ID or your PIN, and a code from your email. Then choose a new password.")}
                onClick={() => setStep({ k: "a-email" })}
              />
            )}
            <Choice
              icon={<FileKey className="h-7 w-7" aria-hidden="true" />}
              title={device ? t("I have lost my phone too") : t("Use my Recovery Kit")}
              body={t("Use the Recovery Kit you printed when you joined. For your safety there is a 72-hour wait.")}
              onClick={() => setStep({ k: "b-email" })}
            />
          </div>
        </Screen>
      );

    /* --- Path A ---------------------------------------------------------- */
    case "a-email":
      return (
        <EmailStep
          initial={device?.email}
          body={t("We will send a code to this address.")}
          onSubmit={async (email) => {
            await startResetOnThisPhone(email);
            setStep({ k: "a-verify" });
          }}
          onBack={() => setStep({ k: "choose" })}
        />
      );
    case "a-verify":
      return <VerifyBoth onDone={() => setStep({ k: "a-password" })} />;
    case "a-password":
      return <NewPassword onSubmit={async (pw) => { await chooseNewPassword(pw); done(); }} />;

    /* --- Path B ---------------------------------------------------------- */
    case "b-email":
      return (
        <EmailStep
          body={t("Enter the email address on your legaCrypt account. We will send a code to it.")}
          onSubmit={async (email) => {
            await startKitRecovery(email);
            setStep({ k: "b-code" });
          }}
          onBack={() => setStep({ k: "choose" })}
        />
      );
    case "b-code":
      return <CodeStep onDone={() => setStep({ k: "b-kit" })} />;
    case "b-kit":
      return (
        <KitStep
          title={t("Enter your recovery code")}
          body={t("It is on your Recovery Kit: twenty letters and numbers, in groups of four.")}
          onSubmit={async (code) => {
            const { releasableAt } = await beginKitRecovery(code);
            setStep({ k: "b-waiting", releasableAt });
          }}
        />
      );
    case "b-waiting":
      return (
        <Screen>
          <Clock className="mx-auto mt-8 h-14 w-14 text-[var(--action)]" strokeWidth={1.5} aria-hidden="true" />
          <Heading
            title={t("Please come back in 72 hours")}
            body={t.rich(
              "For your safety, you can choose a new password from <b>{when}</b>. We have emailed your account to say a recovery has started, so that if it is not you, it can be stopped.",
              { when: t.dateTime(step.releasableAt) }
            )}
          />
          <Button variant="secondary" size="lg" onClick={() => router.replace("/welcome")}>
            {t("Close")}
          </Button>
        </Screen>
      );
    case "b-ready":
      return (
        <KitAndPassword
          onDone={(code, email) => setStep({ k: "b-new-kit", code, email })}
        />
      );
    case "b-new-kit":
      return (
        <Screen>
          <p className="mt-6 rounded-[14px] bg-[var(--action-soft)] p-4 text-[16px] leading-relaxed text-[var(--text)]">
            {t("Your old Recovery Kit has been used up. Here is a new one — please print it and throw the old one away.")}
          </p>
          <RecoveryKit code={step.code} email={step.email} onDone={() => setStep({ k: "b-setup" })} />
        </Screen>
      );
    case "b-setup":
      return (
        <Screen>
          <SetUpPhone onDone={done} />
        </Screen>
      );
    case "b-ended":
      return (
        <Screen>
          <Heading
            title={t("This recovery was stopped")}
            body={t("Someone tapped <q>This is not me</q> in the email we sent. If that was a mistake, you can start again.")}
          />
          <Button
            size="lg"
            onClick={async () => {
              await forgetKitRecovery();
              setStep({ k: "choose" });
            }}
          >
            {t("Start again")}
          </Button>
        </Screen>
      );
  }
}

/* ---------------------------------------------------------------------- */

function Screen({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 flex-col pb-8">{children}</div>;
}

function Choice({
  icon,
  title,
  body,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-start gap-4 rounded-[18px] border border-[var(--border-strong)] bg-white p-5 text-left hover:border-[var(--action-border)] hover:bg-[var(--action-soft)]"
    >
      <span className="text-[var(--action)]">{icon}</span>
      <span>
        <span className="block text-[19px] font-bold text-[var(--text)]">{title}</span>
        <span className="mt-1 block text-[16px] leading-relaxed text-[var(--text-muted)]">{body}</span>
      </span>
    </button>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function EmailStep({
  initial,
  body,
  onSubmit,
  onBack,
}: {
  initial?: string;
  body: string;
  onSubmit: (email: string) => Promise<void>;
  onBack: () => void;
}) {
  const t = useT();
  const [email, setEmail] = useState(initial ?? "");
  const { busy, error, run } = useAction();
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  return (
    <Screen>
      <Heading title={t("Your email address")} body={body} />
      <Field id="recover-email" label={t("Email address")}>
        <input id="recover-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} />
      </Field>
      <div className="mt-4">
        <ErrorText>{t(error)}</ErrorText>
      </div>
      <BottomBar>
        <Button variant="quiet" onClick={onBack}>
          {t("Back")}
        </Button>
        <Button size="lg" className="flex-1" disabled={!valid || busy} onClick={() => run(() => onSubmit(email.trim()))}>
          {t("Send me a code")}
        </Button>
      </BottomBar>
    </Screen>
  );
}

function CodeStep({ onDone }: { onDone: () => void }) {
  const t = useT();
  const [code, setCode] = useState("");
  const { busy, error, run } = useAction();
  return (
    <Screen>
      <MailCheck className="mx-auto mt-8 h-14 w-14 text-[var(--success)]" strokeWidth={1.5} aria-hidden="true" />
      <Heading title={t("Check your email")} body={t("We sent six numbers to your email address. They work for 10 minutes.")} />
      <DigitsField id="recover-code" label={t("The code from the email")} value={code} onChange={setCode} autoFocus />
      <div className="mt-4">
        <ErrorText>{t(error)}</ErrorText>
      </div>
      <BottomBar>
        <Button
          size="lg"
          disabled={code.length !== 6 || busy}
          onClick={() =>
            run(async () => {
              await submitCode(code);
              onDone();
            })
          }
        >
          {t("Confirm")}
        </Button>
      </BottomBar>
    </Screen>
  );
}

/** Path A: Face ID / PIN and the email code, in whichever order. */
function VerifyBoth({ onDone }: { onDone: () => void }) {
  const t = useT();
  const { needs } = useAuth();
  useEffect(() => {
    if (needs.length === 0) onDone();
  }, [needs, onDone]);
  if (needs.includes("device")) {
    return (
      <Screen>
        <Heading title={t("Confirm it is you")} body={t("Look at your phone, or enter your PIN.")} />
        <DeviceUnlock />
      </Screen>
    );
  }
  if (needs.includes("email-code")) return <CodeStep onDone={() => {}} />;
  return null;
}

function NewPassword({ onSubmit }: { onSubmit: (password: string) => Promise<void> }) {
  const t = useT();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const { busy, error, run } = useAction();
  const problem = password ? passwordProblem(password) : null;
  const mismatch = confirm && confirm !== password ? t("The two passwords are not the same.") : null;
  return (
    <Screen>
      <Heading title={t("Choose a new password")} body={t("Your notes stay exactly as they are.")} />
      <div className="space-y-5">
        <Field id="new-password" label={t("New password")} hint={t("At least 10 characters.")}>
          <input id="new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={INPUT} />
        </Field>
        <Field id="new-password-confirm" label={t("Type it again")}>
          <input id="new-password-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={INPUT} />
        </Field>
        <ErrorText>{problem ? t(problem) : mismatch || t(error)}</ErrorText>
      </div>
      <BottomBar>
        <Button
          size="lg"
          disabled={!password || !!problem || confirm !== password || busy}
          onClick={() => run(() => onSubmit(password))}
        >
          {busy ? t("Saving…") : t("Save my new password")}
        </Button>
      </BottomBar>
    </Screen>
  );
}

function KitStep({
  title,
  body,
  onSubmit,
}: {
  title: string;
  body: string;
  onSubmit: (code: string) => Promise<void>;
}) {
  const t = useT();
  const [code, setCode] = useState("");
  const { busy, error, run } = useAction();
  const valid = normaliseRecoveryCode(code) !== null;
  return (
    <Screen>
      <Heading title={title} body={body} />
      <Field id="kit-code" label={t("Recovery code")}>
        <input
          id="kit-code"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
          className={`${INPUT} font-mono uppercase tracking-[0.06em]`}
        />
      </Field>
      <div className="mt-4">
        <ErrorText>{t(error)}</ErrorText>
      </div>
      <BottomBar>
        <Button size="lg" disabled={!valid || busy} onClick={() => run(() => onSubmit(code))}>
          {t("Continue")}
        </Button>
      </BottomBar>
    </Screen>
  );
}

/** Path B after the hold: the kit code again, and the new password. */
function KitAndPassword({ onDone }: { onDone: (newCode: string, email: string) => void }) {
  const t = useT();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const { busy, error, run } = useAction();
  const problem = password ? passwordProblem(password) : null;
  const ready = normaliseRecoveryCode(code) && password && !problem && confirm === password;

  return (
    <Screen>
      <Heading title={t("Welcome back")} body={t("The wait is over. Enter your recovery code once more, and choose a new password.")} />
      <div className="space-y-5">
        <Field id="kit-code-again" label={t("Recovery code")}>
          <input
            id="kit-code-again"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className={`${INPUT} font-mono uppercase tracking-[0.06em]`}
          />
        </Field>
        <Field id="kit-new-password" label={t("New password")} hint={t("At least 10 characters.")}>
          <input id="kit-new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={INPUT} />
        </Field>
        <Field id="kit-new-password-confirm" label={t("Type it again")}>
          <input id="kit-new-password-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={INPUT} />
        </Field>
        <ErrorText>{problem ? t(problem) : confirm && confirm !== password ? t("The two passwords are not the same.") : t(error)}</ErrorText>
      </div>
      <BottomBar>
        <Button
          size="lg"
          disabled={!ready || busy}
          onClick={() =>
            run(async () => {
              const { recoveryCode } = await completeKitRecovery(code, password);
              onDone(recoveryCode, getAuthState().user?.email ?? "");
            })
          }
        >
          {busy ? t("Opening your notes…") : t("Save my new password")}
        </Button>
      </BottomBar>
    </Screen>
  );
}
