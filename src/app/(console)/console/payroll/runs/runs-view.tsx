"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { DataTable, type DataColumn } from "@/components/data-table";
import { SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { RunStatusBadge } from "@/components/run-status";
import { StatusBadge } from "@/components/status-badge";
import { dateLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";
import { peso } from "@/lib/gov-ids";

type RunSummary = { id: string; status: string; payslips: number; netCentavos: number; issues: number } | null;
type Data = {
  canPrepare: boolean;
  today: string;
  periods: {
    startsOn: string;
    endsOn: string;
    payDate: string;
    transition: boolean;
    payDateChanged: boolean;
    run: RunSummary;
  }[];
  thirteenth: (NonNullable<RunSummary> & { year: number; payDate: string })[];
};
type Row = Data["periods"][number];

const md = (d: string) => dateLabel(d, { month: "short", day: "numeric" });
const mdy = (d: string) => dateLabel(d, { month: "short", day: "numeric", year: "numeric" });

export function RunsView({ data }: { data: Data }) {
  const router = useRouter();
  const [starting, setStarting] = useState<string | null>(null);
  const [thirteenth, setThirteenth] = useState(false);

  async function start(startsOn: string) {
    setStarting(startsOn);
    try {
      const { run } = await api<{ run: { id: string } }>("/api/payroll/runs", { body: { kind: "regular", startsOn } });
      toast.success("Payroll run created.");
      router.push(`/console/payroll/runs/${run.id}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Couldn't start the run.");
      setStarting(null);
    }
  }

  const columns: DataColumn<Row>[] = [
    {
      id: "period",
      header: "Period",
      cell: (r) => (
        <span>
          <span className="font-medium">
            {md(r.startsOn)} – {mdy(r.endsOn)}
          </span>
          {r.transition && <StatusBadge status="pending" label="Transition period" className="ml-2" />}
          {r.startsOn <= data.today && r.endsOn >= data.today && (
            <span className="block text-xs text-muted-foreground">Current period</span>
          )}
        </span>
      ),
      sortValue: (r) => r.startsOn,
    },
    {
      id: "pay",
      header: "Pay date",
      cell: (r) => (
        <span>
          {mdy(r.payDate)}
          {r.payDateChanged && <span className="block text-xs text-muted-foreground">Moved</span>}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (r) =>
        r.run ? <RunStatusBadge status={r.run.status} /> : <span className="text-muted-foreground">Not started</span>,
    },
    {
      id: "net",
      header: "Net pay",
      cell: (r) =>
        r.run?.payslips ? (
          <span className="tabular">
            {peso(r.run.netCentavos)}
            <span className="block text-xs text-muted-foreground">{r.run.payslips} payslips</span>
          </span>
        ) : (
          "–"
        ),
    },
    {
      id: "issues",
      header: "Blocking issues",
      cell: (r) =>
        r.run && r.run.issues ? <StatusBadge status="flagged" label={`${r.run.issues} to resolve`} /> : "–",
    },
    {
      id: "actions",
      header: "Actions",
      hideLabelOnCard: true,
      className: "text-right",
      cell: (r) =>
        r.run ? (
          <Button asChild size="sm" variant="ghost">
            <Link href={`/console/payroll/runs/${r.run.id}`}>Open</Link>
          </Button>
        ) : data.canPrepare ? (
          <Button size="sm" variant="outline" disabled={starting !== null} onClick={() => start(r.startsOn)}>
            {starting === r.startsOn ? "Starting…" : "Start payroll"}
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="grid gap-6">
      <DataTable
        data={data.periods}
        columns={columns}
        getRowId={(r) => r.startsOn}
        emptyTitle="No pay periods"
        pageSize={12}
      />
      <section aria-labelledby="thirteenth" className="grid gap-3">
        <div className="flex items-center justify-between">
          <h2 id="thirteenth" className="font-semibold">
            13th-month pay
          </h2>
          {data.canPrepare && (
            <Button variant="outline" size="sm" onClick={() => setThirteenth(true)}>
              <Plus /> Start 13th-month payroll
            </Button>
          )}
        </div>
        {data.thirteenth.length === 0 ? (
          <p className="text-sm text-muted-foreground">None yet. Pay it on or before December 24.</p>
        ) : (
          <ul className="divide-y rounded-2xl border bg-card">
            {data.thirteenth.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <span>
                  <span className="font-medium">{t.year}</span> · paid {mdy(t.payDate)}
                </span>
                <span className="flex items-center gap-3">
                  <RunStatusBadge status={t.status} />
                  <Button asChild size="sm" variant="ghost">
                    <Link href={`/console/payroll/runs/${t.id}`}>Open</Link>
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {thirteenth && <ThirteenthDialog year={Number(data.today.slice(0, 4))} onClose={() => setThirteenth(false)} />}
    </div>
  );
}

function ThirteenthDialog({ year, onClose }: { year: number; onClose: () => void }) {
  const router = useRouter();
  const [payDate, setPayDate] = useState(`${year}-12-24`);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setPending(true);
            try {
              const { run } = await api<{ run: { id: string } }>("/api/payroll/runs", {
                body: { kind: "thirteenth_month", year: Number(payDate.slice(0, 4)), payDate },
              });
              router.push(`/console/payroll/runs/${run.id}`);
            } catch (err) {
              setError(err instanceof ApiError ? err.message : "Something went wrong.");
              setPending(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Start the 13th-month payroll</DialogTitle>
            <DialogDescription>
              Pays one-twelfth of the basic pay each employee earned in the year, including the totals before go-live.
            </DialogDescription>
          </DialogHeader>
          <FormField id="tpay" label="Pay date" required hint="The law requires payment on or before December 24.">
            <Input id="tpay" type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
          </FormField>
          {error && (
            <p role="alert" className="text-sm text-status-flagged">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <SubmitButton type="submit" pending={pending}>
              Start
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
