"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/form-field";
import { SubmitButton } from "@/components/feedback";
import { authClient } from "@/lib/auth-client";
import { reloadTo, safeNext } from "@/lib/safe-next";

export function SignInForm() {
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    const { data, error } = await authClient.signIn.username({
      username: String(form.get("username") ?? "").trim(),
      password: String(form.get("password") ?? ""),
    });
    if (error) {
      setPending(false);
      setError(
        error.status === 429
          ? (error.message ?? "Too many attempts. Please wait and try again.")
          : error.status === 403
            ? "This account is deactivated. Contact your administrator."
            : "That employee number and password don't match.",
      );
      return;
    }
    if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) return;
    reloadTo(next);
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <FormField id="username" label="Employee number" required>
        <Input id="username" name="username" autoComplete="username" autoCapitalize="none" required autoFocus />
      </FormField>
      <FormField id="password" label="Password" required>
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </FormField>
      {error && (
        <p role="alert" className="rounded-lg bg-status-flagged-soft px-3 py-2 text-sm text-status-flagged">
          {error}
        </p>
      )}
      <SubmitButton type="submit" size="lg" pending={pending} pendingLabel="Signing in…" className="w-full">
        Sign in
      </SubmitButton>
    </form>
  );
}
