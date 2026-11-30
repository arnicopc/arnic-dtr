"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Eye, EyeOff, Plus } from "lucide-react";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { DataTable, type DataColumn } from "@/components/data-table";
import { SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { ErrorState } from "@/components/states";
import { StatusBadge } from "@/components/status-badge";
import { dateLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";
import { GOV_ID_FIELDS, peso, PROTECTED_FIELDS, PROTECTED_LABELS, type ProtectedField } from "@/lib/gov-ids";
import { PayExtras } from "./pay-extras";

type Row = {
  id: string;
  name: string;
  username: string | null;
  active: boolean;
  workplaceName: string | null;
  isSelf: boolean;
  employeeCode: string | null;
  fullName: string | null;
  departmentName: string | null;
  designation: string | null;
  taxStatus: "regular" | "minimum_wage" | null;
  dateHired: string | null;
  dailyRateCentavos: number | null;
  missing: string[];
};
type Department = { id: string; name: string; active: boolean };
type Profile = {
  employeeCode: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  suffix: string | null;
  departmentId: string | null;
  designation: string | null;
  dateHired: string;
  dateSeparated: string | null;
  birthDate: string | null;
  taxStatus: "regular" | "minimum_wage";
  paymentMethod: "cash" | "bank";
  bankName: string | null;
  protected: Record<ProtectedField, string | null>;
};
type Record_ = {
  person: { id: string; name: string; username: string | null; workplaceName: string | null; isSelf: boolean };
  profile: Profile | null;
  rates: { id: string; dailyRateCentavos: number; effectiveFrom: string; reason: string; createdByName: string }[];
};

const TAX_LABEL = { regular: "Regular", minimum_wage: "Minimum wage earner" } as const;

export function PayRecordsView({
  rows,
  departments,
  keysConfigured,
}: {
  rows: Row[];
  departments: Department[];
  keysConfigured: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Row | null>(null);
  const [record, setRecord] = useState<Record_ | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [addingRate, setAddingRate] = useState(false);
  const [managingDepts, setManagingDepts] = useState(false);

  const load = useCallback(async (id: string) => {
    setRecord(null);
    setLoadError(null);
    try {
      setRecord(await api<Record_>(`/api/payroll/employees/${id}`));
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : "Couldn't load this pay record.");
    }
  }, []);

  const refresh = () => {
    router.refresh();
    if (selected) void load(selected.id);
  };

  const columns: DataColumn<Row>[] = [
    {
      id: "name",
      header: "Employee",
      cell: (r) => (
        <span>
          <span className="font-medium">{r.fullName ?? r.name}</span>
          <span className="block text-xs text-muted-foreground">
            {r.username}
            {r.workplaceName && ` · ${r.workplaceName}`}
            {!r.active && " · Inactive"}
          </span>
        </span>
      ),
      sortValue: (r) => r.fullName ?? r.name,
      searchText: (r) =>
        `${r.name} ${r.fullName ?? ""} ${r.username ?? ""} ${r.employeeCode ?? ""} ${r.departmentName ?? ""}`,
    },
    {
      id: "code",
      header: "Code",
      cell: (r) => <span className="tabular">{r.employeeCode ?? "–"}</span>,
      sortValue: (r) => r.employeeCode ?? "",
    },
    {
      id: "role",
      header: "Department",
      cell: (r) => (
        <span>
          {r.departmentName ?? "–"}
          {r.designation && <span className="block text-xs text-muted-foreground">{r.designation}</span>}
        </span>
      ),
      sortValue: (r) => r.departmentName ?? "",
    },
    {
      id: "rate",
      header: "Daily rate",
      cell: (r) => <span className="tabular">{r.dailyRateCentavos === null ? "–" : peso(r.dailyRateCentavos)}</span>,
      sortValue: (r) => r.dailyRateCentavos ?? -1,
    },
    { id: "tax", header: "Tax status", cell: (r) => (r.taxStatus ? TAX_LABEL[r.taxStatus] : "–") },
    {
      id: "ready",
      header: "Ready for payroll",
      cell: (r) =>
        r.missing.length ? (
          <span className="flex flex-wrap gap-1">
            {r.missing.map((m) => (
              <StatusBadge key={m} status="unverified" label={`No ${m.toLowerCase()}`} />
            ))}
          </span>
        ) : (
          <StatusBadge status="verified" label="Ready" />
        ),
      sortValue: (r) => r.missing.length,
    },
  ];

  return (
    <>
      {!keysConfigured && (
        <p
          role="alert"
          className="rounded-xl border border-status-unverified/30 bg-status-unverified-soft px-4 py-3 text-sm"
        >
          <span className="font-semibold">Encryption key not set.</span> Government and bank numbers can&apos;t be saved
          until <code>PAYROLL_DATA_KEYS</code> is configured on the server. Everything else works.
        </p>
      )}
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.id}
        onRowClick={(r) => {
          setSelected(r);
          void load(r.id);
        }}
        searchPlaceholder="Search name, code or department"
        emptyTitle="No employees"
        initialSort={{ id: "ready", desc: true }}
        toolbar={
          <Button variant="outline" onClick={() => setManagingDepts(true)}>
            Departments
          </Button>
        }
      />

      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {selected && (
            <div className="grid gap-5 p-4">
              <SheetHeader className="p-0">
                <SheetTitle>{selected.fullName ?? selected.name}</SheetTitle>
                <SheetDescription>
                  {selected.username}
                  {selected.workplaceName && ` · ${selected.workplaceName}`}
                </SheetDescription>
              </SheetHeader>
              {loadError ? (
                <ErrorState description={loadError} />
              ) : !record ? (
                <Skeleton className="h-64 w-full rounded-xl" />
              ) : (
                <RecordDetail
                  record={record}
                  departments={departments}
                  onEdit={() => setEditing(true)}
                  onAddRate={() => setAddingRate(true)}
                />
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>

      {editing && record && (
        <ProfileDialog
          record={record}
          departments={departments.filter((d) => d.active || d.id === record.profile?.departmentId)}
          onClose={() => setEditing(false)}
          onDone={refresh}
        />
      )}
      {addingRate && record && <RateDialog record={record} onClose={() => setAddingRate(false)} onDone={refresh} />}
      {managingDepts && (
        <DepartmentsDialog
          departments={departments}
          onClose={() => setManagingDepts(false)}
          onDone={() => router.refresh()}
        />
      )}
    </>
  );
}

function RecordDetail({
  record,
  departments,
  onEdit,
  onAddRate,
}: {
  record: Record_;
  departments: Department[];
  onEdit: () => void;
  onAddRate: () => void;
}) {
  const p = record.profile;
  const self = record.person.isSelf;
  const facts: [string, string][] = p
    ? [
        ["Employee code", p.employeeCode],
        ["Department", departments.find((d) => d.id === p.departmentId)?.name ?? "–"],
        ["Designation", p.designation ?? "–"],
        ["Date hired", dateLabel(p.dateHired, { month: "long", day: "numeric", year: "numeric" })],
        [
          "Separated",
          p.dateSeparated ? dateLabel(p.dateSeparated, { month: "long", day: "numeric", year: "numeric" }) : "–",
        ],
        ["Birthday", p.birthDate ? dateLabel(p.birthDate, { month: "long", day: "numeric", year: "numeric" }) : "–"],
        ["Tax status", TAX_LABEL[p.taxStatus]],
        ["Payment", p.paymentMethod === "bank" ? `Bank${p.bankName ? ` (${p.bankName})` : ""}` : "Cash"],
      ]
    : [];
  return (
    <>
      {self && (
        <p role="note" className="rounded-xl border bg-muted px-3 py-2 text-sm">
          This is your own record. Someone else in payroll must change it.
        </p>
      )}
      <section className="grid gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Pay profile</h3>
          {!self && (
            <Button size="sm" variant="outline" onClick={onEdit}>
              {p ? "Edit" : "Create pay profile"}
            </Button>
          )}
        </div>
        {p ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">No pay profile yet.</p>
        )}
      </section>
      {p && (
        <section className="grid gap-2">
          <h3 className="text-sm font-semibold">Government and bank numbers</h3>
          <ul className="divide-y rounded-xl border">
            {PROTECTED_FIELDS.map((f) => (
              <ProtectedRow key={f} userId={record.person.id} field={f} masked={p.protected[f]} />
            ))}
          </ul>
        </section>
      )}
      {p && (
        <section className="grid gap-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Daily rate history</h3>
            {!self && (
              <Button size="sm" variant="outline" onClick={onAddRate}>
                <Plus /> Add rate
              </Button>
            )}
          </div>
          {record.rates.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No rate yet. Payroll can&apos;t pay this person until one is added.
            </p>
          ) : (
            <ul className="divide-y rounded-xl border">
              {record.rates.map((r) => (
                <li key={r.id} className="px-3 py-2 text-sm">
                  <span className="font-semibold tabular">{peso(r.dailyRateCentavos)}</span> a day from{" "}
                  {dateLabel(r.effectiveFrom, { month: "short", day: "numeric", year: "numeric" })}
                  <span className="block text-xs text-muted-foreground">
                    {r.reason} · added by {r.createdByName}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">Rates are never edited. A raise is a new rate from a date.</p>
        </section>
      )}
      {p && <PayExtras userId={record.person.id} />}
    </>
  );
}

function ProtectedRow({ userId, field, masked }: { userId: string; field: ProtectedField; masked: string | null }) {
  const [shown, setShown] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(null), 30_000);
    return () => clearTimeout(t);
  }, [shown]);
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
      <span>
        <span className="block text-xs text-muted-foreground">{PROTECTED_LABELS[field]}</span>
        <span className="font-medium tabular">{shown ?? masked ?? "Not on record"}</span>
        {error && (
          <span role="alert" className="block text-xs text-status-flagged">
            {error}
          </span>
        )}
      </span>
      {masked &&
        (shown ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setShown(null)}
            aria-label={`Hide ${PROTECTED_LABELS[field]}`}
          >
            <EyeOff /> Hide
          </Button>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Reveal ${PROTECTED_LABELS[field]}`}
            onClick={async () => {
              try {
                setError(null);
                const res = await api<{ value: string }>(`/api/payroll/employees/${userId}/reveal`, {
                  body: { field },
                });
                setShown(res.value);
              } catch (err) {
                setError(err instanceof ApiError ? err.message : "Couldn't reveal this number.");
              }
            }}
          >
            <Eye /> Reveal
          </Button>
        ))}
    </li>
  );
}

function useForm(onClose: () => void, onDone: () => void) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  async function send(url: string, method: string, body: unknown, success: string) {
    setPending(true);
    try {
      await api(url, { method, body });
      toast.success(success);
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
  return { errors, setErrors, pending, send };
}

function ProfileDialog({
  record,
  departments,
  onClose,
  onDone,
}: {
  record: Record_;
  departments: Department[];
  onClose: () => void;
  onDone: () => void;
}) {
  const p = record.profile;
  const [f, setF] = useState({
    employeeCode: p?.employeeCode ?? record.person.username ?? "",
    firstName: p?.firstName ?? "",
    middleName: p?.middleName ?? "",
    lastName: p?.lastName ?? "",
    suffix: p?.suffix ?? "",
    departmentId: p?.departmentId ?? "none",
    designation: p?.designation ?? "",
    dateHired: p?.dateHired ?? "",
    dateSeparated: p?.dateSeparated ?? "",
    birthDate: p?.birthDate ?? "",
    taxStatus: p?.taxStatus ?? "regular",
    paymentMethod: p?.paymentMethod ?? "cash",
    bankName: p?.bankName ?? "",
  });
  const [numbers, setNumbers] = useState<Record<ProtectedField, string>>({
    sss: "",
    philhealth: "",
    pagibig: "",
    tin: "",
    bank_account: "",
  });
  const [removed, setRemoved] = useState<Set<ProtectedField>>(new Set());
  const [reason, setReason] = useState("");
  const { errors, setErrors, pending, send } = useForm(onClose, onDone);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) return setErrors({ reason: "A reason is required." });
    const protectedValues = Object.fromEntries(
      PROTECTED_FIELDS.map((k) => [k, removed.has(k) ? "" : numbers[k].trim() || undefined]),
    );
    send(
      `/api/payroll/employees/${record.person.id}`,
      "PUT",
      {
        ...f,
        departmentId: f.departmentId === "none" ? null : f.departmentId,
        dateSeparated: f.dateSeparated || null,
        birthDate: f.birthDate || null,
        ...protectedValues,
        reason: reason.trim(),
      },
      "Pay profile saved.",
    );
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form noValidate onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{p ? "Edit pay profile" : "Create pay profile"}</DialogTitle>
            <DialogDescription>{record.person.name}. Changes are recorded with your reason.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField id="code" label="Employee code" required error={errors.employeeCode}>
              <Input id="code" value={f.employeeCode} onChange={set("employeeCode")} />
            </FormField>
            <FormField id="first" label="First name" required error={errors.firstName}>
              <Input id="first" value={f.firstName} onChange={set("firstName")} />
            </FormField>
            <FormField id="middle" label="Middle name">
              <Input id="middle" value={f.middleName} onChange={set("middleName")} />
            </FormField>
            <FormField id="last" label="Last name" required error={errors.lastName}>
              <Input id="last" value={f.lastName} onChange={set("lastName")} />
            </FormField>
            <FormField id="suffix" label="Suffix">
              <Input id="suffix" value={f.suffix} onChange={set("suffix")} placeholder="Jr., III" />
            </FormField>
            <FormField id="designation" label="Designation">
              <Input id="designation" value={f.designation} onChange={set("designation")} />
            </FormField>
            <FormField id="dept" label="Department">
              <Select value={f.departmentId} onValueChange={(v) => setF({ ...f, departmentId: v })}>
                <SelectTrigger id="dept" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {departments.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField id="hired" label="Date hired" required error={errors.dateHired}>
              <Input id="hired" type="date" value={f.dateHired} onChange={set("dateHired")} />
            </FormField>
            <FormField id="separated" label="Date separated" error={errors.dateSeparated}>
              <Input id="separated" type="date" value={f.dateSeparated} onChange={set("dateSeparated")} />
            </FormField>
            <FormField id="birth" label="Birthday">
              <Input id="birth" type="date" value={f.birthDate} onChange={set("birthDate")} />
            </FormField>
            <FormField
              id="tax"
              label="Tax status"
              required
              hint="Minimum wage earners have no tax withheld on statutory pay."
            >
              <Select value={f.taxStatus} onValueChange={(v) => setF({ ...f, taxStatus: v as typeof f.taxStatus })}>
                <SelectTrigger id="tax" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="regular">Regular</SelectItem>
                  <SelectItem value="minimum_wage">Minimum wage earner</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField id="method" label="Payment" required>
              <Select
                value={f.paymentMethod}
                onValueChange={(v) => setF({ ...f, paymentMethod: v as typeof f.paymentMethod })}
              >
                <SelectTrigger id="method" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="bank">Bank</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            {f.paymentMethod === "bank" && (
              <FormField id="bank" label="Bank name" required error={errors.bankName}>
                <Input id="bank" value={f.bankName} onChange={set("bankName")} />
              </FormField>
            )}
          </div>
          <fieldset className="grid gap-3 rounded-xl border p-3">
            <legend className="px-1 text-sm font-semibold">Government and bank numbers</legend>
            <p className="text-xs text-muted-foreground">Leave a field empty to keep what&apos;s on record.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {PROTECTED_FIELDS.filter((k) => k !== "bank_account" || f.paymentMethod === "bank").map((k) => (
                <FormField
                  key={k}
                  id={`n-${k}`}
                  label={PROTECTED_LABELS[k]}
                  error={errors[k]}
                  hint={
                    p?.protected[k]
                      ? `On record: ${p.protected[k]}`
                      : k === "bank_account"
                        ? "6 to 20 digits"
                        : `Format ${GOV_ID_FIELDS[k as keyof typeof GOV_ID_FIELDS].example}`
                  }
                >
                  <div className="flex gap-2">
                    <Input
                      id={`n-${k}`}
                      inputMode="numeric"
                      autoComplete="off"
                      value={numbers[k]}
                      disabled={removed.has(k)}
                      onChange={(e) => setNumbers({ ...numbers, [k]: e.target.value })}
                      aria-invalid={!!errors[k]}
                    />
                    {p?.protected[k] && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          const next = new Set(removed);
                          if (next.has(k)) next.delete(k);
                          else next.add(k);
                          setRemoved(next);
                        }}
                      >
                        {removed.has(k) ? "Keep" : "Remove"}
                      </Button>
                    )}
                  </div>
                </FormField>
              ))}
            </div>
          </fieldset>
          <FormField id="preason" label="Reason" required error={errors.reason}>
            <Textarea id="preason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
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
              Save pay profile
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RateDialog({ record, onClose, onDone }: { record: Record_; onClose: () => void; onDone: () => void }) {
  const [dailyRate, setDailyRate] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [reason, setReason] = useState("");
  const { errors, setErrors, pending, send } = useForm(onClose, onDone);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const local: Record<string, string> = {};
            if (!dailyRate.trim()) local.dailyRate = "Enter the daily rate.";
            if (!effectiveFrom) local.effectiveFrom = "Choose the start date.";
            if (reason.trim().length < 3) local.reason = "A reason is required.";
            setErrors(local);
            if (Object.keys(local).length) return;
            send(
              `/api/payroll/employees/${record.person.id}/rates`,
              "POST",
              { dailyRate, effectiveFrom, reason: reason.trim() },
              "Rate added.",
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Add a daily rate for {record.person.name}</DialogTitle>
            <DialogDescription>
              It applies from the chosen date. If the date is in a period already paid, the difference is paid as an
              adjustment in the next payroll.
            </DialogDescription>
          </DialogHeader>
          <FormField id="rate" label="Daily rate (₱)" required error={errors.dailyRate}>
            <Input
              id="rate"
              inputMode="decimal"
              value={dailyRate}
              onChange={(e) => setDailyRate(e.target.value)}
              placeholder="695.00"
            />
          </FormField>
          <FormField id="from" label="Effective from" required error={errors.effectiveFrom}>
            <Input id="from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          </FormField>
          <FormField id="rreason" label="Reason" required error={errors.reason}>
            <Textarea
              id="rreason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Annual increase"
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
              Add rate
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DepartmentsDialog({
  departments,
  onClose,
  onDone,
}: {
  departments: Department[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function run(fn: () => Promise<unknown>, success: string) {
    setPending(true);
    setError(null);
    try {
      await fn();
      toast.success(success);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setPending(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Departments</DialogTitle>
          <DialogDescription>
            Inactive departments stay on past payslips but can&apos;t be chosen for new records.
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-64 divide-y overflow-y-auto rounded-xl border">
          {departments.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No departments yet.</li>}
          {departments.map((d) => (
            <li key={d.id} className="flex items-center justify-between px-3 py-2 text-sm">
              <span className={d.active ? undefined : "text-muted-foreground"}>
                {d.name} {!d.active && "(inactive)"}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() =>
                  run(
                    () => api(`/api/payroll/departments/${d.id}/active`, { body: { active: !d.active } }),
                    d.active ? "Department deactivated." : "Department reactivated.",
                  )
                }
              >
                {d.active ? "Deactivate" : "Reactivate"}
              </Button>
            </li>
          ))}
        </ul>
        <form
          noValidate
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim().length < 2) return setError("Name the department.");
            run(async () => {
              await api("/api/payroll/departments", { body: { name: name.trim() } });
              setName("");
            }, "Department added.");
          }}
        >
          <FormField id="dname" label="New department" className="flex-1">
            <Input id="dname" value={name} onChange={(e) => setName(e.target.value)} />
          </FormField>
          <SubmitButton type="submit" pending={pending}>
            Add
          </SubmitButton>
        </form>
        {error && (
          <p role="alert" className="text-sm text-status-flagged">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
