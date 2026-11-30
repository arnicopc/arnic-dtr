"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { DataTable, type DataColumn } from "@/components/data-table";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { StatusBadge } from "@/components/status-badge";
import { dateLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";

type Balance = { type: string; label: string; credit: number | null; used: number; remaining: number | null };
type Person = {
  id: string;
  name: string;
  username: string | null;
  workplaceName: string | null;
  canManage: boolean;
  balances: Balance[];
  records: {
    id: string;
    leaveDate: string;
    type: string;
    typeLabel: string;
    portion: "full" | "half";
    reason: string;
    recorderName: string;
    cancelled: boolean;
    cancelReason: string | null;
  }[];
};
type LeaveType = { code: string; label: string; paid: boolean; countsAgainstBalance: boolean };

const balanceText = (b: Balance) => (b.credit === null ? "Not set" : `${b.remaining} of ${b.credit}`);

export function LeaveView({
  year,
  today,
  people,
  types,
  silDaysPerYear,
}: {
  year: number;
  today: string;
  people: Person[];
  types: LeaveType[];
  silDaysPerYear: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = people.find((p) => p.id === selectedId) ?? null;
  const [recording, setRecording] = useState<Person | null>(null);
  const [crediting, setCrediting] = useState<Person | null>(null);
  const [cancelling, setCancelling] = useState<Person["records"][number] | null>(null);
  const balanceTypes = types.filter((t) => t.countsAgainstBalance);

  const columns: DataColumn<Person>[] = [
    {
      id: "name",
      header: "Employee",
      cell: (p) => (
        <span>
          <span className="font-medium">{p.name}</span>
          <span className="block text-xs text-muted-foreground">
            {p.username}
            {p.workplaceName && ` · ${p.workplaceName}`}
          </span>
        </span>
      ),
      sortValue: (p) => p.name,
      searchText: (p) => `${p.name} ${p.username ?? ""} ${p.workplaceName ?? ""}`,
    },
    ...balanceTypes.map<DataColumn<Person>>((t) => ({
      id: t.code,
      header: t.label,
      cell: (p) => {
        const b = p.balances.find((x) => x.type === t.code)!;
        return (
          <span
            className={
              b.remaining !== null && b.remaining < 0 ? "font-semibold text-status-flagged tabular" : "tabular"
            }
          >
            {balanceText(b)}
          </span>
        );
      },
      sortValue: (p) => p.balances.find((x) => x.type === t.code)?.remaining ?? -999,
    })),
    {
      id: "taken",
      header: `Recorded in ${year}`,
      cell: (p) => <span className="tabular">{p.records.filter((r) => !r.cancelled).length}</span>,
      sortValue: (p) => p.records.filter((r) => !r.cancelled).length,
    },
    {
      id: "actions",
      header: "Actions",
      hideLabelOnCard: true,
      className: "text-right",
      cell: (p) =>
        p.canManage ? (
          <span className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            <Button size="sm" variant="ghost" onClick={() => setRecording(p)}>
              Record leave
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setCrediting(p)}>
              Set credits
            </Button>
          </span>
        ) : null,
    },
  ];

  return (
    <>
      <DataTable
        data={people}
        columns={columns}
        getRowId={(p) => p.id}
        onRowClick={(p) => setSelectedId(p.id)}
        searchPlaceholder="Search employee"
        emptyTitle="No employees"
        initialSort={{ id: "name", desc: false }}
        toolbar={
          <div className="flex items-center gap-2">
            <Button asChild variant="outline" size="icon" aria-label="Previous year">
              <Link href={`${pathname}?year=${year - 1}`}>
                <ChevronLeft />
              </Link>
            </Button>
            <span className="w-12 text-center font-semibold tabular">{year}</span>
            <Button asChild variant="outline" size="icon" aria-label="Next year">
              <Link href={`${pathname}?year=${year + 1}`}>
                <ChevronRight />
              </Link>
            </Button>
            <Button asChild variant="outline">
              <a href={`/api/leave/report?year=${year}`} download>
                <Download /> Balances (CSV)
              </a>
            </Button>
          </div>
        }
      />
      <p className="text-xs text-muted-foreground">
        Service incentive leave is {silDaysPerYear} days a year for employees with at least one year of service. Set
        each person&apos;s credits for the year; they&apos;ll be filled in automatically once hire dates are recorded
        with payroll.
      </p>

      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelectedId(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {selected && (
            <div className="grid gap-5 p-4">
              <SheetHeader className="p-0">
                <SheetTitle>{selected.name}</SheetTitle>
                <SheetDescription>Leave in {year}</SheetDescription>
              </SheetHeader>
              <dl className="grid grid-cols-3 gap-3">
                {selected.balances.map((b) => (
                  <div key={b.type}>
                    <dt className="text-xs text-muted-foreground">{b.label}</dt>
                    <dd className="font-semibold tabular">{balanceText(b)}</dd>
                  </div>
                ))}
              </dl>
              {selected.canManage && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => setRecording(selected)}>
                    Record leave
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setCrediting(selected)}>
                    Set credits
                  </Button>
                </div>
              )}
              {selected.records.length === 0 ? (
                <p className="text-sm text-muted-foreground">No leave recorded this year.</p>
              ) : (
                <ul className="divide-y rounded-xl border">
                  {selected.records.map((r) => (
                    <li key={r.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                      <span className={r.cancelled ? "opacity-60" : undefined}>
                        <span className="font-medium">{dateLabel(r.leaveDate)}</span> · {r.typeLabel}
                        {r.portion === "half" && " (half day)"}
                        <span className="block text-xs text-muted-foreground">
                          {r.reason} · recorded by {r.recorderName}
                        </span>
                        {r.cancelled && (
                          <StatusBadge status="voided" label={`Cancelled: ${r.cancelReason}`} className="mt-1" />
                        )}
                      </span>
                      {selected.canManage && !r.cancelled && (
                        <Button size="sm" variant="ghost" onClick={() => setCancelling(r)}>
                          Cancel
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>

      {recording && (
        <RecordDialog
          person={recording}
          types={types}
          today={today}
          onClose={() => setRecording(null)}
          onDone={() => router.refresh()}
        />
      )}
      {crediting && (
        <CreditDialog
          person={crediting}
          year={year}
          types={balanceTypes}
          silDaysPerYear={silDaysPerYear}
          onClose={() => setCrediting(null)}
          onDone={() => router.refresh()}
        />
      )}
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={`Cancel leave on ${cancelling ? dateLabel(cancelling.leaveDate) : ""}?`}
        consequence="The day goes back to the balance and is treated as an ordinary day on the timesheet."
        confirmLabel="Cancel leave"
        destructive
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/leave/${cancelling!.id}/cancel`, { body: { reason } });
          toast.success("Leave cancelled.");
          router.refresh();
        }}
      />
    </>
  );
}

function RecordDialog({
  person,
  types,
  today,
  onClose,
  onDone,
}: {
  person: Person;
  types: LeaveType[];
  today: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [leaveDate, setLeaveDate] = useState(today);
  const [leaveType, setLeaveType] = useState(types.find((t) => t.code === "sil")?.code ?? types[0]?.code ?? "");
  const [portion, setPortion] = useState<"full" | "half">("full");
  const [reason, setReason] = useState("");
  const [overBalance, setOverBalance] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function submit(allowOverBalance: boolean) {
    if (reason.trim().length < 3) return setErrors({ reason: "A reason is required." });
    setPending(true);
    try {
      await api("/api/leave", {
        body: { userId: person.id, leaveDate, leaveType, portion, reason: reason.trim(), allowOverBalance },
      });
      toast.success("Leave recorded.");
      onClose();
      onDone();
    } catch (err) {
      if (err instanceof ApiError && (err.details as { overBalance?: boolean } | undefined)?.overBalance) {
        setOverBalance(err.message);
      } else {
        setErrors(
          err instanceof ApiError ? { ...err.fieldErrors(), form: err.message } : { form: "Something went wrong." },
        );
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit(!!overBalance);
          }}
        >
          <DialogHeader>
            <DialogTitle>Record leave for {person.name}</DialogTitle>
            <DialogDescription>One day at a time. For several days, record each one.</DialogDescription>
          </DialogHeader>
          <FormField id="ldate" label="Date" required error={errors.leaveDate}>
            <Input
              id="ldate"
              type="date"
              value={leaveDate}
              onChange={(e) => {
                setLeaveDate(e.target.value);
                setOverBalance(null);
              }}
            />
          </FormField>
          <FormField id="ltype" label="Type" required>
            <Select
              value={leaveType}
              onValueChange={(v) => {
                setLeaveType(v);
                setOverBalance(null);
              }}
            >
              <SelectTrigger id="ltype" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {types.map((t) => (
                  <SelectItem key={t.code} value={t.code}>
                    {t.label} {!t.paid && "(unpaid)"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">How much</legend>
            <RadioGroup value={portion} onValueChange={(v) => setPortion(v as "full" | "half")} className="flex gap-4">
              <Label className="flex items-center gap-2 font-normal">
                <RadioGroupItem value="full" /> Full day
              </Label>
              <Label className="flex items-center gap-2 font-normal">
                <RadioGroupItem value="half" /> Half day
              </Label>
            </RadioGroup>
          </fieldset>
          <FormField id="lreason" label="Reason" required error={errors.reason}>
            <Textarea id="lreason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormField>
          {overBalance && (
            <p
              role="alert"
              className="rounded-xl border border-status-unverified/30 bg-status-unverified-soft p-3 text-sm"
            >
              {overBalance} Record it anyway? It will show as a warning on the payroll run.
            </p>
          )}
          {errors.form && (
            <p role="alert" className="text-sm text-status-flagged">
              {errors.form}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <SubmitButton type="submit" pending={pending}>
              {overBalance ? "Record over balance" : "Record leave"}
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CreditDialog({
  person,
  year,
  types,
  silDaysPerYear,
  onClose,
  onDone,
}: {
  person: Person;
  year: number;
  types: LeaveType[];
  silDaysPerYear: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const [leaveType, setLeaveType] = useState(types[0]?.code ?? "");
  const current = person.balances.find((b) => b.type === leaveType)?.credit;
  const [days, setDays] = useState(String(current ?? (leaveType === "sil" ? silDaysPerYear : 0)));
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) return setErrors({ reason: "A reason is required." });
    setPending(true);
    try {
      await api("/api/leave/credits", {
        body: { userId: person.id, year, leaveType, days: Number(days), reason: reason.trim() },
      });
      toast.success("Credits saved.");
      onClose();
      onDone();
    } catch (err) {
      setErrors(
        err instanceof ApiError ? { ...err.fieldErrors(), form: err.message } : { form: "Something went wrong." },
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form noValidate onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>
              {person.name}&apos;s leave credits for {year}
            </DialogTitle>
            <DialogDescription>
              Days available for the whole year. Changes are recorded with your reason.
            </DialogDescription>
          </DialogHeader>
          <FormField id="ctype" label="Leave type" required>
            <Select
              value={leaveType}
              onValueChange={(v) => {
                setLeaveType(v);
                const c = person.balances.find((b) => b.type === v)?.credit;
                setDays(String(c ?? (v === "sil" ? silDaysPerYear : 0)));
              }}
            >
              <SelectTrigger id="ctype" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {types.map((t) => (
                  <SelectItem key={t.code} value={t.code}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField id="cdays" label="Days" required error={errors.days} hint="Whole or half days.">
            <Input
              id="cdays"
              type="number"
              min={0}
              max={365}
              step={0.5}
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          </FormField>
          <FormField id="creason" label="Reason" required error={errors.reason}>
            <Textarea id="creason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormField>
          {errors.form && (
            <p role="alert" className="text-sm text-status-flagged">
              {errors.form}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <SubmitButton type="submit" pending={pending}>
              Save credits
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
