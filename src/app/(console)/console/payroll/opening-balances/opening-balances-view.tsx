"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { DataTable, type DataColumn } from "@/components/data-table";
import { SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { StatusBadge } from "@/components/status-badge";
import { dateLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";
import { peso } from "@/lib/gov-ids";

type Field = { key: string; label: string };
type Row = {
  userId: string;
  employeeCode: string;
  fullName: string;
  isSelf: boolean;
  versions: number;
  current: { throughDate: string; reason: string; enteredAt: string; amounts: Record<string, number> } | null;
};

const toPesoInput = (c: number) => (c ? (c / 100).toFixed(2) : "");

export function OpeningBalancesView({ year, fields, rows }: { year: number; fields: Field[]; rows: Row[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const [editing, setEditing] = useState<Row | null>(null);
  const amount = (r: Row, key: string) => (r.current ? peso(r.current.amounts[key]) : "–");

  const columns: DataColumn<Row>[] = [
    {
      id: "name",
      header: "Employee",
      cell: (r) => (
        <span>
          <span className="font-medium">{r.fullName}</span>
          <span className="block text-xs text-muted-foreground">{r.employeeCode}</span>
        </span>
      ),
      sortValue: (r) => r.fullName,
      searchText: (r) => `${r.fullName} ${r.employeeCode}`,
    },
    {
      id: "through",
      header: "Up to",
      cell: (r) =>
        r.current ? (
          dateLabel(r.current.throughDate, { month: "short", day: "numeric" })
        ) : (
          <StatusBadge status="pending" label="Not entered" />
        ),
      sortValue: (r) => r.current?.throughDate ?? "",
    },
    {
      id: "gross",
      header: "Gross",
      cell: (r) => <span className="tabular">{amount(r, "grossCentavos")}</span>,
      sortValue: (r) => r.current?.amounts.grossCentavos ?? -1,
    },
    { id: "taxable", header: "Taxable", cell: (r) => <span className="tabular">{amount(r, "taxableCentavos")}</span> },
    {
      id: "tax",
      header: "Tax withheld",
      cell: (r) => <span className="tabular">{amount(r, "taxWithheldCentavos")}</span>,
    },
    {
      id: "basic",
      header: "13th-month basic",
      cell: (r) => <span className="tabular">{amount(r, "basicFor13thCentavos")}</span>,
    },
    {
      id: "actions",
      header: "Actions",
      hideLabelOnCard: true,
      className: "text-right",
      cell: (r) =>
        r.isSelf ? (
          <span className="text-xs text-muted-foreground">Your own record</span>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
            {r.current ? "Correct" : "Enter"}
          </Button>
        ),
    },
  ];

  return (
    <>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.userId}
        searchPlaceholder="Search name or code"
        emptyTitle="No pay records yet"
        emptyDescription="Create pay records or import them first."
        initialSort={{ id: "name", desc: false }}
        pageSize={50}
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
          </div>
        }
      />
      <p className="text-xs text-muted-foreground">
        Entries are never overwritten: a correction is saved as a new entry and the earlier one stays in the history. If
        you go live in the middle of a month, also enter the contributions already deducted that month.
      </p>
      {editing && (
        <EntryDialog
          year={year}
          fields={fields}
          row={editing}
          onClose={() => setEditing(null)}
          onDone={() => router.refresh()}
        />
      )}
    </>
  );
}

function EntryDialog({
  year,
  fields,
  row,
  onClose,
  onDone,
}: {
  year: number;
  fields: Field[];
  row: Row;
  onClose: () => void;
  onDone: () => void;
}) {
  const [throughDate, setThroughDate] = useState(row.current?.throughDate ?? "");
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(fields.map((f) => [f.key, toPesoInput(row.current?.amounts[f.key] ?? 0)])),
  );
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!throughDate) local.throughDate = "Enter the last day the old system covered.";
    if (reason.trim().length < 3) local.reason = "A reason is required.";
    setErrors(local);
    if (Object.keys(local).length) return;
    setPending(true);
    try {
      await api("/api/payroll/opening-balances", {
        body: { userId: row.userId, year, throughDate, amounts: values, reason: reason.trim() },
      });
      toast.success("Totals saved.");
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form noValidate onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>
              {row.fullName}: totals for {year} before go-live
            </DialogTitle>
            <DialogDescription>
              {row.current
                ? `Replacing the entry from ${dateLabel(row.current.enteredAt.slice(0, 10))} (${row.versions} so far). The earlier entry is kept.`
                : "Amounts in pesos, from the old system or the accountant."}
            </DialogDescription>
          </DialogHeader>
          <FormField id="through" label="Covers pay up to" required error={errors.throughDate}>
            <Input
              id="through"
              type="date"
              value={throughDate}
              onChange={(e) => setThroughDate(e.target.value)}
              className="sm:w-56"
            />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((f) => (
              <FormField key={f.key} id={f.key} label={`${f.label} (₱)`} error={errors[`amounts.${f.key}`]}>
                <Input
                  id={f.key}
                  inputMode="decimal"
                  value={values[f.key]}
                  placeholder="0.00"
                  onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                  aria-invalid={!!errors[`amounts.${f.key}`]}
                />
              </FormField>
            ))}
          </div>
          <FormField id="oreason" label="Reason" required error={errors.reason}>
            <Textarea
              id="oreason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Year-to-date report from the old system"
            />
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
              Save totals
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
