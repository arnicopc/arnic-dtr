"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { DataTable, type DataColumn } from "@/components/data-table";
import { ViewOnlyNotice } from "@/components/states";
import { inScope, isEmptyScope, type ClientScope } from "@/lib/scope";
import { ConfirmDialog } from "@/components/feedback";
import { StatusBadge, type StatusKey } from "@/components/status-badge";
import { TimeDisplay } from "@/components/time";
import { api } from "@/lib/api-client";

type Row = {
  id: string;
  kind: "add_missing" | "void" | "change_time";
  status: string;
  reason: string;
  decisionReason: string | null;
  requestedType: string | null;
  requestedAt: string | null;
  submittedAt: string;
  employeeName: string;
  employeeNo: string | null;
  workplaceId: string;
  workplaceName: string;
  timezone: string;
  target: { type: string; at: string } | null;
  isSelf: boolean;
};

const KIND_LABEL = { add_missing: "Add missing entry", void: "Remove entry", change_time: "Change time" } as const;
const typeLabel = (t: string | null) => (t === "clock_in" ? "Clock-in" : t === "clock_out" ? "Clock-out" : "Entry");

function Change({ row }: { row: Row }) {
  if (row.kind === "add_missing") {
    return (
      <span>
        Add {typeLabel(row.requestedType).toLowerCase()} at{" "}
        <TimeDisplay value={row.requestedAt!} timeZone={row.timezone} format="datetime" />
      </span>
    );
  }
  if (row.kind === "void") {
    return (
      <span>
        Remove {typeLabel(row.target?.type ?? null).toLowerCase()} at{" "}
        <TimeDisplay value={row.target!.at} timeZone={row.timezone} format="datetime" />
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {typeLabel(row.target?.type ?? null)}{" "}
      <TimeDisplay value={row.target!.at} timeZone={row.timezone} format="datetime" />
      <ArrowRight aria-label="to" className="size-3.5" />
      <TimeDisplay value={row.requestedAt!} timeZone={row.timezone} format="datetime" className="font-semibold" />
    </span>
  );
}

export function CorrectionsView({
  rows,
  status,
  decideScope,
}: {
  rows: Row[];
  status: string;
  decideScope: ClientScope;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [selected, setSelected] = useState<Row | null>(null);
  const [action, setAction] = useState<"approve" | "reject" | null>(null);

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
      searchText: (r) => `${r.employeeName} ${r.employeeNo ?? ""} ${r.workplaceName}`,
    },
    { id: "kind", header: "Request", cell: (r) => KIND_LABEL[r.kind], sortValue: (r) => r.kind },
    { id: "change", header: "Change", cell: (r) => <Change row={r} /> },
    {
      id: "status",
      header: "Status",
      cell: (r) => <StatusBadge status={r.status as StatusKey} />,
      sortValue: (r) => r.status,
    },
    {
      id: "submitted",
      header: "Submitted",
      cell: (r) => (
        <TimeDisplay value={r.submittedAt} timeZone={r.timezone} format="datetime" className="text-muted-foreground" />
      ),
      sortValue: (r) => new Date(r.submittedAt),
    },
  ];

  return (
    <>
      {isEmptyScope(decideScope) && <ViewOnlyNotice className="mb-4" />}
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.id}
        onRowClick={setSelected}
        searchPlaceholder="Search employee or workplace"
        emptyTitle={status === "pending" ? "No pending requests" : "No requests"}
        initialSort={{ id: "submitted", desc: false }}
        toolbar={
          <Select
            value={status}
            onValueChange={(v) => router.push(v === "pending" ? pathname : `${pathname}?status=${v}`)}
          >
            <SelectTrigger className="w-36" aria-label="Status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {["pending", "approved", "rejected", "withdrawn", "all"].map((s) => (
                <SelectItem key={s} value={s}>
                  {s[0].toUpperCase() + s.slice(1)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>{KIND_LABEL[selected.kind]}</SheetTitle>
                <SheetDescription>
                  {selected.employeeName} · {selected.workplaceName}
                </SheetDescription>
              </SheetHeader>
              <div className="grid gap-4 px-4 pb-6 text-sm">
                <div className="rounded-xl bg-muted p-3">
                  <Change row={selected} />
                </div>
                <div>
                  <p className="text-muted-foreground">Employee&apos;s reason</p>
                  <p className="mt-1">{selected.reason}</p>
                </div>
                {selected.decisionReason && (
                  <div>
                    <p className="text-muted-foreground">Decision</p>
                    <p className="mt-1">{selected.decisionReason}</p>
                  </div>
                )}
                {selected.status === "pending" &&
                  inScope(decideScope, selected.workplaceId) &&
                  (selected.isSelf ? (
                    <p className="rounded-lg bg-muted p-3">Another manager must decide your own request.</p>
                  ) : (
                    <div className="flex gap-2">
                      <Button onClick={() => setAction("approve")}>Approve</Button>
                      <Button variant="outline" onClick={() => setAction("reject")}>
                        Reject
                      </Button>
                    </div>
                  ))}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
      <ConfirmDialog
        open={!!action}
        onOpenChange={(o) => !o && setAction(null)}
        title={action === "approve" ? "Approve this correction?" : "Reject this correction?"}
        consequence={
          action === "approve"
            ? "New records are added and linked to this request. The original entry stays in the history, marked as voided where replaced."
            : "Nothing changes in the attendance record. The employee sees your reason."
        }
        confirmLabel={action === "approve" ? "Approve" : "Reject"}
        destructive={action === "reject"}
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/manager/corrections/${selected!.id}/decide`, { body: { decision: action, reason } });
          toast.success(action === "approve" ? "Correction approved." : "Correction rejected.");
          setSelected(null);
          router.refresh();
        }}
      />
    </>
  );
}
