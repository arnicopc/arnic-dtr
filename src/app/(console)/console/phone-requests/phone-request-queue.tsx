"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PhonePanel } from "@/components/phone-panel";
import { DataTable, type DataColumn } from "@/components/data-table";
import { ConfirmDialog } from "@/components/feedback";
import { TimeDisplay } from "@/components/time";
import { api } from "@/lib/api-client";

type Row = {
  id: string;
  userId: string;
  employeeName: string;
  username: string | null;
  requestedPhone: string;
  currentPhone: string | null;
  currentSince: string | null;
  requestedAt: string;
  reason: string | null;
  isOwn: boolean;
};

export function PhoneRequestQueue({ rows }: { rows: Row[] }) {
  const router = useRouter();
  const [deciding, setDeciding] = useState<{ row: Row; decision: "approve" | "reject" } | null>(null);

  const columns: DataColumn<Row>[] = [
    {
      id: "employee",
      header: "Employee",
      cell: (r) => (
        <span>
          <span className="font-medium">{r.employeeName}</span>
          {r.username && <span className="block text-xs text-muted-foreground">{r.username}</span>}
        </span>
      ),
      sortValue: (r) => r.employeeName,
      searchText: (r) => `${r.employeeName} ${r.username ?? ""}`,
    },
    {
      id: "phones",
      header: "Phones",
      cell: (r) => (
        <span className="text-sm">
          New: {r.requestedPhone}
          <span className="block text-xs text-muted-foreground">
            {r.currentPhone ? (
              <>
                Current: {r.currentPhone}
                {r.currentSince && (
                  <>
                    , since <TimeDisplay value={r.currentSince} format="date" />
                  </>
                )}
              </>
            ) : (
              "No registered phone"
            )}
          </span>
        </span>
      ),
    },
    {
      id: "requested",
      header: "Requested",
      cell: (r) => <TimeDisplay value={r.requestedAt} format="datetime" className="tabular" />,
      sortValue: (r) => r.requestedAt,
    },
    {
      id: "reason",
      header: "Reason",
      cell: (r) => (
        <span className="text-sm">{r.reason ?? <span className="text-muted-foreground">None given</span>}</span>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      hideLabelOnCard: true,
      className: "text-right",
      cell: (r) =>
        r.isOwn ? (
          <span className="text-xs text-muted-foreground">Your own request</span>
        ) : (
          <span className="flex justify-end gap-1">
            <Button size="sm" onClick={() => setDeciding({ row: r, decision: "approve" })}>
              Approve
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDeciding({ row: r, decision: "reject" })}>
              Reject
            </Button>
          </span>
        ),
    },
  ];

  const approve = deciding?.decision === "approve";
  return (
    <>
      <ViewSwitch />
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.id}
        searchPlaceholder="Search employee"
        emptyTitle="Nothing waiting"
        emptyDescription="Requests appear here when an employee asks to use a new phone."
        initialSort={{ id: "requested", desc: false }}
      />
      <ConfirmDialog
        open={!!deciding}
        onOpenChange={(o) => !o && setDeciding(null)}
        title={`${approve ? "Approve" : "Reject"} ${deciding?.row.employeeName ?? ""}'s new phone?`}
        consequence={
          approve
            ? `${deciding?.row.requestedPhone ?? "The new phone"} becomes their registered phone. Attendance from their old phone will be flagged.`
            : "Their registered phone stays the same. Attendance from the new phone will keep being flagged."
        }
        confirmLabel={approve ? "Approve" : "Reject"}
        destructive={!approve}
        requireReason={!approve}
        onConfirm={async (reason) => {
          await api(`/api/manager/phone-requests/${deciding!.row.id}/decide`, {
            body: { decision: deciding!.decision, reason: reason || undefined },
          });
          toast.success(approve ? "Phone approved." : "Request rejected.");
          setDeciding(null);
          router.refresh();
        }}
      />
    </>
  );
}

function ViewSwitch() {
  const pathname = usePathname();
  const view = useSearchParams().get("view") === "phones" ? "phones" : "requests";
  return (
    <nav aria-label="Phone views" className="inline-flex w-fit rounded-lg bg-muted p-1">
      {(
        [
          ["requests", "Waiting", pathname],
          ["phones", "Registered phones", `${pathname}?view=phones`],
        ] as const
      ).map(([value, label, href]) => (
        <Link
          key={value}
          href={href}
          aria-current={view === value ? "page" : undefined}
          className={
            "rounded-md px-3 py-1.5 text-sm font-medium " +
            (view === value ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")
          }
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

type PhoneRow = {
  userId: string;
  name: string;
  username: string | null;
  phone: string | null;
  registeredAt: string | null;
  source: "first_use" | "approved_request" | null;
  hasPendingRequest: boolean;
  isSelf: boolean;
};

export function RegisteredPhones({ rows }: { rows: PhoneRow[] }) {
  const router = useRouter();
  const [open, setOpen] = useState<PhoneRow | null>(null);
  const columns: DataColumn<PhoneRow>[] = [
    {
      id: "employee",
      header: "Employee",
      cell: (r) => (
        <span>
          <span className="font-medium">{r.name}</span>
          {r.username && <span className="block text-xs text-muted-foreground">{r.username}</span>}
        </span>
      ),
      sortValue: (r) => r.name,
      searchText: (r) => `${r.name} ${r.username ?? ""} ${r.phone ?? ""}`,
    },
    {
      id: "phone",
      header: "Registered phone",
      cell: (r) =>
        r.phone ? (
          <span className="text-sm">
            {r.phone}
            <span className="block text-xs text-muted-foreground">
              Since <TimeDisplay value={r.registeredAt!} format="date" />
              {r.hasPendingRequest && " · new phone waiting"}
            </span>
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">None yet{r.hasPendingRequest && " · new phone waiting"}</span>
        ),
      sortValue: (r) => r.phone ?? "",
    },
    {
      id: "actions",
      header: "Actions",
      hideLabelOnCard: true,
      className: "text-right",
      cell: (r) => (
        <Button size="sm" variant="outline" onClick={() => setOpen(r)}>
          Details
        </Button>
      ),
    },
  ];
  return (
    <>
      <ViewSwitch />
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.userId}
        searchPlaceholder="Search employee or phone"
        emptyTitle="No employees"
        emptyDescription="Employees based at your workplaces appear here."
        initialSort={{ id: "employee", desc: false }}
      />
      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="overflow-y-auto">
          {open && (
            <>
              <SheetHeader>
                <SheetTitle>{open.name}</SheetTitle>
                <SheetDescription>Registered phone and history</SheetDescription>
              </SheetHeader>
              <div className="px-4 pb-6">
                <PhonePanel userId={open.userId} name={open.name} onChanged={() => router.refresh()} />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
