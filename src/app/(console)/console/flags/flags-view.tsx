"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { Eye, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { DataTable, type DataColumn } from "@/components/data-table";
import { ViewOnlyNotice } from "@/components/states";
import { inScope, isEmptyScope, type ClientScope } from "@/lib/scope";
import { FormField, describedBy } from "@/components/form-field";
import { SubmitButton } from "@/components/feedback";
import { FLAG_LABELS, StatusBadge, verifierStatus, type StatusKey } from "@/components/status-badge";
import { TimeDisplay } from "@/components/time";
import { api, ApiError } from "@/lib/api-client";
import { tzAbbrev, zonedWallTimeToUtc } from "@/lib/time";

type Row = {
  id: string;
  type: string;
  status: string;
  informational: boolean;
  origin: string;
  note: string | null;
  createdAt: string;
  resolutionReason: string | null;
  employeeId: string;
  employeeName: string;
  employeeNo: string | null;
  workplaceId: string;
  workplaceName: string;
  timezone: string;
  event: {
    id: string;
    type: string;
    at: string;
    verificationStatus: string;
    verifierType: string | null;
    geoStatus: string | null;
    distanceBand: string | null;
    exceptionReason: string | null;
  } | null;
  isSelf: boolean;
};

type Evidence = {
  geoStatus: string | null;
  distanceBand: string | null;
  purged: boolean;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  distanceM: number | null;
  ip: string | null;
  userAgent: string | null;
  deviceId: string | null;
  capturedAt: string | null;
};

const EXCEPTION_TYPES = new Set(["exception_clock_out", "exception_clock_in"]);

export function FlagsView({
  rows,
  filters,
  decideScope,
  evidenceScope,
}: {
  rows: Row[];
  filters: { status: string; type: string; info: boolean };
  decideScope: ClientScope;
  evidenceScope: ClientScope;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [selected, setSelected] = useState<Row | null>(null);

  function setFilter(next: Partial<typeof filters>) {
    const f = { ...filters, ...next };
    const qs = new URLSearchParams();
    if (f.status !== "open") qs.set("status", f.status);
    if (f.type) qs.set("type", f.type);
    if (f.info) qs.set("info", "1");
    router.push(`${pathname}${qs.size ? `?${qs}` : ""}`);
  }

  const columns: DataColumn<Row>[] = [
    {
      id: "type",
      header: "Flag",
      cell: (r) => (
        <StatusBadge
          status={r.status === "open" ? "flagged" : (r.status as StatusKey)}
          label={FLAG_LABELS[r.type] ?? r.type}
        />
      ),
      sortValue: (r) => r.type,
      searchText: (r) => FLAG_LABELS[r.type] ?? r.type,
    },
    {
      id: "employee",
      header: "Employee",
      cell: (r) => (
        <span>
          <span className="font-medium">{r.employeeName}</span>
          <span className="block text-xs text-muted-foreground">{r.employeeNo}</span>
        </span>
      ),
      sortValue: (r) => r.employeeName,
      searchText: (r) => `${r.employeeName} ${r.employeeNo ?? ""}`,
    },
    {
      id: "event",
      header: "Attendance",
      cell: (r) =>
        r.event ? (
          <span className="tabular">
            {r.event.type === "clock_in" ? "In" : r.event.type === "clock_out" ? "Out" : "Void"}{" "}
            <TimeDisplay value={r.event.at} timeZone={r.timezone} format="datetime" />
          </span>
        ) : (
          <span className="text-muted-foreground">Session</span>
        ),
      sortValue: (r) => (r.event ? new Date(r.event.at) : null),
    },
    {
      id: "workplace",
      header: "Workplace",
      cell: (r) => r.workplaceName,
      sortValue: (r) => r.workplaceName,
      searchText: (r) => r.workplaceName,
    },
    {
      id: "raised",
      header: "Raised",
      cell: (r) => (
        <TimeDisplay value={r.createdAt} timeZone={r.timezone} format="datetime" className="text-muted-foreground" />
      ),
      sortValue: (r) => new Date(r.createdAt),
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
        searchPlaceholder="Search employee or flag"
        emptyTitle={filters.status === "open" ? "No open flags" : "No flags match"}
        emptyDescription={filters.status === "open" ? "Everything has been reviewed." : "Try another filter."}
        initialSort={{ id: "raised", desc: true }}
        toolbar={
          <>
            <Select value={filters.status} onValueChange={(v) => setFilter({ status: v })}>
              <SelectTrigger className="w-36" aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="open">Open</SelectItem>
                <SelectItem value="upheld">Upheld</SelectItem>
                <SelectItem value="dismissed">Dismissed</SelectItem>
                <SelectItem value="all">All</SelectItem>
              </SelectContent>
            </Select>
            <Select value={filters.type || "any"} onValueChange={(v) => setFilter({ type: v === "any" ? "" : v })}>
              <SelectTrigger className="w-52" aria-label="Flag type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">All types</SelectItem>
                {Object.entries(FLAG_LABELS).map(([k, v]) => (
                  <SelectItem key={k} value={k}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Label className="flex items-center gap-2 text-sm font-normal">
              <Checkbox checked={filters.info} onCheckedChange={(c) => setFilter({ info: c === true })} />
              Include informational
            </Label>
          </>
        }
      />
      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {selected && (
            <FlagDetail
              row={selected}
              canDecide={inScope(decideScope, selected.workplaceId)}
              canSeeEvidence={inScope(evidenceScope, selected.workplaceId)}
              onDone={() => {
                setSelected(null);
                router.refresh();
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function FlagDetail({
  row,
  onDone,
  canDecide,
  canSeeEvidence,
}: {
  row: Row;
  onDone: () => void;
  canDecide: boolean;
  canSeeEvidence: boolean;
}) {
  const [decision, setDecision] = useState<"upheld" | "dismissed">("upheld");
  const [reason, setReason] = useState("");
  const [correctedAt, setCorrectedAt] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [evidence, setEvidence] = useState<Evidence | "loading" | null>(null);
  const isException = EXCEPTION_TYPES.has(row.type);
  const v = verifierStatus(row.event?.verifierType);

  async function loadEvidence() {
    if (!row.event) return;
    setEvidence("loading");
    try {
      setEvidence(await api<Evidence>(`/api/manager/events/${row.event.id}/evidence`));
    } catch (err) {
      setEvidence(null);
      toast.error(err instanceof ApiError ? err.message : "Couldn't load evidence.");
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setErrors({ reason: "A reason is required." });
      return;
    }
    setPending(true);
    try {
      await api(`/api/manager/flags/${row.id}/resolve`, {
        body: {
          decision,
          reason: reason.trim(),
          correctedAt:
            isException && decision === "dismissed" && correctedAt
              ? zonedWallTimeToUtc(correctedAt, row.timezone).toISOString()
              : null,
        },
      });
      toast.success(decision === "upheld" ? "Flag upheld." : "Flag dismissed.");
      onDone();
    } catch (err) {
      setPending(false);
      setErrors({ form: err instanceof ApiError ? err.message : "Something went wrong. Please try again." });
    }
  }

  return (
    <>
      <SheetHeader>
        <SheetTitle>{FLAG_LABELS[row.type] ?? row.type}</SheetTitle>
        <SheetDescription>
          {row.employeeName} · {row.workplaceName}
        </SheetDescription>
      </SheetHeader>
      <div className="grid gap-5 px-4 pb-6">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Status</dt>
          <dd>
            <StatusBadge status={row.status as StatusKey} />
          </dd>
          {row.event && (
            <>
              <dt className="text-muted-foreground">Attendance</dt>
              <dd>
                {row.event.type === "clock_in" ? "Clock-in" : "Clock-out"}{" "}
                <TimeDisplay value={row.event.at} timeZone={row.timezone} format="datetime" showZone />
              </dd>
              <dt className="text-muted-foreground">Verification</dt>
              <dd className="flex flex-wrap gap-1.5">
                <StatusBadge
                  status={
                    row.event.verificationStatus === "verified"
                      ? "verified"
                      : row.event.verificationStatus === "unverified"
                        ? "unverified"
                        : "corrected"
                  }
                />
                {v && <StatusBadge status={v} />}
              </dd>
              <dt className="text-muted-foreground">Location</dt>
              <dd>
                {row.event.geoStatus ? (
                  <StatusBadge
                    status={row.event.geoStatus as StatusKey}
                    label={`${row.event.geoStatus === "unavailable" ? "No GPS" : row.event.geoStatus} (${row.event.distanceBand})`}
                  />
                ) : (
                  "–"
                )}
              </dd>
            </>
          )}
          {row.event?.exceptionReason && (
            <>
              <dt className="text-muted-foreground">Employee&apos;s reason</dt>
              <dd>{row.event.exceptionReason}</dd>
            </>
          )}
          {row.note && (
            <>
              <dt className="text-muted-foreground">Note</dt>
              <dd>{row.note}</dd>
            </>
          )}
          {row.resolutionReason && (
            <>
              <dt className="text-muted-foreground">Decision</dt>
              <dd>{row.resolutionReason}</dd>
            </>
          )}
        </dl>

        {row.event && (
          <section className="grid gap-2 rounded-xl border p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Evidence</p>
              {evidence === null && canSeeEvidence && (
                <Button size="sm" variant="outline" onClick={() => void loadEvidence()}>
                  <Eye /> Show
                </Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {!canSeeEvidence
                ? "Exact location and device details are visible only to the employee and people with evidence access."
                : "Viewing location and device details is recorded in the audit log."}
            </p>
            {evidence === "loading" && <LoaderCircle aria-label="Loading" className="size-4 animate-spin" />}
            {evidence &&
              evidence !== "loading" &&
              (evidence.purged ? (
                <p className="text-sm text-muted-foreground">Raw evidence was deleted under the retention policy.</p>
              ) : (
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">Coordinates</dt>
                  <dd className="font-mono text-xs">
                    {evidence.latitude != null
                      ? `${evidence.latitude.toFixed(5)}, ${evidence.longitude!.toFixed(5)}`
                      : "Not shared"}
                  </dd>
                  <dt className="text-muted-foreground">Distance</dt>
                  <dd>
                    {evidence.distanceM != null
                      ? `${Math.round(evidence.distanceM)} m (±${Math.round(evidence.accuracyM ?? 0)} m)`
                      : "–"}
                  </dd>
                  <dt className="text-muted-foreground">IP address</dt>
                  <dd className="font-mono text-xs">{evidence.ip ?? "–"}</dd>
                  <dt className="text-muted-foreground">Device</dt>
                  <dd className="font-mono text-xs break-all">{evidence.deviceId?.slice(0, 8) ?? "–"}</dd>
                  <dt className="text-muted-foreground">Browser</dt>
                  <dd className="text-xs break-all">{evidence.userAgent ?? "–"}</dd>
                </dl>
              ))}
          </section>
        )}

        {row.status === "open" &&
          !row.informational &&
          canDecide &&
          (row.isSelf ? (
            <p className="rounded-lg bg-muted p-3 text-sm">
              Another manager must decide this flag because it concerns you or you raised it.
            </p>
          ) : (
            <form onSubmit={submit} className="grid gap-4 border-t pt-4" noValidate>
              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-medium">Decision</legend>
                <RadioGroup
                  value={decision}
                  onValueChange={(v) => setDecision(v as "upheld" | "dismissed")}
                  className="grid grid-cols-2 gap-2"
                >
                  {(
                    [
                      ["upheld", isException ? "Accept as recorded" : "Uphold concern"],
                      ["dismissed", isException ? "Reject and correct" : "Dismiss"],
                    ] as const
                  ).map(([value, label]) => (
                    <Label
                      key={value}
                      htmlFor={`d-${value}`}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border p-3 font-normal has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent"
                    >
                      <RadioGroupItem id={`d-${value}`} value={value} /> {label}
                    </Label>
                  ))}
                </RadioGroup>
              </fieldset>
              {isException && decision === "dismissed" && (
                <FormField
                  id="correctedAt"
                  label={`Correct time (${tzAbbrev(row.timezone)})`}
                  hint="Leave empty to remove the entry without a replacement. The original is kept and marked voided."
                >
                  <Input
                    id="correctedAt"
                    type="datetime-local"
                    value={correctedAt}
                    onChange={(e) => setCorrectedAt(e.target.value)}
                  />
                </FormField>
              )}
              <FormField id="reason" label="Reason" required error={errors.reason}>
                <Textarea
                  id="reason"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  aria-invalid={!!errors.reason}
                  aria-describedby={describedBy("reason", errors.reason)}
                />
              </FormField>
              {errors.form && (
                <p role="alert" className="text-sm text-status-flagged">
                  {errors.form}
                </p>
              )}
              <SubmitButton type="submit" pending={pending}>
                Record decision
              </SubmitButton>
            </form>
          ))}
      </div>
    </>
  );
}
