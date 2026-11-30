"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, CircleAlert, Download, RefreshCw } from "lucide-react";
import { CompareWithOldSystem } from "./compare";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { DataTable, type DataColumn } from "@/components/data-table";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { ErrorState, PageHeader } from "@/components/states";
import { Payslip } from "@/components/payslip";
import { PrintButton } from "@/components/print-button";
import { RunStatusBadge } from "@/components/run-status";
import { StatusBadge, type StatusKey } from "@/components/status-badge";
import { dateLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";
import { peso } from "@/lib/gov-ids";
import { cn } from "@/lib/utils";
import type { PayslipDetail } from "@/server/services/payslips";

type Issue = { code: string; message: string; userId?: string; href?: string };
type SlipRow = {
  id: string;
  userId: string;
  fullName: string;
  employeeCode: string;
  departmentName: string | null;
  grossCentavos: number;
  deductionsCentavos: number;
  netCentavos: number;
  taxCentavos: number;
  warnings: string[];
  isSelf: boolean;
};
type Retro = {
  id: string;
  name: string | null;
  description: string;
  direction: "earning" | "deduction";
  amountCentavos: number;
  status: string;
  decisionReason: string | null;
  isSelf: boolean;
};
type Data = {
  run: {
    id: string;
    kind: "regular" | "thirteenth_month";
    startsOn: string;
    endsOn: string;
    payDate: string;
    status: string;
    returnReason: string | null;
    cancelReason: string | null;
    computedAt: string | null;
    preparedByName: string | null;
    computedByName: string | null;
    submittedByName: string | null;
    approvedByName: string | null;
    releasedByName: string | null;
    issues: Issue[];
    warnings: Issue[];
  };
  stale: boolean;
  can: Record<"compute" | "submit" | "cancel" | "approve" | "return" | "release" | "decideRetro", boolean>;
  approverMustDiffer: boolean;
  payslips: SlipRow[];
  retro: Retro[];
};

const STEPS = ["draft", "computed", "submitted", "approved", "released"] as const;
const STEP_LABEL = {
  draft: "Draft",
  computed: "Computed",
  submitted: "Submitted",
  approved: "Approved",
  released: "Released",
};
const mdy = (d: string) => dateLabel(d, { month: "short", day: "numeric", year: "numeric" });

export function RunView({ data }: { data: Data }) {
  const router = useRouter();
  const { run } = data;
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"submit" | "approve" | "release" | "return" | "cancel" | null>(null);
  const [retroDecision, setRetroDecision] = useState<{ r: Retro; decision: "accept" | "dismiss" } | null>(null);
  const [open, setOpen] = useState<SlipRow | null>(null);
  const [slip, setSlip] = useState<PayslipDetail | null>(null);
  const [slipError, setSlipError] = useState<string | null>(null);
  const title =
    run.kind === "thirteenth_month"
      ? `13th-month pay ${run.startsOn.slice(0, 4)}`
      : `${dateLabel(run.startsOn, { month: "short", day: "numeric" })} – ${mdy(run.endsOn)}`;
  const current = STEPS.indexOf(run.status as (typeof STEPS)[number]);
  const total = (k: "grossCentavos" | "deductionsCentavos" | "netCentavos") =>
    data.payslips.reduce((s, p) => s + p[k], 0);

  async function act(action: string, body?: unknown, success?: string) {
    setBusy(action);
    try {
      await api(`/api/payroll/runs/${run.id}/${action}`, { method: "POST", body });
      if (success) toast.success(success);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Something went wrong.");
      router.refresh();
      throw err;
    } finally {
      setBusy(null);
    }
  }

  async function openSlip(row: SlipRow) {
    setOpen(row);
    setSlip(null);
    setSlipError(null);
    try {
      setSlip(await api<PayslipDetail>(`/api/payroll/payslips/${row.id}`));
    } catch (err) {
      setSlipError(err instanceof ApiError ? err.message : "Couldn't load this payslip.");
    }
  }

  const columns: DataColumn<SlipRow>[] = [
    {
      id: "name",
      header: "Employee",
      cell: (p) => (
        <span>
          <span className="font-medium">{p.fullName}</span>
          <span className="block text-xs text-muted-foreground">
            {p.employeeCode}
            {p.departmentName && ` · ${p.departmentName}`}
          </span>
        </span>
      ),
      sortValue: (p) => p.fullName,
      searchText: (p) => `${p.fullName} ${p.employeeCode} ${p.departmentName ?? ""}`,
    },
    {
      id: "gross",
      header: "Gross",
      cell: (p) => <span className="tabular">{peso(p.grossCentavos)}</span>,
      sortValue: (p) => p.grossCentavos,
    },
    {
      id: "ded",
      header: "Deductions",
      cell: (p) => <span className="tabular">{peso(p.deductionsCentavos)}</span>,
      sortValue: (p) => p.deductionsCentavos,
    },
    {
      id: "net",
      header: "Net pay",
      cell: (p) => (
        <span className={cn("font-semibold tabular", p.netCentavos < 0 && "text-status-flagged")}>
          {peso(p.netCentavos)}
        </span>
      ),
      sortValue: (p) => p.netCentavos,
    },
    {
      id: "notes",
      header: "Notes",
      cell: (p) =>
        p.warnings.length ? (
          <StatusBadge
            status="unverified"
            label={`${p.warnings.length} warning${p.warnings.length === 1 ? "" : "s"}`}
          />
        ) : (
          "–"
        ),
      sortValue: (p) => p.warnings.length,
    },
  ];

  return (
    <div className="grid gap-6">
      <Button asChild variant="ghost" size="sm" className="w-fit">
        <Link href="/console/payroll/runs">
          <ArrowLeft /> Payroll runs
        </Link>
      </Button>
      <PageHeader
        title={title}
        description={`Pay date ${mdy(run.payDate)}${run.preparedByName ? ` · prepared by ${run.preparedByName}` : ""}`}
        actions={
          <>
            {data.can.compute && (
              <SubmitButton
                pending={busy === "compute"}
                pendingLabel="Computing…"
                onClick={() => act("compute", undefined, "Payslips computed.").catch(() => {})}
              >
                <RefreshCw /> {run.status === "draft" ? "Compute payslips" : "Compute again"}
              </SubmitButton>
            )}
            {data.can.submit && (
              <Button onClick={() => setConfirm("submit")} disabled={run.issues.length > 0 || data.stale}>
                Submit for approval
              </Button>
            )}
            {data.can.approve && <Button onClick={() => setConfirm("approve")}>Approve</Button>}
            {data.can.return && (
              <Button variant="outline" onClick={() => setConfirm("return")}>
                Return
              </Button>
            )}
            {data.can.release && <Button onClick={() => setConfirm("release")}>Release payslips</Button>}
            {data.payslips.length > 0 && (
              <Button asChild variant="outline">
                <a href={`/api/payroll/runs/${run.id}/register?format=csv`} download>
                  <Download /> Register (CSV)
                </a>
              </Button>
            )}
            {data.can.cancel && (
              <Button variant="ghost" onClick={() => setConfirm("cancel")}>
                Cancel run
              </Button>
            )}
          </>
        }
      />

      {run.status === "cancelled" ? (
        <p role="status" className="rounded-xl border bg-muted px-4 py-3 text-sm">
          <RunStatusBadge status="cancelled" /> {run.cancelReason}
        </p>
      ) : (
        <ol aria-label="Progress" className="grid grid-cols-5 gap-1 text-center text-xs sm:text-sm">
          {STEPS.map((s, i) => (
            <li
              key={s}
              aria-current={i === current ? "step" : undefined}
              className={cn(
                "rounded-lg border px-1 py-2",
                i < current && "border-status-verified/30 bg-status-verified-soft text-status-verified",
                i === current && "border-primary bg-accent font-semibold text-accent-foreground",
                i > current && "text-muted-foreground",
              )}
            >
              {STEP_LABEL[s]}
              <span className="sr-only">{i < current ? " (done)" : i === current ? " (current)" : ""}</span>
            </li>
          ))}
        </ol>
      )}

      {run.returnReason && run.status === "computed" && (
        <p
          role="alert"
          className="rounded-xl border border-status-unverified/30 bg-status-unverified-soft px-4 py-3 text-sm"
        >
          <span className="font-semibold">Returned:</span> {run.returnReason}
        </p>
      )}
      {data.stale && (
        <p
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-status-unverified/30 bg-status-unverified-soft px-4 py-3 text-sm"
        >
          <CircleAlert aria-hidden className="size-4 shrink-0" />
          Attendance, rates or adjustments changed since these payslips were computed.{" "}
          {run.status === "computed" ? "Compute again before submitting." : "The approver will be asked to return it."}
        </p>
      )}
      {data.approverMustDiffer && (
        <p role="note" className="rounded-xl border bg-muted px-4 py-3 text-sm">
          You prepared or computed this run, so someone else must approve it.
        </p>
      )}

      {run.issues.length > 0 && (
        <section
          aria-labelledby="issues"
          className="grid gap-2 rounded-2xl border border-status-flagged/30 bg-status-flagged-soft p-4"
        >
          <h2 id="issues" className="font-semibold text-status-flagged">
            {run.issues.length} blocking issue{run.issues.length === 1 ? "" : "s"}: resolve, then compute again
          </h2>
          <ul className="grid gap-1 text-sm">
            {run.issues.map((i, n) => (
              <li key={n} className="flex flex-wrap items-baseline justify-between gap-2">
                <span>{i.message}</span>
                {i.href && (
                  <Link href={i.href} className="shrink-0 font-medium text-primary underline-offset-4 hover:underline">
                    Fix
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {run.warnings.length > 0 && (
        <details className="rounded-2xl border bg-card p-4 text-sm">
          <summary className="cursor-pointer font-semibold">
            {run.warnings.length} warning{run.warnings.length === 1 ? "" : "s"} (don&apos;t block submission)
          </summary>
          <ul className="mt-2 grid list-disc gap-1 pl-5">
            {run.warnings.map((w, n) => (
              <li key={n}>
                {w.message}
                {w.href && (
                  <>
                    {" "}
                    <Link href={w.href} className="font-medium text-primary underline-offset-4 hover:underline">
                      Open
                    </Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {data.retro.length > 0 && (
        <section aria-labelledby="retro" className="grid gap-2">
          <h2 id="retro" className="font-semibold">
            Late changes to released periods
          </h2>
          <p className="text-sm text-muted-foreground">
            Attendance, rates or holidays changed for a period already paid. Accepted differences are paid in this run;
            compute again after deciding.
          </p>
          <ul className="divide-y rounded-2xl border bg-card">
            {data.retro.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <span>
                  <span className="font-medium">{r.name}</span> · {r.description}
                  <span className="block text-muted-foreground">
                    {r.direction === "earning" ? "Pay" : "Deduct"} {peso(r.amountCentavos)}
                    {r.decisionReason && ` · ${r.decisionReason}`}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <StatusBadge
                    status={
                      (r.status === "accepted"
                        ? "approved"
                        : r.status === "dismissed"
                          ? "dismissed"
                          : "pending") as StatusKey
                    }
                    label={
                      r.status === "proposed" ? "Needs a decision" : r.status === "accepted" ? "Accepted" : "Dismissed"
                    }
                  />
                  {r.status === "proposed" && data.can.decideRetro && !r.isSelf && (
                    <>
                      <Button size="sm" onClick={() => setRetroDecision({ r, decision: "accept" })}>
                        Accept
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setRetroDecision({ r, decision: "dismiss" })}>
                        Dismiss
                      </Button>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.payslips.length > 0 ? (
        <section aria-labelledby="slips" className="grid gap-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 id="slips" className="font-semibold">
              {data.payslips.length} payslip{data.payslips.length === 1 ? "" : "s"}
            </h2>
            <p className="text-sm text-muted-foreground tabular">
              Gross {peso(total("grossCentavos"))} · deductions {peso(total("deductionsCentavos"))} ·{" "}
              <span className="font-semibold text-foreground">net {peso(total("netCentavos"))}</span>
            </p>
          </div>
          <DataTable
            data={data.payslips}
            columns={columns}
            getRowId={(p) => p.id}
            onRowClick={openSlip}
            searchPlaceholder="Search employee"
            pageSize={50}
            initialSort={{ id: "name", desc: false }}
          />
        </section>
      ) : (
        run.status === "draft" && (
          <p className="text-sm text-muted-foreground">Compute the payslips to see who is paid and how much.</p>
        )
      )}

      {data.payslips.length > 0 && <CompareWithOldSystem runId={run.id} />}

      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-3xl">
          <SheetHeader>
            <SheetTitle>{open?.fullName}</SheetTitle>
            <SheetDescription>{title}</SheetDescription>
          </SheetHeader>
          <div className="grid gap-3 p-4 pt-0">
            {slipError ? (
              <ErrorState description={slipError} />
            ) : !slip ? (
              <Skeleton className="h-96 w-full rounded-xl" />
            ) : (
              <>
                {slip.warnings.length > 0 && (
                  <ul className="rounded-xl border border-status-unverified/30 bg-status-unverified-soft px-4 py-2 text-sm">
                    {slip.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                )}
                <div className="flex justify-end">
                  <PrintButton />
                </div>
                <Payslip slip={slip} />
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={confirm === "submit"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Submit for approval?"
        consequence="The payslips are frozen. Someone else with approval rights checks and approves them."
        confirmLabel="Submit"
        onConfirm={() => act("submit", undefined, "Submitted for approval.")}
      />
      <ConfirmDialog
        open={confirm === "approve"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Approve this payroll?"
        consequence="Inputs are checked once more. If anything changed since submission, the run is returned instead."
        confirmLabel="Approve"
        onConfirm={() => act("approve", undefined, "Payroll approved.")}
      />
      <ConfirmDialog
        open={confirm === "release"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Release the payslips?"
        consequence="Employees can see their payslips straight away, loan balances go down, and the run is locked for good. Later corrections are paid as adjustments."
        confirmLabel="Release"
        onConfirm={() => act("release", undefined, "Payslips released.")}
      />
      <ConfirmDialog
        open={confirm === "return"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Return to the preparer?"
        consequence="The run goes back to computed so it can be corrected and submitted again."
        confirmLabel="Return"
        requireReason
        onConfirm={(reason) => act("return", { reason }, "Returned to the preparer.")}
      />
      <ConfirmDialog
        open={confirm === "cancel"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Cancel this run?"
        consequence="Its payslips are kept for the record but never paid. You can start a new run for the period."
        confirmLabel="Cancel run"
        destructive
        requireReason
        onConfirm={(reason) => act("cancel", { reason }, "Run cancelled.")}
      />
      <ConfirmDialog
        open={!!retroDecision}
        onOpenChange={(o) => !o && setRetroDecision(null)}
        title={retroDecision?.decision === "accept" ? "Pay this difference in this run?" : "Dismiss this difference?"}
        consequence={
          retroDecision?.decision === "accept"
            ? "It's added to this run as an adjustment. Compute again to include it."
            : "It won't be paid. If the difference changes again, it will be proposed again."
        }
        confirmLabel={retroDecision?.decision === "accept" ? "Accept" : "Dismiss"}
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/payroll/adjustments/${retroDecision!.r.id}/decide`, {
            body: { decision: retroDecision!.decision, reason },
          });
          toast.success(retroDecision!.decision === "accept" ? "Accepted. Compute again to include it." : "Dismissed.");
          router.refresh();
        }}
      />
    </div>
  );
}
