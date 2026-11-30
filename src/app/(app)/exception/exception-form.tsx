"use client";

import { useState } from "react";
import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FormField, describedBy } from "@/components/form-field";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { ErrorState } from "@/components/states";
import { StatusBadge } from "@/components/status-badge";
import { TimeDisplay } from "@/components/time";
import { api, ApiError } from "@/lib/api-client";
import { requestLocation } from "@/lib/geolocation";

const QUICK_REASONS = {
  clock_out: ["Lead on Duty left early", "No verifier on site at end of shift", "Verifier's phone unavailable"],
  clock_in: ["First to arrive; no other lead or manager on site"],
};

type Result = {
  event: { id: string; type: string; at: string; reference: string; workplace: { name: string; timezone: string } };
};

export function ExceptionForm({ action, workplaceName }: { action: "clock_in" | "clock_out"; workplaceName: string }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const label = action === "clock_out" ? "clock out" : "clock in";

  if (result) {
    return (
      <div className="grid gap-4 text-center" role="status" aria-live="assertive">
        <div className="mx-auto grid size-20 place-items-center rounded-full bg-status-unverified-soft">
          <CircleAlert aria-hidden className="size-10 text-status-unverified" />
        </div>
        <h2 className="text-2xl font-semibold">
          {action === "clock_out" ? "Clocked out" : "Clocked in"}{" "}
          <TimeDisplay value={result.event.at} timeZone={result.event.workplace.timezone} className="text-primary" />
        </h2>
        <div className="flex justify-center">
          <StatusBadge status="unverified" label="Unverified, sent for manager review" size="md" />
        </div>
        <p className="text-xs text-muted-foreground">
          Reference <span className="font-mono">{result.event.reference}</span>
        </p>
        <Button asChild size="xl">
          <Link href="/">Done</Link>
        </Button>
      </div>
    );
  }

  if (failure) {
    return (
      <div className="grid gap-4">
        <ErrorState title="Not recorded" description={failure} />
        <Button variant="outline" onClick={() => setFailure(null)}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim().length < 3) {
          setError("Please give a reason.");
          return;
        }
        setError(null);
        setOpen(true);
      }}
      className="grid gap-4 rounded-2xl border bg-card p-4"
      noValidate
    >
      <p className="rounded-xl bg-status-unverified-soft p-3 text-sm text-status-unverified">
        This {label} at {workplaceName} will be recorded at the server time, marked <strong>unverified</strong>, and
        reviewed by a manager.
      </p>
      <div className="flex flex-wrap gap-2" aria-label="Common reasons">
        {QUICK_REASONS[action].map((r) => (
          <Button key={r} type="button" variant="outline" size="sm" onClick={() => setReason(r)}>
            {r}
          </Button>
        ))}
      </div>
      <FormField id="reason" label="Reason" required error={error ?? undefined}>
        <Textarea
          id="reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          aria-invalid={!!error}
          aria-describedby={describedBy("reason", error ?? undefined)}
        />
      </FormField>
      <SubmitButton type="submit" size="lg">
        Continue
      </SubmitButton>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`${action === "clock_out" ? "Clock out" : "Clock in"} without a verifier?`}
        consequence="It will be recorded now and flagged for a manager to review. Managers can see your location for this action."
        confirmLabel={action === "clock_out" ? "Clock out now" : "Clock in now"}
        onConfirm={async () => {
          const loc = await requestLocation(6000);
          try {
            const res = await api<Result>(
              `/api/attendance/exception-${action === "clock_out" ? "clock-out" : "clock-in"}`,
              {
                body: { reason: reason.trim(), location: loc.status === "ok" ? loc.location : null },
              },
            );
            setResult(res);
          } catch (err) {
            if (err instanceof ApiError && err.code !== "VALIDATION") {
              setFailure(err.message);
              return;
            }
            throw err;
          }
        }}
      />
    </form>
  );
}
