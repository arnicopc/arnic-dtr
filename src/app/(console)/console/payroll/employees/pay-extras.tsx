"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { StatusBadge, type StatusKey } from "@/components/status-badge";
import { dateLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";
import { peso } from "@/lib/gov-ids";

type Extras = {
  openPeriods: { startsOn: string; endsOn: string; payDate: string }[];
  canManageDeductions: boolean;
  canManageAdjustments: boolean;
  deductions: {
    id: string;
    kindLabel: string;
    description: string;
    principalCentavos: number;
    perPeriodCentavos: number;
    balanceCentavos: number;
    startsOn: string;
    status: "active" | "paused" | "completed" | "cancelled";
    statusReason: string | null;
  }[];
  adjustments: {
    id: string;
    periodStartsOn: string;
    direction: "earning" | "deduction";
    taxable: boolean;
    description: string;
    amountCentavos: number;
    status: string;
    retro: boolean;
    reason: string | null;
  }[];
};

const md = (d: string) => dateLabel(d, { month: "short", day: "numeric" });
const STATUS: Record<string, { key: StatusKey; label: string }> = {
  active: { key: "verified", label: "Active" },
  paused: { key: "pending", label: "Paused" },
  completed: { key: "approved", label: "Paid in full" },
  cancelled: { key: "voided", label: "Cancelled" },
  accepted: { key: "approved", label: "To be paid" },
  proposed: { key: "pending", label: "Proposed" },
  dismissed: { key: "dismissed", label: "Dismissed" },
};

/** Loans, deductions and adjustments for one employee, inside the pay-record sheet. */
export function PayExtras({ userId }: { userId: string }) {
  const [data, setData] = useState<Extras | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<"deduction" | "adjustment" | null>(null);
  const [changing, setChanging] = useState<{
    id: string;
    status: "active" | "paused" | "cancelled";
    label: string;
  } | null>(null);
  const [cancelAdj, setCancelAdj] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<Extras>(`/api/payroll/employees/${userId}/extras`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load deductions.");
    }
  }, [userId]);
  useEffect(() => {
    let live = true;
    api<Extras>(`/api/payroll/employees/${userId}/extras`)
      .then((d) => live && setData(d))
      .catch((err) => live && setError(err instanceof ApiError ? err.message : "Couldn't load deductions."));
    return () => {
      live = false;
    };
  }, [userId]);

  if (error) return <p className="text-sm text-status-flagged">{error}</p>;
  if (!data) return <Skeleton className="h-24 w-full rounded-xl" />;

  return (
    <>
      <section className="grid gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Loans and deductions</h3>
          {data.canManageDeductions && (
            <Button size="sm" variant="outline" onClick={() => setAdding("deduction")}>
              <Plus /> Add
            </Button>
          )}
        </div>
        {data.deductions.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {data.deductions.map((d) => (
              <li key={d.id} className="grid gap-1 px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">
                    {d.description} <span className="font-normal text-muted-foreground">· {d.kindLabel}</span>
                  </span>
                  <StatusBadge status={STATUS[d.status].key} label={STATUS[d.status].label} />
                </div>
                <span className="text-muted-foreground tabular">
                  {peso(d.perPeriodCentavos)} a payroll from {md(d.startsOn)} · balance {peso(d.balanceCentavos)} of{" "}
                  {peso(d.principalCentavos)}
                  {d.statusReason && ` · ${d.statusReason}`}
                </span>
                {data.canManageDeductions && (d.status === "active" || d.status === "paused") && (
                  <span className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setChanging({
                          id: d.id,
                          status: d.status === "active" ? "paused" : "active",
                          label: d.description,
                        })
                      }
                    >
                      {d.status === "active" ? "Pause" : "Resume"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setChanging({ id: d.id, status: "cancelled", label: d.description })}
                    >
                      Cancel
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="grid gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Adjustments and allowances</h3>
          {data.canManageAdjustments && data.openPeriods.length > 0 && (
            <Button size="sm" variant="outline" onClick={() => setAdding("adjustment")}>
              <Plus /> Add
            </Button>
          )}
        </div>
        {data.adjustments.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {data.adjustments.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-2 px-3 py-2 text-sm">
                <span>
                  <span className="font-medium">{a.description}</span>
                  <span className="block text-muted-foreground tabular">
                    {a.direction === "earning" ? "Pay" : "Deduct"} {peso(a.amountCentavos)} in the{" "}
                    {md(a.periodStartsOn)} payroll · {a.taxable ? "taxable" : "not taxable"}
                    {a.retro && " · late change"}
                  </span>
                </span>
                <span className="flex items-center gap-1">
                  <StatusBadge
                    status={(STATUS[a.status] ?? STATUS.cancelled).key}
                    label={(STATUS[a.status] ?? STATUS.cancelled).label}
                  />
                  {data.canManageAdjustments &&
                    a.status === "accepted" &&
                    !a.retro &&
                    data.openPeriods.some((p) => p.startsOn === a.periodStartsOn) && (
                      <Button size="sm" variant="ghost" onClick={() => setCancelAdj(a.id)}>
                        Cancel
                      </Button>
                    )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {adding === "deduction" && <DeductionDialog userId={userId} onClose={() => setAdding(null)} onDone={load} />}
      {adding === "adjustment" && (
        <AdjustmentDialog userId={userId} periods={data.openPeriods} onClose={() => setAdding(null)} onDone={load} />
      )}
      <ConfirmDialog
        open={!!changing}
        onOpenChange={(o) => !o && setChanging(null)}
        title={`${changing?.status === "paused" ? "Pause" : changing?.status === "active" ? "Resume" : "Cancel"} ${changing?.label ?? ""}?`}
        consequence={
          changing?.status === "cancelled"
            ? "No more amounts are deducted. What was already deducted stays on past payslips."
            : changing?.status === "paused"
              ? "Nothing is deducted until it's resumed."
              : "Deductions start again from the next payroll."
        }
        confirmLabel={
          changing?.status === "paused" ? "Pause" : changing?.status === "active" ? "Resume" : "Cancel deduction"
        }
        destructive={changing?.status === "cancelled"}
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/payroll/deductions/${changing!.id}/status`, { body: { status: changing!.status, reason } });
          toast.success("Deduction updated.");
          await load();
        }}
      />
      <ConfirmDialog
        open={!!cancelAdj}
        onOpenChange={(o) => !o && setCancelAdj(null)}
        title="Cancel this adjustment?"
        consequence="It won't be paid or deducted. Compute the payroll again if it was already computed."
        confirmLabel="Cancel adjustment"
        destructive
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/payroll/adjustments/${cancelAdj}/decide`, { body: { decision: "cancel", reason } });
          toast.success("Adjustment cancelled.");
          await load();
        }}
      />
    </>
  );
}

function useSend(onClose: () => void, onDone: () => Promise<void> | void) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  async function send(url: string, body: unknown, success: string) {
    setPending(true);
    try {
      await api(url, { body });
      toast.success(success);
      onClose();
      await onDone();
    } catch (err) {
      setErrors(
        err instanceof ApiError ? { ...err.fieldErrors(), form: err.message } : { form: "Something went wrong." },
      );
    } finally {
      setPending(false);
    }
  }
  return { errors, setErrors, pending, send };
}

function DeductionDialog({
  userId,
  onClose,
  onDone,
}: {
  userId: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [kind, setKind] = useState<"sss_loan" | "pagibig_loan" | "cash_advance" | "other">("cash_advance");
  const [description, setDescription] = useState("");
  const [principal, setPrincipal] = useState("");
  const [perPeriod, setPerPeriod] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [reason, setReason] = useState("");
  const { errors, setErrors, pending, send } = useSend(onClose, onDone);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const local: Record<string, string> = {};
            if (description.trim().length < 2) local.description = "Describe the deduction.";
            if (!principal) local.principal = "Enter the total.";
            if (!perPeriod) local.perPeriod = "Enter the amount per payroll.";
            if (!startsOn) local.startsOn = "Choose the first pay date.";
            if (reason.trim().length < 3) local.reason = "A reason is required.";
            setErrors(local);
            if (Object.keys(local).length) return;
            send(
              `/api/payroll/employees/${userId}/deductions`,
              { kind, description: description.trim(), principal, perPeriod, startsOn, reason: reason.trim() },
              "Deduction added.",
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Add a loan or deduction</DialogTitle>
            <DialogDescription>
              Deducted each regular payroll until the total is paid. 13th-month pay isn&apos;t touched.
            </DialogDescription>
          </DialogHeader>
          <FormField id="dkind" label="Type" required>
            <Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
              <SelectTrigger id="dkind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="sss_loan">SSS salary loan</SelectItem>
                <SelectItem value="pagibig_loan">Pag-IBIG loan</SelectItem>
                <SelectItem value="cash_advance">Cash advance</SelectItem>
                <SelectItem value="other">Other deduction</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField id="ddesc" label="Description" required error={errors.description}>
            <Input
              id="ddesc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Cash advance, October"
            />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="dtotal" label="Total (₱)" required error={errors.principal}>
              <Input id="dtotal" inputMode="decimal" value={principal} onChange={(e) => setPrincipal(e.target.value)} />
            </FormField>
            <FormField id="dper" label="Per payroll (₱)" required error={errors.perPeriod}>
              <Input id="dper" inputMode="decimal" value={perPeriod} onChange={(e) => setPerPeriod(e.target.value)} />
            </FormField>
          </div>
          <FormField id="dstart" label="First pay date" required error={errors.startsOn}>
            <Input id="dstart" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </FormField>
          <FormField id="dreason" label="Reason" required error={errors.reason}>
            <Textarea id="dreason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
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
              Add deduction
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AdjustmentDialog({
  userId,
  periods,
  onClose,
  onDone,
}: {
  userId: string;
  periods: Extras["openPeriods"];
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [periodStartsOn, setPeriod] = useState(periods[0]?.startsOn ?? "");
  const [direction, setDirection] = useState<"earning" | "deduction">("earning");
  const [taxable, setTaxable] = useState(true);
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const { errors, setErrors, pending, send } = useSend(onClose, onDone);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const local: Record<string, string> = {};
            if (description.trim().length < 2) local.description = "Describe the adjustment.";
            if (!amount) local.amount = "Enter the amount.";
            if (reason.trim().length < 3) local.reason = "A reason is required.";
            setErrors(local);
            if (Object.keys(local).length) return;
            send(
              `/api/payroll/employees/${userId}/adjustments`,
              { periodStartsOn, direction, taxable, description: description.trim(), amount, reason: reason.trim() },
              "Adjustment added. Compute that payroll again if it was already computed.",
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Add an adjustment</DialogTitle>
            <DialogDescription>
              A one-off amount paid or deducted in one payroll, such as an allowance or a correction.
            </DialogDescription>
          </DialogHeader>
          <FormField id="aperiod" label="Payroll" required>
            <Select value={periodStartsOn} onValueChange={setPeriod}>
              <SelectTrigger id="aperiod" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {periods.map((p) => (
                  <SelectItem key={p.startsOn} value={p.startsOn}>
                    {md(p.startsOn)} – {md(p.endsOn)} (paid {md(p.payDate)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField id="adir" label="Pay or deduct" required>
            <Select value={direction} onValueChange={(v) => setDirection(v as typeof direction)}>
              <SelectTrigger id="adir" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="earning">Pay (earning)</SelectItem>
                <SelectItem value="deduction">Deduct</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField id="adesc" label="Description on the payslip" required error={errors.description}>
            <Input
              id="adesc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Rice allowance"
            />
          </FormField>
          <FormField id="aamount" label="Amount (₱)" required error={errors.amount}>
            <Input id="aamount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </FormField>
          <Label className="flex items-start gap-2 font-normal">
            <Checkbox checked={taxable} onCheckedChange={(c) => setTaxable(c === true)} className="mt-0.5" />
            <span>
              Taxable
              <span className="block text-xs text-muted-foreground">
                Untick for non-taxable allowances such as de minimis benefits.
              </span>
            </span>
          </Label>
          <FormField id="areason" label="Reason" required error={errors.reason}>
            <Textarea id="areason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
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
              Add adjustment
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
