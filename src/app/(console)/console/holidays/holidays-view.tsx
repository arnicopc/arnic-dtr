"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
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
import { DataTable, type DataColumn } from "@/components/data-table";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { StatusBadge } from "@/components/status-badge";
import { dateLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";

type Holiday = {
  id: string;
  holidayDate: string;
  name: string;
  kind: "regular" | "special_non_working" | "special_working";
  workplaceId: string | null;
  workplaceName: string | null;
  proclamation: string | null;
  cancelled: boolean;
  cancelReason: string | null;
  canManage: boolean;
};

const KIND_LABEL = {
  regular: "Regular holiday",
  special_non_working: "Special non-working day",
  special_working: "Special working day",
} as const;

const KIND_HELP = {
  regular: "Paid even if not worked (if present the work day before); 200% if worked.",
  special_non_working: "No work, no pay unless company policy says otherwise; 130% if worked.",
  special_working: "An ordinary work day; no premium.",
} as const;

export function HolidaysView({
  year,
  holidays,
  canAddNational,
  workplaces,
}: {
  year: number;
  holidays: Holiday[];
  canAddNational: boolean;
  workplaces: { id: string; name: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState<Holiday | null>(null);
  const canAdd = canAddNational || workplaces.length > 0;

  const columns: DataColumn<Holiday>[] = [
    {
      id: "date",
      header: "Date",
      cell: (h) => (
        <span className={h.cancelled ? "line-through opacity-60" : "font-medium"}>{dateLabel(h.holidayDate)}</span>
      ),
      sortValue: (h) => h.holidayDate,
    },
    {
      id: "name",
      header: "Holiday",
      cell: (h) => (
        <span className={h.cancelled ? "opacity-60" : undefined}>
          {h.name}
          {h.proclamation && <span className="block text-xs text-muted-foreground">{h.proclamation}</span>}
        </span>
      ),
      sortValue: (h) => h.name,
      searchText: (h) => `${h.name} ${h.workplaceName ?? "national"}`,
    },
    { id: "kind", header: "Type", cell: (h) => KIND_LABEL[h.kind], sortValue: (h) => h.kind },
    {
      id: "where",
      header: "Applies to",
      cell: (h) => h.workplaceName ?? "Everyone (national)",
      sortValue: (h) => h.workplaceName ?? "",
    },
    {
      id: "status",
      header: "Status",
      cell: (h) =>
        h.cancelled ? (
          <StatusBadge status="voided" label="Cancelled" />
        ) : (
          <StatusBadge status="holiday" label="On the calendar" />
        ),
    },
    {
      id: "actions",
      header: "Actions",
      hideLabelOnCard: true,
      className: "text-right",
      cell: (h) =>
        h.canManage && !h.cancelled ? (
          <Button size="sm" variant="ghost" onClick={() => setCancelling(h)}>
            Cancel
          </Button>
        ) : null,
    },
  ];

  return (
    <>
      <DataTable
        data={holidays}
        columns={columns}
        getRowId={(h) => h.id}
        searchPlaceholder="Search holiday"
        emptyTitle={`No holidays for ${year}`}
        emptyDescription="Add the year's holidays as they are proclaimed."
        initialSort={{ id: "date", desc: false }}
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
            {canAdd && (
              <Button onClick={() => setAdding(true)}>
                <Plus /> Add holiday
              </Button>
            )}
          </div>
        }
      />
      {adding && (
        <AddHoliday
          year={year}
          canAddNational={canAddNational}
          workplaces={workplaces}
          onClose={() => setAdding(false)}
          onDone={() => router.refresh()}
        />
      )}
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={`Cancel ${cancelling?.name ?? ""}?`}
        consequence="Timesheets for that date are worked out as an ordinary day again. Already-released pay is corrected in the next payroll."
        confirmLabel="Cancel holiday"
        destructive
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/holidays/${cancelling!.id}/cancel`, { body: { reason } });
          toast.success("Holiday cancelled.");
          router.refresh();
        }}
      />
    </>
  );
}

function AddHoliday({
  year,
  canAddNational,
  workplaces,
  onClose,
  onDone,
}: {
  year: number;
  canAddNational: boolean;
  workplaces: { id: string; name: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [holidayDate, setHolidayDate] = useState(`${year}-01-01`);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Holiday["kind"]>("regular");
  const [scope, setScope] = useState(canAddNational ? "national" : (workplaces[0]?.id ?? ""));
  const [proclamation, setProclamation] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) return setErrors({ name: "Name the holiday." });
    setPending(true);
    try {
      await api("/api/holidays", {
        body: {
          holidayDate,
          name: name.trim(),
          kind,
          workplaceId: scope === "national" ? null : scope,
          proclamation: proclamation.trim() || null,
        },
      });
      toast.success("Holiday added.");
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
            <DialogTitle>Add a holiday</DialogTitle>
            <DialogDescription>Use the date and type in the proclamation.</DialogDescription>
          </DialogHeader>
          <FormField id="hdate" label="Date" required error={errors.holidayDate}>
            <Input id="hdate" type="date" value={holidayDate} onChange={(e) => setHolidayDate(e.target.value)} />
          </FormField>
          <FormField id="hname" label="Name" required error={errors.name}>
            <Input id="hname" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Bonifacio Day" />
          </FormField>
          <FormField id="hkind" label="Type" required hint={KIND_HELP[kind]}>
            <Select value={kind} onValueChange={(v) => setKind(v as Holiday["kind"])}>
              <SelectTrigger id="hkind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(KIND_LABEL) as Holiday["kind"][]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {KIND_LABEL[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField id="hscope" label="Applies to" required>
            <Select value={scope} onValueChange={setScope}>
              <SelectTrigger id="hscope" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {canAddNational && <SelectItem value="national">Everyone (national)</SelectItem>}
                {workplaces.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name} only
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField id="hproc" label="Proclamation (optional)">
            <Input
              id="hproc"
              value={proclamation}
              onChange={(e) => setProclamation(e.target.value)}
              placeholder="e.g. Proclamation No. 727"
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
              Add holiday
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
