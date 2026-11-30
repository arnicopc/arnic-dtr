"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { FormField, describedBy } from "@/components/form-field";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { EmptyState } from "@/components/states";
import { StatusBadge, type StatusKey } from "@/components/status-badge";
import { TimeDisplay } from "@/components/time";
import { dateLabel, minutesLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";
import { tzAbbrev, zonedWallTimeToUtc } from "@/lib/time";

type Request = {
  id: string;
  workDate: string;
  startsAt: string;
  endsAt: string;
  minutes: number;
  reason: string;
  status: string;
  filedByOther: boolean;
  filerName: string;
  deciderName: string | null;
  decisionReason: string | null;
};

const nextDay = (date: string) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

export function OvertimeView({
  timeZone,
  initialDate,
  hasWorkplace,
  requests,
}: {
  timeZone: string;
  initialDate: string;
  hasWorkplace: boolean;
  requests: Request[];
}) {
  const router = useRouter();
  const [date, setDate] = useState(initialDate);
  const [start, setStart] = useState("17:00");
  const [end, setEnd] = useState("19:00");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [withdrawing, setWithdrawing] = useState<Request | null>(null);

  const startsAt = date && start ? zonedWallTimeToUtc(`${date}T${start}`, timeZone) : null;
  const endsAt = date && end ? zonedWallTimeToUtc(`${end <= start ? nextDay(date) : date}T${end}`, timeZone) : null;
  const length = startsAt && endsAt ? Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000) : 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!date) local.workDate = "Choose the date.";
    if (!start) local.startsAt = "Enter the start time.";
    if (!end) local.endsAt = "Enter the end time.";
    if (reason.trim().length < 3) local.reason = "Say what the extra work is for.";
    setErrors(local);
    if (Object.keys(local).length) return;
    setPending(true);
    try {
      await api("/api/overtime", {
        body: {
          workDate: date,
          startsAt: startsAt!.toISOString(),
          endsAt: endsAt!.toISOString(),
          reason: reason.trim(),
        },
      });
      toast.success("Request sent to your manager.");
      setReason("");
      router.refresh();
    } catch (err) {
      setErrors(
        err instanceof ApiError ? { ...err.fieldErrors(), form: err.message } : { form: "Something went wrong." },
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {hasWorkplace ? (
        <form onSubmit={submit} noValidate className="grid gap-4 rounded-2xl border bg-card p-4">
          <h2 className="font-semibold">New request</h2>
          <FormField id="workDate" label="Work date" required error={errors.workDate}>
            <Input
              id="workDate"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              aria-invalid={!!errors.workDate}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="start" label="From" required error={errors.startsAt}>
              <Input
                id="start"
                type="time"
                value={start}
                onChange={(e) => setStart(e.target.value)}
                aria-invalid={!!errors.startsAt}
              />
            </FormField>
            <FormField id="end" label="Until" required error={errors.endsAt}>
              <Input
                id="end"
                type="time"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                aria-invalid={!!errors.endsAt}
              />
            </FormField>
          </div>
          <p className="text-xs text-muted-foreground">
            {length > 0 && `${minutesLabel(length)}${end <= start ? ", ending the next day" : ""}. `}Times are in{" "}
            {tzAbbrev(timeZone)}.
          </p>
          <FormField id="reason" label="What is the extra work for?" required error={errors.reason}>
            <Textarea
              id="reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={!!errors.reason}
              aria-describedby={describedBy("reason", errors.reason)}
            />
          </FormField>
          {errors.form && (
            <p role="alert" className="text-sm text-status-flagged">
              {errors.form}
            </p>
          )}
          <SubmitButton type="submit" pending={pending} className="w-full">
            Send request
          </SubmitButton>
        </form>
      ) : (
        <p role="note" className="rounded-2xl border bg-muted px-4 py-3 text-sm">
          You don&apos;t have a home workplace yet, so overtime can&apos;t be requested here. Ask your manager to file
          it for you.
        </p>
      )}

      <section aria-labelledby="mine" className="grid gap-2">
        <h2 id="mine" className="px-1 font-semibold">
          Your requests
        </h2>
        {requests.length === 0 ? (
          <EmptyState title="No requests yet" />
        ) : (
          <ul className="divide-y rounded-2xl border bg-card">
            {requests.map((r) => (
              <li key={r.id} className="grid gap-1.5 px-4 py-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">
                    {dateLabel(r.workDate)} · <TimeDisplay value={r.startsAt} timeZone={timeZone} /> –{" "}
                    <TimeDisplay value={r.endsAt} timeZone={timeZone} />
                  </span>
                  <StatusBadge status={r.status as StatusKey} />
                </div>
                <p className="text-muted-foreground">
                  {minutesLabel(r.minutes)} · {r.reason}
                  {r.filedByOther && ` · Filed by ${r.filerName}`}
                </p>
                {r.decisionReason && (
                  <p>
                    <span className="text-muted-foreground">{r.deciderName}:</span> {r.decisionReason}
                  </p>
                )}
                {r.status === "pending" && (
                  <Button variant="ghost" size="sm" className="w-fit" onClick={() => setWithdrawing(r)}>
                    Withdraw
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={!!withdrawing}
        onOpenChange={(o) => !o && setWithdrawing(null)}
        title="Withdraw this request?"
        consequence="Your manager won't be asked to decide it, and the time won't be paid as overtime."
        confirmLabel="Withdraw"
        onConfirm={async () => {
          await api(`/api/overtime/${withdrawing!.id}/withdraw`, { method: "POST" });
          toast.success("Request withdrawn.");
          router.refresh();
        }}
      />
    </>
  );
}
