"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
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
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { StatusBadge } from "@/components/status-badge";
import { dateLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";
import { peso } from "@/lib/gov-ids";

type Version = {
  id: string;
  effectiveFrom: string;
  sourceNote: string;
  createdByName: string;
  data: unknown;
  inForce: boolean;
};
type Kind = "rules" | "sss" | "philhealth" | "pagibig" | "withholding_semi_monthly" | "withholding_annual";
type Data = {
  canConfigure: boolean;
  rules: Version[];
  statutory: { kind: Exclude<Kind, "rules">; label: string; versions: Version[] }[];
  settings: { key: string; label: string; value: number; defaultValue: number }[];
};
type Unit = "pct" | "peso";
type Field = { path: string; label: string; unit: Unit };
type Bracket = { overCentavos: number; baseCentavos: number; rateBp: number };

const pct = (bp: number) => `${(bp / 100).toLocaleString("en-PH", { maximumFractionDigits: 2 })}%`;
const toInput = (v: number) => String(v / 100);
const fromInput = (s: string) => Math.round(Number(s.replace(/[,₱%\s]/g, "")) * 100);
const validNumber = (s: string) =>
  s.trim() !== "" && Number.isFinite(Number(s.replace(/[,₱%\s]/g, ""))) && Number(s.replace(/[,₱%\s]/g, "")) >= 0;

const FIELDS: Record<"sss" | "philhealth" | "pagibig", Field[]> = {
  sss: [
    { path: "eeBp", label: "Employee share", unit: "pct" },
    { path: "erBp", label: "Employer share", unit: "pct" },
    { path: "mscMinCentavos", label: "Lowest salary credit", unit: "peso" },
    { path: "mscMaxCentavos", label: "Highest salary credit", unit: "peso" },
    { path: "mscStepCentavos", label: "Salary credit step", unit: "peso" },
    { path: "ecLowCentavos", label: "Employer EC below threshold", unit: "peso" },
    { path: "ecHighCentavos", label: "Employer EC from threshold", unit: "peso" },
    { path: "ecThresholdCentavos", label: "EC threshold (salary credit)", unit: "peso" },
  ],
  philhealth: [
    { path: "rateBp", label: "Premium rate (shared equally)", unit: "pct" },
    { path: "floorCentavos", label: "Floor (basic monthly pay)", unit: "peso" },
    { path: "ceilingCentavos", label: "Ceiling (basic monthly pay)", unit: "peso" },
  ],
  pagibig: [
    { path: "eeBp", label: "Employee share", unit: "pct" },
    { path: "eeLowBp", label: "Employee share at or below the threshold", unit: "pct" },
    { path: "lowThresholdCentavos", label: "Low-pay threshold", unit: "peso" },
    { path: "erBp", label: "Employer share", unit: "pct" },
    { path: "capCentavos", label: "Maximum compensation counted", unit: "peso" },
  ],
};

export function PayrollSettingsView({
  today,
  data,
  dayTypes,
}: {
  today: string;
  data: Data;
  dayTypes: { key: string; label: string }[];
}) {
  const router = useRouter();
  const [newVersion, setNewVersion] = useState<{ kind: Kind; label: string; from: unknown } | null>(null);
  const [setting, setSetting] = useState<Data["settings"][number] | null>(null);
  const [settingValue, setSettingValue] = useState("");
  const currentRules = data.rules.find((v) => v.inForce) ?? data.rules[0];
  const seeded = [currentRules, ...data.statutory.map((s) => s.versions.find((v) => v.inForce))].some((v) =>
    v?.sourceNote.startsWith("Seeded"),
  );

  return (
    <div className="grid gap-6">
      {seeded && (
        <p
          role="note"
          className="rounded-xl border border-status-unverified/30 bg-status-unverified-soft px-4 py-3 text-sm"
        >
          <span className="font-semibold">To verify:</span> some versions in force are the seeded reference values. Have
          your accountant confirm them before the first payroll run. If anything differs, add a new version.
        </p>
      )}
      {!data.canConfigure && (
        <p role="note" className="rounded-xl border bg-muted px-4 py-3 text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">View only.</span> Changes need the Configure payroll
          permission.
        </p>
      )}

      <section aria-labelledby="pay-settings" className="grid gap-2">
        <h2 id="pay-settings" className="font-semibold">
          Pay settings
        </h2>
        <ul className="divide-y rounded-2xl border bg-card">
          {data.settings.map((s) => (
            <li key={s.key} className="flex items-center gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{s.label}</p>
                <p className="text-xs text-muted-foreground">Default {s.defaultValue}</p>
              </div>
              <span className="text-lg font-semibold tabular">{s.value}</span>
              {data.canConfigure && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Change ${s.label}`}
                  onClick={() => {
                    setSettingValue(String(s.value));
                    setSetting(s);
                  }}
                >
                  <Pencil />
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <VersionSection
        title="Premium pay rules"
        versions={data.rules}
        canConfigure={data.canConfigure}
        onNew={() => setNewVersion({ kind: "rules", label: "Premium pay rules", from: currentRules?.data })}
        render={(v) => <RulesTable data={v as RuleData} dayTypes={dayTypes} />}
      />
      {data.statutory.map((s) => (
        <VersionSection
          key={s.kind}
          title={s.label}
          versions={s.versions}
          canConfigure={data.canConfigure}
          onNew={() =>
            setNewVersion({
              kind: s.kind,
              label: s.label,
              from: (s.versions.find((v) => v.inForce) ?? s.versions[0])?.data,
            })
          }
          render={(v) =>
            s.kind === "withholding_semi_monthly" || s.kind === "withholding_annual" ? (
              <BracketTable brackets={(v as { brackets: Bracket[] }).brackets} />
            ) : (
              <FieldList fields={FIELDS[s.kind]} data={v as Record<string, number>} />
            )
          }
        />
      ))}

      {newVersion && (
        <NewVersionDialog
          today={today}
          kind={newVersion.kind}
          label={newVersion.label}
          from={newVersion.from}
          dayTypes={dayTypes}
          onClose={() => setNewVersion(null)}
          onDone={() => router.refresh()}
        />
      )}
      <ConfirmDialog
        open={!!setting}
        onOpenChange={(o) => !o && setSetting(null)}
        title={`Change ${setting?.label ?? ""}`}
        consequence="Timesheets and pay worked out from now on use the new value. Released pay is not changed."
        confirmLabel="Save setting"
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/payroll/settings/${setting!.key}`, {
            method: "PUT",
            body: { value: Number(settingValue), reason },
          });
          toast.success("Setting saved.");
          router.refresh();
        }}
      >
        <FormField id="setting-value" label="New value">
          <Input
            id="setting-value"
            type="number"
            value={settingValue}
            onChange={(e) => setSettingValue(e.target.value)}
          />
        </FormField>
      </ConfirmDialog>
    </div>
  );
}

function VersionSection({
  title,
  versions,
  canConfigure,
  onNew,
  render,
}: {
  title: string;
  versions: Version[];
  canConfigure: boolean;
  onNew: () => void;
  render: (data: unknown) => React.ReactNode;
}) {
  const current = versions.find((v) => v.inForce);
  const [showHistory, setShowHistory] = useState(false);
  return (
    <section aria-label={title} className="grid gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">{title}</h2>
          {current ? (
            <p className="text-sm text-muted-foreground">
              In force since {dateLabel(current.effectiveFrom, { month: "short", day: "numeric", year: "numeric" })} ·{" "}
              {current.sourceNote}
            </p>
          ) : (
            <p className="text-sm text-status-flagged">
              No version in force today. Payroll can&apos;t run until one is added.
            </p>
          )}
        </div>
        {canConfigure && (
          <Button size="sm" variant="outline" onClick={onNew}>
            <Plus /> New version
          </Button>
        )}
      </div>
      {current && render(current.data)}
      {versions.length > 1 && (
        <div className="grid gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="w-fit"
            onClick={() => setShowHistory(!showHistory)}
            aria-expanded={showHistory}
          >
            {showHistory ? "Hide" : "Show"} all {versions.length} versions
          </Button>
          {showHistory && (
            <ul className="divide-y rounded-xl border text-sm">
              {versions.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span>
                    From {dateLabel(v.effectiveFrom, { month: "short", day: "numeric", year: "numeric" })} ·{" "}
                    {v.sourceNote}
                    <span className="block text-xs text-muted-foreground">Added by {v.createdByName}</span>
                  </span>
                  {v.inForce ? (
                    <StatusBadge status="verified" label="In force" />
                  ) : v.effectiveFrom > (versions.find((x) => x.inForce)?.effectiveFrom ?? "") ? (
                    <StatusBadge status="pending" label="Scheduled" />
                  ) : (
                    <StatusBadge status="voided" label="Replaced" />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

type RuleData = {
  multipliersBp: Record<string, { regular: number; overtime: number }>;
  nightDiffBp: number;
  unworkedRegularHolidayBp: number;
  unworkedSpecialDayBp: number;
};

function RulesTable({ data, dayTypes }: { data: RuleData; dayTypes: { key: string; label: string }[] }) {
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Premium pay multipliers">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1.5 pr-4 font-medium">Day type</th>
            <th className="py-1.5 pr-4 font-medium">First 8 hours</th>
            <th className="py-1.5 font-medium">Overtime</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {dayTypes.map((d) => (
            <tr key={d.key}>
              <td className="py-1.5 pr-4">{d.label}</td>
              <td className="py-1.5 pr-4 tabular">{pct(data.multipliersBp[d.key].regular)}</td>
              <td className="py-1.5 tabular">{pct(data.multipliersBp[d.key].overtime)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-sm text-muted-foreground">
        Night differential (10 PM–6 AM): +{pct(data.nightDiffBp)} of the applicable rate · Unworked regular holiday:{" "}
        {pct(data.unworkedRegularHolidayBp)} · Unworked special day, when the company pays it:{" "}
        {pct(data.unworkedSpecialDayBp)}
      </p>
    </div>
  );
}

function FieldList({ fields, data }: { fields: Field[]; data: Record<string, number> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
      {fields.map((f) => (
        <div key={f.path}>
          <dt className="text-xs text-muted-foreground">{f.label}</dt>
          <dd className="font-semibold tabular">{f.unit === "pct" ? pct(data[f.path]) : peso(data[f.path])}</dd>
        </div>
      ))}
    </dl>
  );
}

function BracketTable({ brackets }: { brackets: Bracket[] }) {
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tax brackets">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1.5 pr-4 font-medium">Taxable pay over</th>
            <th className="py-1.5 pr-4 font-medium">Tax</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {brackets.map((b) => (
            <tr key={b.overCentavos}>
              <td className="py-1.5 pr-4 tabular">{peso(b.overCentavos)}</td>
              <td className="py-1.5 tabular">
                {b.rateBp === 0 && b.baseCentavos === 0
                  ? "None"
                  : `${b.baseCentavos ? `${peso(b.baseCentavos)} + ` : ""}${pct(b.rateBp)} of the excess over ${peso(b.overCentavos)}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NewVersionDialog({
  today,
  kind,
  label,
  from,
  dayTypes,
  onClose,
  onDone,
}: {
  today: string;
  kind: Kind;
  label: string;
  from: unknown;
  dayTypes: { key: string; label: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [sourceNote, setSourceNote] = useState("");
  const [values, setValues] = useState<Record<string, string>>(() => initialValues(kind, from, dayTypes));
  const [brackets, setBrackets] = useState<{ over: string; base: string; rate: string }[]>(() =>
    kind.startsWith("withholding")
      ? (
          (from as { brackets: Bracket[] } | undefined)?.brackets ?? [{ overCentavos: 0, baseCentavos: 0, rateBp: 0 }]
        ).map((b) => ({
          over: toInput(b.overCentavos),
          base: toInput(b.baseCentavos),
          rate: toInput(b.rateBp),
        }))
      : [],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  function build(): unknown | null {
    const bad = Object.entries(values).find(([, v]) => !validNumber(v));
    if (bad) return null;
    if (kind === "rules") {
      return {
        multipliersBp: Object.fromEntries(
          dayTypes.map((d) => [
            d.key,
            { regular: fromInput(values[`${d.key}.regular`]), overtime: fromInput(values[`${d.key}.overtime`]) },
          ]),
        ),
        nightDiffBp: fromInput(values.nightDiffBp),
        unworkedRegularHolidayBp: fromInput(values.unworkedRegularHolidayBp),
        unworkedSpecialDayBp: fromInput(values.unworkedSpecialDayBp),
      };
    }
    if (kind.startsWith("withholding")) {
      if (brackets.some((b) => !validNumber(b.over) || !validNumber(b.base) || !validNumber(b.rate))) return null;
      return {
        brackets: brackets.map((b) => ({
          overCentavos: fromInput(b.over),
          baseCentavos: fromInput(b.base),
          rateBp: fromInput(b.rate),
        })),
      };
    }
    return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, fromInput(v)]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (sourceNote.trim().length < 3) local.sourceNote = "Say where these values come from.";
    const payload = build();
    if (payload === null) local.form = "Every value must be a number of zero or more.";
    setErrors(local);
    if (Object.keys(local).length) return;
    setPending(true);
    try {
      await api("/api/payroll/tables", { body: { kind, effectiveFrom, sourceNote: sourceNote.trim(), data: payload } });
      toast.success("New version added.");
      onClose();
      onDone();
    } catch (err) {
      setErrors({ form: err instanceof ApiError ? err.message : "Something went wrong." });
    } finally {
      setPending(false);
    }
  }

  const input = (key: string, labelText: string, unit: Unit) => (
    <FormField key={key} id={`v-${key}`} label={`${labelText} (${unit === "pct" ? "%" : "₱"})`}>
      <Input
        id={`v-${key}`}
        inputMode="decimal"
        value={values[key]}
        onChange={(e) => setValues({ ...values, [key]: e.target.value })}
      />
    </FormField>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form noValidate onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>New version: {label}</DialogTitle>
            <DialogDescription>
              Starts from the current values. Earlier versions are kept, and periods ending before the start date keep
              using them.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField id="vfrom" label="Applies from" required>
              <Input id="vfrom" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
            </FormField>
            <FormField id="vnote" label="Source" required error={errors.sourceNote} hint="e.g. SSS Circular 2025-001">
              <Input id="vnote" value={sourceNote} onChange={(e) => setSourceNote(e.target.value)} />
            </FormField>
          </div>
          {kind === "rules" && (
            <div className="grid gap-3">
              {dayTypes.map((d) => (
                <fieldset key={d.key} className="grid grid-cols-2 gap-3 rounded-xl border p-3">
                  <legend className="px-1 text-sm font-medium">{d.label}</legend>
                  {input(`${d.key}.regular`, "First 8 hours", "pct")}
                  {input(`${d.key}.overtime`, "Overtime", "pct")}
                </fieldset>
              ))}
              <div className="grid gap-3 sm:grid-cols-3">
                {input("nightDiffBp", "Night differential", "pct")}
                {input("unworkedRegularHolidayBp", "Unworked regular holiday", "pct")}
                {input("unworkedSpecialDayBp", "Unworked special day", "pct")}
              </div>
            </div>
          )}
          {(kind === "sss" || kind === "philhealth" || kind === "pagibig") && (
            <div className="grid gap-3 sm:grid-cols-2">{FIELDS[kind].map((f) => input(f.path, f.label, f.unit))}</div>
          )}
          {kind.startsWith("withholding") && (
            <div className="grid gap-2">
              <div className="grid grid-cols-[1fr_1fr_6rem_2.5rem] gap-2 text-xs font-medium text-muted-foreground">
                <span>Over (₱)</span>
                <span>Fixed tax (₱)</span>
                <span>Rate (%)</span>
                <span />
              </div>
              {brackets.map((b, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_6rem_2.5rem] gap-2">
                  {(["over", "base", "rate"] as const).map((k) => (
                    <Input
                      key={k}
                      aria-label={`Bracket ${i + 1} ${k === "over" ? "over" : k === "base" ? "fixed tax" : "rate"}`}
                      inputMode="decimal"
                      value={b[k]}
                      onChange={(e) =>
                        setBrackets(brackets.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))
                      }
                    />
                  ))}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove bracket ${i + 1}`}
                    disabled={brackets.length === 1}
                    onClick={() => setBrackets(brackets.filter((_, j) => j !== i))}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => setBrackets([...brackets, { over: "", base: "", rate: "" }])}
              >
                <Plus /> Add bracket
              </Button>
            </div>
          )}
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
              Add version
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function initialValues(kind: Kind, from: unknown, dayTypes: { key: string }[]): Record<string, string> {
  if (kind === "rules") {
    const r = from as RuleData | undefined;
    const out: Record<string, string> = {};
    for (const d of dayTypes) {
      out[`${d.key}.regular`] = r ? toInput(r.multipliersBp[d.key].regular) : "";
      out[`${d.key}.overtime`] = r ? toInput(r.multipliersBp[d.key].overtime) : "";
    }
    out.nightDiffBp = r ? toInput(r.nightDiffBp) : "";
    out.unworkedRegularHolidayBp = r ? toInput(r.unworkedRegularHolidayBp) : "";
    out.unworkedSpecialDayBp = r ? toInput(r.unworkedSpecialDayBp) : "";
    return out;
  }
  if (kind === "sss" || kind === "philhealth" || kind === "pagibig") {
    const d = (from ?? {}) as Record<string, number>;
    return Object.fromEntries(FIELDS[kind].map((f) => [f.path, d[f.path] === undefined ? "" : toInput(d[f.path])]));
  }
  return {};
}
