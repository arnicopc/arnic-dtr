"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/form-field";
import { SubmitButton } from "@/components/feedback";
import { authClient } from "@/lib/auth-client";
import { reloadTo, safeNext } from "@/lib/safe-next";

export function TwoFactorForm() {
  const next = safeNext(useSearchParams().get("next"));
  const [useBackup, setUseBackup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const code = String(new FormData(e.currentTarget).get("code") ?? "").replace(/\s/g, "");
    setPending(true);
    setError(null);
    const { error } = useBackup
      ? await authClient.twoFactor.verifyBackupCode({ code })
      : await authClient.twoFactor.verifyTotp({ code });
    if (error) {
      setPending(false);
      setError(
        error.status === 429
          ? "Too many attempts. Please wait a minute."
          : "That code didn't work. Try the current code.",
      );
      return;
    }
    reloadTo(next);
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <FormField id="code" label={useBackup ? "Backup code" : "6-digit code"} required error={error ?? undefined}>
        <Input
          id="code"
          name="code"
          inputMode={useBackup ? "text" : "numeric"}
          autoComplete="one-time-code"
          pattern={useBackup ? undefined : "[0-9]*"}
          maxLength={useBackup ? 32 : 6}
          className="text-center text-lg tracking-[0.4em] tabular"
          autoFocus
          aria-invalid={!!error}
        />
      </FormField>
      <SubmitButton type="submit" size="lg" pending={pending} pendingLabel="Checking…" className="w-full">
        Verify
      </SubmitButton>
      <Button type="button" variant="link" onClick={() => setUseBackup((v) => !v)}>
        {useBackup ? "Use authenticator code instead" : "Use a backup code"}
      </Button>
    </form>
  );
}
