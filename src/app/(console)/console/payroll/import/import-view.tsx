"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DataTable, type DataColumn } from "@/components/data-table";
import { SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { StatusBadge, type StatusKey } from "@/components/status-badge";
import { api, ApiError } from "@/lib/api-client";
import { peso } from "@/lib/gov-ids";

type Row = {
  line: number;
  code: string;
  name: string;
  status: "ready" | "unmatched" | "invalid" | "self";
  match: { userId: string; name: string; by: "code" | "email" } | null;
  existingProfile: boolean;
  problems: string[];
  needsFixing: { field: string; value: string; message: string }[];
  dailyRateCentavos: number | null;
};
type Preview = {
  rows: Row[];
  summary: { total: number; ready: number; unmatched: number; invalid: number; self: number; needsFixing: number };
};
type Result = { profilesWritten: number; ratesAdded: number; skippedRates: { line: number; message: string }[] };

const STATUS: Record<Row["status"], { key: StatusKey; label: string }> = {
  ready: { key: "verified", label: "Ready" },
  unmatched: { key: "unverified", label: "No matching account" },
  invalid: { key: "flagged", label: "Can't import" },
  self: { key: "pending", label: "Your own record" },
};

export function ImportView() {
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function runPreview(text: string) {
    setPending(true);
    setErrors({});
    try {
      setPreview(await api<Preview>("/api/payroll/import/preview", { body: { csv: text } }));
    } catch (err) {
      setPreview(null);
      setErrors({ file: err instanceof ApiError ? err.message : "Couldn't read this file." });
    } finally {
      setPending(false);
    }
  }

  async function apply(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!effectiveFrom) local.effectiveFrom = "Choose the go-live date.";
    if (reason.trim().length < 3) local.reason = "A reason is required.";
    setErrors(local);
    if (Object.keys(local).length) return;
    setPending(true);
    try {
      const res = await api<Result>("/api/payroll/import/apply", {
        body: { csv, effectiveFrom, reason: reason.trim() },
      });
      setResult(res);
      toast.success(`Imported ${res.profilesWritten} pay record${res.profilesWritten === 1 ? "" : "s"}.`);
      await runPreview(csv);
    } catch (err) {
      setErrors({ form: err instanceof ApiError ? err.message : "Something went wrong." });
    } finally {
      setPending(false);
    }
  }

  const columns: DataColumn<Row>[] = [
    { id: "line", header: "Line", cell: (r) => <span className="tabular">{r.line}</span>, sortValue: (r) => r.line },
    {
      id: "row",
      header: "In the file",
      cell: (r) => (
        <span>
          <span className="font-medium">{r.name || "–"}</span>
          <span className="block text-xs text-muted-foreground">
            {r.code || "No code"}
            {r.dailyRateCentavos !== null && ` · ${peso(r.dailyRateCentavos)} a day`}
          </span>
        </span>
      ),
      searchText: (r) => `${r.name} ${r.code}`,
      sortValue: (r) => r.name,
    },
    {
      id: "match",
      header: "DTR account",
      cell: (r) =>
        r.match ? (
          <span>
            {r.match.name}
            <span className="block text-xs text-muted-foreground">
              matched by {r.match.by === "code" ? "employee code" : "email"}
              {r.existingProfile ? " · updates pay record" : " · new pay record"}
            </span>
          </span>
        ) : (
          "–"
        ),
    },
    {
      id: "status",
      header: "What happens",
      cell: (r) => (
        <span className="grid max-w-md justify-items-start gap-1 whitespace-normal">
          <StatusBadge status={STATUS[r.status].key} label={STATUS[r.status].label} />
          {r.problems.map((p) => (
            <span key={p} className="text-xs text-status-flagged">
              {p}
            </span>
          ))}
          {r.status === "unmatched" && (
            <span className="text-xs text-muted-foreground">
              Create their DTR account first; accounts are never created by import.
            </span>
          )}
          {r.status === "self" && (
            <span className="text-xs text-muted-foreground">Someone else must import your record.</span>
          )}
          {r.needsFixing.map((n) => (
            <span key={n.field} className="text-xs text-status-unverified">
              Needs fixing: {n.field} &ldquo;{n.value}&rdquo;. {n.message} It will be left out.
            </span>
          ))}
        </span>
      ),
      sortValue: (r) => r.status,
    },
  ];

  return (
    <div className="grid gap-5">
      <section className="grid gap-3 rounded-2xl border bg-card p-4">
        <FormField
          id="file"
          label="Employee export (CSV)"
          error={errors.file}
          hint="Columns: EmployeeCode, FirstName, LastName, DateHired (required); MiddleName, Department, Designation, DailyRate, Birthday, SSS, Philhealth, HDMF, TIN, Email (optional)."
        >
          <Input
            id="file"
            type="file"
            accept=".csv,text/csv"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const text = await file.text();
              setFileName(file.name);
              setResult(null);
              setCsv(text);
              await runPreview(text);
            }}
          />
        </FormField>
        {fileName && pending && !preview && <p className="text-sm text-muted-foreground">Reading {fileName}…</p>}
      </section>

      {preview && (
        <>
          <section
            aria-label="Summary"
            className="grid grid-cols-2 gap-3 rounded-2xl border bg-card p-4 sm:grid-cols-5"
          >
            {(
              [
                ["Rows", preview.summary.total],
                ["Ready", preview.summary.ready],
                ["No matching account", preview.summary.unmatched],
                ["Can't import", preview.summary.invalid],
                ["Numbers to fix", preview.summary.needsFixing],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="text-lg font-semibold tabular">{value}</p>
              </div>
            ))}
          </section>
          <DataTable
            data={preview.rows}
            columns={columns}
            getRowId={(r) => String(r.line)}
            searchPlaceholder="Search name or code"
            pageSize={50}
            initialSort={{ id: "line", desc: false }}
          />
          {result ? (
            <section
              role="status"
              className="grid gap-2 rounded-2xl border border-status-verified/30 bg-status-verified-soft p-4 text-sm"
            >
              <p className="font-semibold">
                Imported {result.profilesWritten} pay record{result.profilesWritten === 1 ? "" : "s"} and{" "}
                {result.ratesAdded} daily rate{result.ratesAdded === 1 ? "" : "s"}.
              </p>
              {result.skippedRates.map((s) => (
                <p key={s.line}>
                  Line {s.line}: {s.message}
                </p>
              ))}
              <Button asChild variant="outline" className="w-fit">
                <Link href="/console/payroll/employees">Back to pay records</Link>
              </Button>
            </section>
          ) : (
            preview.summary.ready > 0 && (
              <form noValidate onSubmit={apply} className="grid gap-4 rounded-2xl border bg-card p-4 sm:grid-cols-2">
                <FormField
                  id="golive"
                  label="Go-live date"
                  required
                  error={errors.effectiveFrom}
                  hint="Daily rates in the file apply from this date. Ideally the first day of a pay period."
                >
                  <Input
                    id="golive"
                    type="date"
                    value={effectiveFrom}
                    onChange={(e) => setEffectiveFrom(e.target.value)}
                  />
                </FormField>
                <FormField id="ireason" label="Reason" required error={errors.reason}>
                  <Textarea
                    id="ireason"
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. Moving from the old payroll system"
                  />
                </FormField>
                {errors.form && (
                  <p role="alert" className="text-sm text-status-flagged sm:col-span-2">
                    {errors.form}
                  </p>
                )}
                <SubmitButton type="submit" pending={pending} className="w-fit sm:col-span-2">
                  Import {preview.summary.ready} ready row{preview.summary.ready === 1 ? "" : "s"}
                </SubmitButton>
              </form>
            )
          )}
        </>
      )}
    </div>
  );
}
