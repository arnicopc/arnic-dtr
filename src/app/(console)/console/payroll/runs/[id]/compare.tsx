"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/form-field";
import { StatusBadge } from "@/components/status-badge";
import { api, ApiError } from "@/lib/api-client";
import { peso } from "@/lib/gov-ids";

type Result = {
  fields: { field: string; label: string }[];
  rows: {
    code: string;
    fullName: string | null;
    inThisRun: boolean;
    matches: boolean;
    values: { field: string; label: string; ours: number | null; theirs: number | null; difference: number | null }[];
  }[];
  missingFromFile: { code: string; fullName: string }[];
  summary: { compared: number; matching: number; different: number; notInRun: number };
};

/** Parallel run: the old system's payroll export for the same period, compared employee by employee. */
export function CompareWithOldSystem({ runId }: { runId: string }) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const differing = result?.rows.filter((r) => !r.matches) ?? [];

  return (
    <section aria-labelledby="compare" className="grid gap-3 rounded-2xl border bg-card p-4">
      <div>
        <h2 id="compare" className="font-semibold">
          Compare with the old system
        </h2>
        <p className="text-sm text-muted-foreground">
          For the parallel run: upload the old system&apos;s payroll for this period (CSV with EmployeeCode and any of
          Gross, Net, Tax, SSS, Philhealth, HDMF). Nothing is saved; every difference should be explained before
          switching.
        </p>
      </div>
      <FormField id="oldfile" label="Old system payroll (CSV)" error={error ?? undefined}>
        <Input
          id="oldfile"
          type="file"
          accept=".csv,text/csv"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setPending(true);
            setError(null);
            try {
              setResult(await api<Result>(`/api/payroll/runs/${runId}/compare`, { body: { csv: await file.text() } }));
            } catch (err) {
              setResult(null);
              setError(err instanceof ApiError ? err.message : "Couldn't compare this file.");
            } finally {
              setPending(false);
            }
          }}
        />
      </FormField>
      {pending && <p className="text-sm text-muted-foreground">Comparing…</p>}
      {result && (
        <>
          <p role="status" className="text-sm">
            <span className="font-semibold">{result.summary.matching}</span> of {result.summary.compared} match exactly
            · <span className="font-semibold">{result.summary.different}</span> differ · {result.summary.notInRun} not
            in this run · {result.missingFromFile.length} in this run but not in the file
          </p>
          {differing.length > 0 && (
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Differences from the old system">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="px-2 py-1.5 font-medium">Employee</th>
                    {result.fields.map((f) => (
                      <th key={f.field} className="px-2 py-1.5 text-right font-medium">
                        {f.label} (this run / old / difference)
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {differing.map((r) => (
                    <tr key={r.code}>
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        {r.fullName ?? r.code}{" "}
                        {!r.inThisRun && <StatusBadge status="unverified" label="Not in this run" className="ml-1" />}
                      </td>
                      {r.values.map((v) => (
                        <td key={v.field} className="px-2 py-1.5 text-right whitespace-nowrap tabular">
                          {v.ours === null ? "–" : peso(v.ours)} / {v.theirs === null ? "?" : peso(v.theirs)} /{" "}
                          <span
                            className={v.difference ? "font-semibold text-status-flagged" : "text-muted-foreground"}
                          >
                            {v.difference === null ? "–" : peso(v.difference)}
                          </span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {result.missingFromFile.length > 0 && (
            <p className="text-sm text-muted-foreground">
              In this run but not in the file:{" "}
              {result.missingFromFile.map((m) => `${m.fullName} (${m.code})`).join(", ")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
