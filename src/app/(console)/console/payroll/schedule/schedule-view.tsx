"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DataTable, type DataColumn } from "@/components/data-table";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { RunStatusBadge } from "@/components/run-status";
import { StatusBadge } from "@/components/status-badge";
import { dateLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";

type DayRef = number | "end";
type PayrollDef = {
  start: { day: number; previousMonth: boolean };
  end: { day: DayRef; previousMonth: boolean };
  payDay: DayRef;
};
type Schedule = { payrolls: [PayrollDef, PayrollDef]; moveOffNonBankingDays: boolean };
type PeriodRow = {
  startsOn: string;
  endsOn: string;
  payDate: string;
  scheduledPayDate: string;
  transition: boolean;
  payDateChanged: boolean;
  runStatus: string | null;
};
type Data = {
  canConfigure: boolean;
  lastRunEnd: string | null;
  versions: { id: string; effectiveFrom: string; schedule: Schedule; reason: string; createdByName: string }[];
  periods: PeriodRow[];
};

const mdy = (d: string) => dateLabel(d, { month: "short", day: "numeric", year: "numeric" });
const md = (d: string) => dateLabel(d, { month: "short", day: "numeric" });
const ord = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const dayText = (d: DayRef) => (d === "end" ? "last day" : ord(d));

export function describePayroll(p: PayrollDef) {
  const from = `${dayText(p.start.day)}${p.start.previousMonth ? " of the previous month" : ""}`;
  const to = `${dayText(p.end.day)}${p.end.previousMonth ? " of the previous month" : ""}`;
  return `Covers the ${from} to the ${to}, paid on the ${dayText(p.payDay)}${p.payDay === "end" ? " of the month" : ""}`;
}

export function ScheduleView({ today, data }: { today: string; data: Data }) {
  const router = useRouter();
  const current = data.versions.find((v) => v.effectiveFrom <= today) ?? data.versions.at(-1)!;
  const [moving, setMoving] = useState<PeriodRow | null>(null);
  const [payDate, setPayDate] = useState("");
  const [editing, setEditing] = useState(false);

  const columns: DataColumn<PeriodRow>[] = [
    {
      id: "period",
      header: "Covers",
      cell: (p) => (
        <span>
          {md(p.startsOn)} – {mdy(p.endsOn)}
          {p.transition && <StatusBadge status="pending" label="Transition" className="ml-2" />}
        </span>
      ),
    },
    {
      id: "pay",
      header: "Pay date",
      cell: (p) => (
        <span>
          {mdy(p.payDate)}
          {p.payDateChanged && (
            <span className="block text-xs text-muted-foreground">Moved from {mdy(p.scheduledPayDate)}</span>
          )}
        </span>
      ),
    },
    {
      id: "run",
      header: "Payroll",
      cell: (p) =>
        p.runStatus ? (
          <RunStatusBadge status={p.runStatus} />
        ) : (
          <span className="text-muted-foreground">Not started</span>
        ),
    },
    {
      id: "actions",
      header: "Actions",
      hideLabelOnCard: true,
      className: "text-right",
      cell: (p) =>
        data.canConfigure && !p.runStatus ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setPayDate(p.payDate);
              setMoving(p);
            }}
          >
            Move pay date
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="grid gap-6">
      <section aria-labelledby="current" className="grid gap-3 rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 id="current" className="font-semibold">
              Current schedule
            </h2>
            <p className="text-sm text-muted-foreground">
              Since {mdy(current.effectiveFrom)} · {current.reason}
            </p>
          </div>
          {data.canConfigure && (
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              Change schedule
            </Button>
          )}
        </div>
        <ol className="grid gap-1 text-sm">
          {current.schedule.payrolls.map((p, i) => (
            <li key={i}>
              <span className="font-medium">{i === 0 ? "First payroll:" : "Second payroll:"}</span> {describePayroll(p)}
              .
            </li>
          ))}
        </ol>
        <p className="text-sm text-muted-foreground">
          {current.schedule.moveOffNonBankingDays
            ? "Pay dates on a weekend or national holiday move to the working day before."
            : "Pay dates stay on the scheduled day even on weekends and holidays."}
        </p>
        {data.versions.some((v) => v.effectiveFrom > today) && (
          <p className="text-sm">
            <StatusBadge status="pending" label="Change scheduled" />{" "}
            {data.versions
              .filter((v) => v.effectiveFrom > today)
              .map((v) => `From ${mdy(v.effectiveFrom)}: ${v.reason}`)
              .join(" · ")}
          </p>
        )}
      </section>

      <section aria-labelledby="upcoming" className="grid gap-2">
        <h2 id="upcoming" className="font-semibold">
          Pay periods
        </h2>
        <DataTable
          data={data.periods}
          columns={columns}
          getRowId={(p) => p.startsOn}
          pageSize={12}
          emptyTitle="No periods"
        />
      </section>

      <ConfirmDialog
        open={!!moving}
        onOpenChange={(o) => !o && setMoving(null)}
        title={`Move the pay date for ${moving ? `${md(moving.startsOn)} – ${md(moving.endsOn)}` : ""}`}
        consequence="Only this period's pay date changes. The days it covers stay the same."
        confirmLabel="Move pay date"
        requireReason
        onConfirm={async (reason) => {
          await api("/api/payroll/schedule/pay-dates", { body: { periodStartsOn: moving!.startsOn, payDate, reason } });
          toast.success("Pay date moved.");
          router.refresh();
        }}
      >
        <FormField id="newpay" label="New pay date">
          <Input id="newpay" type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
        </FormField>
      </ConfirmDialog>
      {editing && (
        <ScheduleDialog
          from={current.schedule}
          lastRunEnd={data.lastRunEnd}
          onClose={() => setEditing(false)}
          onDone={() => router.refresh()}
        />
      )}
    </div>
  );
}

type Preview = { problems: string[]; periods: PeriodRow[]; transition: PeriodRow | null };

function ScheduleDialog({
  from,
  lastRunEnd,
  onClose,
  onDone,
}: {
  from: Schedule;
  lastRunEnd: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [schedule, setSchedule] = useState<Schedule>(structuredClone(from));
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const update = (i: 0 | 1, fn: (p: PayrollDef) => PayrollDef) => {
    const next = structuredClone(schedule);
    next.payrolls[i] = fn(next.payrolls[i]);
    setSchedule(next);
    setPreview(null);
  };
  const dayInput = (value: DayRef, onChange: (v: DayRef) => void, id: string, labelText: string, allowEnd: boolean) => (
    <FormField id={id} label={labelText} hint={allowEnd ? "A number, or “end” for the last day" : "A day of the month"}>
      <Input
        id={id}
        value={value === "end" ? "end" : String(value)}
        onChange={(e) => {
          const v = e.target.value.trim().toLowerCase();
          if (allowEnd && v === "end") return onChange("end");
          const n = Number(v);
          if (Number.isInteger(n) && n >= 1 && n <= 31) onChange(n);
        }}
      />
    </FormField>
  );

  async function check() {
    setError(null);
    if (!effectiveFrom) return setError("Choose the first day the new schedule covers.");
    setPending(true);
    try {
      setPreview(
        await api<Preview>("/api/payroll/schedule/preview", {
          body: { effectiveFrom, schedule, reason: reason.trim() || "Preview" },
        }),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setPending(false);
    }
  }

  async function save() {
    if (reason.trim().length < 3) return setError("A reason is required.");
    setPending(true);
    try {
      await api("/api/payroll/schedule", { body: { effectiveFrom, schedule, reason: reason.trim() } });
      toast.success("Pay schedule changed.");
      onClose();
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Change the pay schedule</DialogTitle>
          <DialogDescription>
            Check the change first: you&apos;ll see any gaps or overlaps, and the one-time transition period that
            bridges the old and new schedules.
            {lastRunEnd
              ? ` It must start after ${mdy(lastRunEnd)}, the end of the last period with a payroll run.`
              : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {([0, 1] as const).map((i) => {
            const p = schedule.payrolls[i];
            return (
              <fieldset key={i} className="grid gap-3 rounded-xl border p-3">
                <legend className="px-1 text-sm font-semibold">
                  {i === 0 ? "First payroll of the month" : "Second payroll of the month"}
                </legend>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="grid gap-2">
                    {dayInput(
                      p.start.day,
                      (v) => update(i, (x) => ({ ...x, start: { ...x.start, day: v as number } })),
                      `s${i}`,
                      "Covers from day",
                      false,
                    )}
                    <Label className="flex items-center gap-2 text-sm font-normal">
                      <Checkbox
                        checked={p.start.previousMonth}
                        onCheckedChange={(c) =>
                          update(i, (x) => ({ ...x, start: { ...x.start, previousMonth: c === true } }))
                        }
                      />
                      of the previous month
                    </Label>
                  </div>
                  <div className="grid gap-2">
                    {dayInput(
                      p.end.day,
                      (v) => update(i, (x) => ({ ...x, end: { ...x.end, day: v } })),
                      `e${i}`,
                      "Until day",
                      true,
                    )}
                    <Label className="flex items-center gap-2 text-sm font-normal">
                      <Checkbox
                        checked={p.end.previousMonth}
                        onCheckedChange={(c) =>
                          update(i, (x) => ({ ...x, end: { ...x.end, previousMonth: c === true } }))
                        }
                      />
                      of the previous month
                    </Label>
                  </div>
                  {dayInput(p.payDay, (v) => update(i, (x) => ({ ...x, payDay: v })), `p${i}`, "Paid on day", true)}
                </div>
                <p className="text-xs text-muted-foreground">{describePayroll(p)}.</p>
              </fieldset>
            );
          })}
          <Label className="flex items-center gap-2 text-sm font-normal">
            <Checkbox
              checked={schedule.moveOffNonBankingDays}
              onCheckedChange={(c) => {
                setSchedule({ ...schedule, moveOffNonBankingDays: c === true });
                setPreview(null);
              }}
            />
            Move pay dates on weekends and national holidays to the working day before
          </Label>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField id="eff" label="First day the new schedule covers" required>
              <Input
                id="eff"
                type="date"
                value={effectiveFrom}
                onChange={(e) => {
                  setEffectiveFrom(e.target.value);
                  setPreview(null);
                }}
              />
            </FormField>
            <FormField id="sreason" label="Reason" required>
              <Textarea id="sreason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormField>
          </div>
          {preview && preview.problems.length > 0 && (
            <ul
              role="alert"
              className="grid list-disc gap-1 rounded-xl border border-status-flagged/30 bg-status-flagged-soft py-2 pr-3 pl-7 text-sm"
            >
              {preview.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {preview && !preview.problems.length && (
            <section aria-label="Preview" className="grid gap-2 rounded-xl border p-3 text-sm">
              {preview.transition ? (
                <p>
                  <StatusBadge status="pending" label="Transition" /> {md(preview.transition.startsOn)} –{" "}
                  {mdy(preview.transition.endsOn)} is paid once as a shorter period on {mdy(preview.transition.payDate)}
                  .
                </p>
              ) : (
                <p>No transition period is needed.</p>
              )}
              <ul className="grid gap-0.5 text-muted-foreground">
                {preview.periods.slice(0, 8).map((p) => (
                  <li key={p.startsOn} className="tabular">
                    {md(p.startsOn)} – {md(p.endsOn)}, paid {mdy(p.payDate)}
                    {p.transition && " (transition)"}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {error && (
            <p role="alert" className="text-sm text-status-flagged">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {preview && !preview.problems.length ? (
            <SubmitButton pending={pending} onClick={save}>
              Save new schedule
            </SubmitButton>
          ) : (
            <SubmitButton pending={pending} onClick={check}>
              Check the change
            </SubmitButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
