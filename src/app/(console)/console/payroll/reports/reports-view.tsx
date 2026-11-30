"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FormField } from "@/components/form-field";
import { EmptyState, ErrorState } from "@/components/states";
import { RunStatusBadge } from "@/components/run-status";
import { dateLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";
import { peso } from "@/lib/gov-ids";

type Run = { id: string; kind: string; startsOn: string; endsOn: string; status: string };
type Register = {
  columns: { key: string; label: string; section: "earning" | "deduction" }[];
  rows: {
    userId: string;
    employeeCode: string;
    fullName: string;
    daysWorked: number;
    amounts: Record<string, number>;
    grossCentavos: number;
    deductionsCentavos: number;
    netCentavos: number;
  }[];
  totals: {
    amounts: Record<string, number>;
    grossCentavos: number;
    deductionsCentavos: number;
    netCentavos: number;
    daysWorked: number;
  };
};
type Remittance = {
  runs: { id: string; startsOn: string; endsOn: string }[];
  rows: {
    userId: string;
    employeeCode: string;
    fullName: string;
    numbers: { sss: string | null; philhealth: string | null; pagibig: string | null } | null;
    sssEe: number;
    sssEr: number;
    sssEc: number;
    philhealthEe: number;
    philhealthEr: number;
    pagibigEe: number;
    pagibigEr: number;
  }[];
};
type Tax = {
  rows: {
    userId: string;
    employeeCode: string;
    fullName: string;
    tin: string | null;
    taxableCentavos: number;
    taxCentavos: number;
    ytdTaxableCentavos: number;
    ytdTaxCentavos: number;
  }[];
};

const runLabel = (r: Run) =>
  r.kind === "thirteenth_month"
    ? `13th-month pay ${r.startsOn.slice(0, 4)}`
    : `${dateLabel(r.startsOn, { month: "short", day: "numeric" })} – ${dateLabel(r.endsOn, { month: "short", day: "numeric", year: "numeric" })}`;

function useReport<T>(url: string | null) {
  const [state, setState] = useState<{ url: string | null; data: T | null; error: string | null }>({
    url: null,
    data: null,
    error: null,
  });
  useEffect(() => {
    if (!url) return;
    let live = true;
    api<T>(url)
      .then((data) => live && setState({ url, data, error: null }))
      .catch(
        (err) =>
          live &&
          setState({ url, data: null, error: err instanceof ApiError ? err.message : "Couldn't load the report." }),
      );
    return () => {
      live = false;
    };
  }, [url]);
  const loading = !!url && state.url !== url;
  return { data: loading ? null : state.data, error: loading ? null : state.error, loading };
}

function Num({ c, strong }: { c: number; strong?: boolean }) {
  return (
    <td className={`px-2 py-1.5 text-right whitespace-nowrap tabular ${strong ? "font-semibold" : ""}`}>{peso(c)}</td>
  );
}

function DownloadLink({ href, label }: { href: string; label: string }) {
  return (
    <Button asChild variant="outline">
      <a href={href} download>
        <Download /> {label}
      </a>
    </Button>
  );
}

export function ReportsView({ runs, thisMonth }: { runs: Run[]; thisMonth: string }) {
  const [runId, setRunId] = useState(runs[0]?.id ?? "");
  const [month, setMonth] = useState(thisMonth);
  const register = useReport<Register>(runId ? `/api/payroll/runs/${runId}/register` : null);
  const remittance = useReport<Remittance>(month ? `/api/payroll/reports/remittance?month=${month}` : null);
  const tax = useReport<Tax>(month ? `/api/payroll/reports/tax?month=${month}` : null);

  return (
    <Tabs defaultValue="register">
      <TabsList>
        <TabsTrigger value="register">Payroll register</TabsTrigger>
        <TabsTrigger value="remittance">Contributions</TabsTrigger>
        <TabsTrigger value="tax">Withholding tax</TabsTrigger>
      </TabsList>

      <TabsContent value="register" className="mt-4 grid gap-4">
        {runs.length === 0 ? (
          <EmptyState title="No payroll runs yet" />
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <FormField id="rrun" label="Payroll run" className="w-72">
                <Select value={runId} onValueChange={setRunId}>
                  <SelectTrigger id="rrun" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {runs.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {runLabel(r)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <RunStatusBadge status={runs.find((r) => r.id === runId)?.status ?? "draft"} className="mb-2" />
              <span className="flex-1" />
              <DownloadLink href={`/api/payroll/runs/${runId}/register?format=csv`} label="Download CSV" />
            </div>
            {register.error ? (
              <ErrorState description={register.error} />
            ) : !register.data ? (
              <Skeleton className="h-64 w-full rounded-xl" />
            ) : register.data.rows.length === 0 ? (
              <EmptyState title="No payslips in this run" description="Compute the run first." />
            ) : (
              <div
                className="overflow-x-auto rounded-2xl border bg-card"
                tabIndex={0}
                role="region"
                aria-label="Payroll register"
              >
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="px-2 py-2 font-medium">Employee</th>
                      <th className="px-2 py-2 text-right font-medium">Days</th>
                      {register.data.columns.map((c) => (
                        <th key={c.key} className="px-2 py-2 text-right font-medium">
                          {c.label}
                        </th>
                      ))}
                      <th className="px-2 py-2 text-right font-medium">Gross</th>
                      <th className="px-2 py-2 text-right font-medium">Deductions</th>
                      <th className="px-2 py-2 text-right font-medium">Net</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {register.data.rows.map((r) => (
                      <tr key={r.userId}>
                        <td className="px-2 py-1.5 whitespace-nowrap">
                          {r.fullName} <span className="text-muted-foreground">{r.employeeCode}</span>
                        </td>
                        <td className="px-2 py-1.5 text-right tabular">{r.daysWorked}</td>
                        {register.data!.columns.map((c) => (
                          <Num key={c.key} c={r.amounts[c.key]} />
                        ))}
                        <Num c={r.grossCentavos} />
                        <Num c={r.deductionsCentavos} />
                        <Num c={r.netCentavos} strong />
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t font-semibold">
                      <td className="px-2 py-2">Total</td>
                      <td className="px-2 py-2 text-right tabular">{register.data.totals.daysWorked}</td>
                      {register.data.columns.map((c) => (
                        <Num key={c.key} c={register.data!.totals.amounts[c.key]} strong />
                      ))}
                      <Num c={register.data.totals.grossCentavos} strong />
                      <Num c={register.data.totals.deductionsCentavos} strong />
                      <Num c={register.data.totals.netCentavos} strong />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </>
        )}
      </TabsContent>

      {(["remittance", "tax"] as const).map((tab) => (
        <TabsContent key={tab} value={tab} className="mt-4 grid gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <FormField id={`${tab}-month`} label="Month" className="w-48" hint="From released payslips only">
              <Input id={`${tab}-month`} type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            </FormField>
            <span className="flex-1" />
            <DownloadLink
              href={`/api/payroll/reports/${tab}?month=${month}&format=csv`}
              label={tab === "remittance" ? "Download with full numbers (CSV)" : "Download with TINs (CSV)"}
            />
          </div>
          {tab === "remittance" ? <RemittanceTable state={remittance} /> : <TaxTable state={tax} />}
        </TabsContent>
      ))}
    </Tabs>
  );
}

function RemittanceTable({ state }: { state: ReturnType<typeof useReport<Remittance>> }) {
  if (state.error) return <ErrorState description={state.error} />;
  if (!state.data) return <Skeleton className="h-64 w-full rounded-xl" />;
  if (!state.data.rows.length) return <EmptyState title="Nothing released for this month" />;
  const sum = (k: keyof Remittance["rows"][number]) => state.data!.rows.reduce((s, r) => s + (r[k] as number), 0);
  const cols: [keyof Remittance["rows"][number], string][] = [
    ["sssEe", "SSS employee"],
    ["sssEr", "SSS employer"],
    ["sssEc", "SSS EC"],
    ["philhealthEe", "PhilHealth employee"],
    ["philhealthEr", "PhilHealth employer"],
    ["pagibigEe", "Pag-IBIG employee"],
    ["pagibigEr", "Pag-IBIG employer"],
  ];
  return (
    <div
      className="overflow-x-auto rounded-2xl border bg-card"
      tabIndex={0}
      role="region"
      aria-label="Contributions by employee"
    >
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="px-2 py-2 font-medium">Employee</th>
            <th className="px-2 py-2 font-medium">SSS / PhilHealth / Pag-IBIG no.</th>
            {cols.map(([k, l]) => (
              <th key={k} className="px-2 py-2 text-right font-medium">
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {state.data.rows.map((r) => (
            <tr key={r.userId}>
              <td className="px-2 py-1.5 whitespace-nowrap">
                {r.fullName} <span className="text-muted-foreground">{r.employeeCode}</span>
              </td>
              <td className="px-2 py-1.5 whitespace-nowrap text-muted-foreground tabular">
                {[r.numbers?.sss, r.numbers?.philhealth, r.numbers?.pagibig].map((n) => n ?? "–").join(" · ")}
              </td>
              {cols.map(([k]) => (
                <Num key={k} c={r[k] as number} />
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t font-semibold">
            <td className="px-2 py-2" colSpan={2}>
              Total
            </td>
            {cols.map(([k]) => (
              <Num key={k} c={sum(k)} strong />
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function TaxTable({ state }: { state: ReturnType<typeof useReport<Tax>> }) {
  if (state.error) return <ErrorState description={state.error} />;
  if (!state.data) return <Skeleton className="h-64 w-full rounded-xl" />;
  if (!state.data.rows.length) return <EmptyState title="Nothing released for this month" />;
  const sum = (k: "taxableCentavos" | "taxCentavos") => state.data!.rows.reduce((s, r) => s + r[k], 0);
  return (
    <div
      className="overflow-x-auto rounded-2xl border bg-card"
      tabIndex={0}
      role="region"
      aria-label="Withholding tax by employee"
    >
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="px-2 py-2 font-medium">Employee</th>
            <th className="px-2 py-2 font-medium">TIN</th>
            <th className="px-2 py-2 text-right font-medium">Taxable this month</th>
            <th className="px-2 py-2 text-right font-medium">Tax withheld</th>
            <th className="px-2 py-2 text-right font-medium">Taxable year to date</th>
            <th className="px-2 py-2 text-right font-medium">Tax year to date</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {state.data.rows.map((r) => (
            <tr key={r.userId}>
              <td className="px-2 py-1.5 whitespace-nowrap">
                {r.fullName} <span className="text-muted-foreground">{r.employeeCode}</span>
              </td>
              <td className="px-2 py-1.5 text-muted-foreground tabular">{r.tin ?? "–"}</td>
              <Num c={r.taxableCentavos} />
              <Num c={r.taxCentavos} />
              <Num c={r.ytdTaxableCentavos} />
              <Num c={r.ytdTaxCentavos} />
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t font-semibold">
            <td className="px-2 py-2" colSpan={2}>
              Total
            </td>
            <Num c={sum("taxableCentavos")} strong />
            <Num c={sum("taxCentavos")} strong />
            <td />
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
