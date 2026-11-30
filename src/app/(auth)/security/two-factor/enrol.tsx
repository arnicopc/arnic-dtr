"use client";

import { useState } from "react";
import QRCode from "qrcode";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/form-field";
import { SubmitButton } from "@/components/feedback";
import { authClient } from "@/lib/auth-client";
import { reloadTo } from "@/lib/safe-next";

type Step =
  | { name: "password" }
  | { name: "scan"; qr: string; secret: string; backupCodes: string[] }
  | { name: "done"; backupCodes: string[] };

export function EnrolTwoFactor({ alreadyEnabled }: { alreadyEnabled: boolean }) {
  const [step, setStep] = useState<Step>({ name: "password" });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (alreadyEnabled && step.name === "password") {
    return (
      <div className="grid gap-4">
        <p className="text-sm">Two-factor sign-in is already on for your account.</p>
        <Button size="lg" onClick={() => reloadTo("/")}>
          Continue
        </Button>
      </div>
    );
  }

  async function start(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    const { data, error } = await authClient.twoFactor.enable({ password });
    setPending(false);
    if (error || !data || data.method !== "totp") {
      setError("That password is not correct.");
      return;
    }
    const secret = new URL(data.totpURI).searchParams.get("secret") ?? "";
    const qr = await QRCode.toDataURL(data.totpURI, { margin: 2, width: 220, errorCorrectionLevel: "M" });
    setStep({ name: "scan", qr, secret, backupCodes: data.backupCodes });
  }

  async function verify(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step.name !== "scan") return;
    setPending(true);
    setError(null);
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\s/g, "");
    const { error } = await authClient.twoFactor.verifyTotp({ code });
    setPending(false);
    if (error) {
      setError("That code didn't match. Check your authenticator app and try the current code.");
      return;
    }
    setStep({ name: "done", backupCodes: step.backupCodes });
  }

  if (step.name === "password") {
    return (
      <form onSubmit={start} className="grid gap-4" noValidate>
        <FormField id="password" label="Confirm your password" required error={error ?? undefined}>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            autoFocus
            aria-invalid={!!error}
          />
        </FormField>
        <SubmitButton type="submit" size="lg" pending={pending} className="w-full">
          Continue
        </SubmitButton>
      </form>
    );
  }

  if (step.name === "scan") {
    return (
      <form onSubmit={verify} className="grid gap-4" noValidate>
        <ol className="grid gap-1 text-sm">
          <li>1. Open an authenticator app (Google Authenticator, Microsoft Authenticator or similar).</li>
          <li>2. Scan this code, or enter the key below.</li>
          <li>3. Type the 6-digit code it shows.</li>
        </ol>
        <div className="mx-auto rounded-xl bg-qr-surface p-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={step.qr} alt="QR code for your authenticator app" width={220} height={220} />
        </div>
        <p className="rounded-lg bg-muted px-3 py-2 text-center font-mono text-xs break-all">{step.secret}</p>
        <FormField id="code" label="6-digit code" required error={error ?? undefined}>
          <Input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            className="text-center text-lg tracking-[0.4em]"
            aria-invalid={!!error}
          />
        </FormField>
        <SubmitButton type="submit" size="lg" pending={pending} className="w-full">
          Turn on two-factor sign-in
        </SubmitButton>
      </form>
    );
  }

  return (
    <div className="grid gap-4">
      <p className="text-sm font-medium">Two-factor sign-in is on.</p>
      <p className="text-sm text-muted-foreground">
        Save these backup codes somewhere safe. Each one works once if you lose your phone.
      </p>
      <ul className="grid grid-cols-2 gap-2 rounded-lg bg-muted p-3 font-mono text-sm">
        {step.backupCodes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <Button size="lg" onClick={() => reloadTo("/")}>
        I&apos;ve saved them. Continue
      </Button>
    </div>
  );
}
