"use client";

import { useState } from "react";
import { SubmitButton } from "@/components/feedback";
import { api, ApiError } from "@/lib/api-client";
import { reloadTo } from "@/lib/safe-next";

export function AcceptNotice({ version }: { version: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="grid gap-3">
      <p className="text-sm">By continuing you confirm you have read and understood this notice.</p>
      {error && (
        <p role="alert" className="text-sm text-status-flagged">
          {error}
        </p>
      )}
      <SubmitButton
        size="lg"
        pending={pending}
        onClick={async () => {
          setPending(true);
          try {
            await api("/api/privacy/notice/accept", { body: { version } });
            reloadTo("/");
          } catch (err) {
            setPending(false);
            setError(err instanceof ApiError ? err.message : "Please try again.");
          }
        }}
      >
        I have read this notice
      </SubmitButton>
    </div>
  );
}
