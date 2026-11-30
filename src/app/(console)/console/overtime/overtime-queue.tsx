"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { DataTable, type DataColumn } from "@/components/data-table";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { StatusBadge, type StatusKey } from "@/components/status-badge";
import { TimeDisplay } from "@/components/time";
import { dateLabel, minutesLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";
import { inScope, type ClientScope } from "@/lib/scope";
import { DEFAULT_TZ, zonedWallTimeToUtc } from "@/lib/time";

type Row = {
  id: string;
  userId: string;
  employeeName: string;
  workplaceId: string;
  workplaceName: string;
  timezone: string;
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

export function OvertimeQueue({
  status,
  rows,
  decideScope,
  currentUserId,
  today,
  team,
}: {
  status: "pending" | "decided";
  rows: Row[];
  decideScope: ClientScope;
  currentUserId: string;
  today: string;
  team: { id: string; name: string; username: string | null }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [deciding, setDeciding] = useState<{ row: Row; decision: "approve" | "reject" } | null>(null);
  const [filing, setFiling] = useState(false);
  const canDecide = (r: Row) => r.userId !== currentUserId && inScope(decideScope, r.workplaceId);

  const columns: DataColumn<Row>[] = [
    {
      id: "employee",
      header: "Employee",
      cell: (r) => (
        <span>
          <span className="font-medium">{r.employeeName}</span>
          <span className="block text-xs text-muted-foreground">{r.workplaceName}</span>
        </span>
      ),
      sortValue: (r) => r.employeeName,
      searchText: (r) => `${r.employeeName} ${r.workplaceName}`,
    },
    {
      id: "when",
      header: "When",
      cell: (r) => (
        <span className="tabular">
          {dateLabel(r.workDate)}
          <span className="block text-xs text-muted-foreground">
            <TimeDisplay value={r.startsAt} timeZone={r.timezone} /> –{" "}
            <TimeDisplay value={r.endsAt} timeZone={r.timezone} /> · {minutesLabel(r.minutes)}
          </span>
        </span>
      ),
      sortValue: (r) => r.startsAt,
    },
    {
      id: "reason",
      header: "Reason",
      cell: (r) => (
        <span className="text-sm">
          {r.reason}
          {r.filedByOther && <span className="block text-xs text-muted-foreground">Filed by {r.filerName}</span>}
          {r.decisionReason && (
            <span className="block text-xs text-muted-foreground">
              {r.deciderName}: {r.decisionReason}
            </span>
          )}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (r) => <StatusBadge status={r.status as StatusKey} />,
      sortValue: (r) => r.status,
    },
    {
      id: "actions",
      header: "Actions",
      hideLabelOnCard: true,
      className: "text-right",
      cell: (r) =>
        r.status === "pending" && canDecide(r) ? (
          <span className="flex justify-end gap-1">
            <Button size="sm" onClick={() => setDeciding({ row: r, decision: "approve" })}>
              Approve
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDeciding({ row: r, decision: "reject" })}>
              Reject
            </Button>
          </span>
        ) : r.status === "pending" && r.userId === currentUserId ? (
          <span className="text-xs text-muted-foreground">Your own request</span>
        ) : null,
    },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav aria-label="Requests" className="inline-flex rounded-lg bg-muted p-1">
          {(
            [
              ["pending", "Waiting", pathname],
              ["decided", "Decided", `${pathname}?status=decided`],
            ] as const
          ).map(([value, label, href]) => (
            <Link
              key={value}
              href={href}
              aria-current={status === value ? "page" : undefined}
              className="rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground aria-[current=page]:bg-background aria-[current=page]:text-foreground aria-[current=page]:shadow-sm"
            >
              {label}
            </Link>
          ))}
        </nav>
        {team.length > 0 && (
          <Button variant="outline" onClick={() => setFiling(true)}>
            <Plus /> File for an employee
          </Button>
        )}
      </div>
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.id}
        searchPlaceholder="Search employee or workplace"
        emptyTitle={status === "pending" ? "Nothing waiting" : "No decided requests"}
        initialSort={{ id: "when", desc: status === "decided" }}
      />
      <ConfirmDialog
        open={!!deciding}
        onOpenChange={(o) => !o && setDeciding(null)}
        title={`${deciding?.decision === "approve" ? "Approve" : "Reject"} ${deciding?.row.employeeName ?? ""}'s overtime?`}
        consequence={
          deciding?.decision === "approve"
            ? "Time they actually work inside this range will be paid at the overtime or rest-day rate."
            : "Time they work in this range won't be paid as overtime."
        }
        confirmLabel={deciding?.decision === "approve" ? "Approve" : "Reject"}
        destructive={deciding?.decision === "reject"}
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/manager/overtime/${deciding!.row.id}/decide`, {
            body: { decision: deciding!.decision, reason },
          });
          toast.success(deciding!.decision === "approve" ? "Overtime approved." : "Overtime rejected.");
          router.refresh();
        }}
      />
      {filing && (
        <FileDialog team={team} today={today} onClose={() => setFiling(false)} onDone={() => router.refresh()} />
      )}
    </>
  );
}

function FileDialog({
  team,
  today,
  onClose,
  onDone,
}: {
  team: { id: string; name: string; username: string | null }[];
  today: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [userId, setUserId] = useState("");
  const [workDate, setWorkDate] = useState(today);
  const [start, setStart] = useState("17:00");
  const [end, setEnd] = useState("19:00");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!userId) local.userId = "Choose the employee.";
    if (reason.trim().length < 3) local.reason = "A reason is required.";
    setErrors(local);
    if (Object.keys(local).length) return;
    const startsAt = zonedWallTimeToUtc(`${workDate}T${start}`, DEFAULT_TZ);
    const endDate =
      end <= start
        ? new Date(new Date(`${workDate}T12:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10)
        : workDate;
    const endsAt = zonedWallTimeToUtc(`${endDate}T${end}`, DEFAULT_TZ);
    setPending(true);
    try {
      await api("/api/overtime", {
        body: {
          userId,
          workDate,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          reason: reason.trim(),
        },
      });
      toast.success("Request filed. It still needs a decision.");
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
            <DialogTitle>File overtime for an employee</DialogTitle>
            <DialogDescription>For when you ask someone to stay. It still needs to be approved.</DialogDescription>
          </DialogHeader>
          <FormField id="who" label="Employee" required error={errors.userId}>
            <Select value={userId} onValueChange={setUserId}>
              <SelectTrigger id="who" className="w-full" aria-invalid={!!errors.userId}>
                <SelectValue placeholder="Choose an employee" />
              </SelectTrigger>
              <SelectContent>
                {team.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name} <span className="text-muted-foreground">({p.username})</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField id="fdate" label="Work date" required>
            <Input id="fdate" type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField id="fstart" label="From" required>
              <Input id="fstart" type="time" value={start} onChange={(e) => setStart(e.target.value)} />
            </FormField>
            <FormField id="fend" label="Until" required>
              <Input id="fend" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
            </FormField>
          </div>
          <FormField id="freason" label="Reason" required error={errors.reason}>
            <Textarea id="freason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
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
              File request
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
