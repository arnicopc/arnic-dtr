import { peso } from "@/lib/gov-ids";
import { COMPANY_NAME } from "@/lib/company";
import { cn } from "@/lib/utils";
import { dateLabel, minutesLabel } from "@/components/timesheet";
import type { PayslipDetail } from "@/server/services/payslips";

const fullDate = (d: string) => dateLabel(d, { month: "long", day: "numeric", year: "numeric" });
const short = (d: string) => dateLabel(d, { month: "short", day: "numeric" });

function quantity(l: PayslipDetail["lines"][number]) {
  if (l.quantity === null || l.unit === null) return "";
  if (l.unit === "minutes") return `${l.quantity} min`;
  if (l.unit === "hours") return `${l.quantity} h`;
  return `${l.quantity} day${l.quantity === 1 ? "" : "s"}`;
}

function LineTable({
  title,
  lines,
  totalLabel,
  total,
}: {
  title: string;
  lines: PayslipDetail["lines"];
  totalLabel: string;
  total: number;
}) {
  return (
    <section aria-label={title} className="grid content-start gap-1">
      <h3 className="border-b pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
      <table className="w-full text-sm">
        <tbody>
          {lines.length === 0 && (
            <tr>
              <td className="py-1 text-muted-foreground">None</td>
            </tr>
          )}
          {lines.map((l, i) => (
            <tr key={`${l.code}-${i}`} className="align-top">
              <td className="py-1 pr-2">{l.label}</td>
              <td className="py-1 pr-2 text-right whitespace-nowrap text-muted-foreground tabular">{quantity(l)}</td>
              <td className="py-1 text-right whitespace-nowrap tabular">{peso(l.amountCentavos)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t font-semibold">
            <td className="pt-2 pr-3" colSpan={2}>
              {totalLabel}
            </td>
            <td className="pt-2 text-right tabular">{peso(total)}</td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

/** The payslip as employees and payroll staff see it, on screen and printed. */
export function Payslip({ slip, className }: { slip: PayslipDetail; className?: string }) {
  const e = slip.employee;
  const earnings = slip.lines.filter((l) => l.section === "earning");
  const deductions = slip.lines.filter((l) => l.section === "deduction");
  const employer = slip.lines.filter((l) => l.section === "employer");
  const notes = slip.lines.filter((l) => l.section === "info");
  const d = slip.daily.filter((x) => x.employed);
  const worked = d.filter((x) => x.regularMinutes > 0).length;
  const leaveDays = d.reduce((s, x) => s + x.leaveMinutes, 0) / 480;
  const late = d.filter((x) => x.lateMinutes > 0);
  const sum = (k: "lateMinutes" | "undertimeMinutes" | "overtimeMinutes" | "nightMinutes") =>
    d.reduce((s, x) => s + x[k], 0);
  const thirteenth = slip.run.kind === "thirteenth_month";

  return (
    <article
      className={cn(
        "payslip grid gap-5 rounded-2xl border bg-card p-4 text-card-foreground sm:p-6 print:rounded-none print:border-0 print:p-0",
        className,
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
        <div>
          <p className="text-lg font-bold tracking-tight">{COMPANY_NAME}</p>
          <p className="text-sm text-muted-foreground">{thirteenth ? "13th-month pay" : "Payslip"}</p>
        </div>
        <div className="text-right text-sm">
          <p>
            <span className="text-muted-foreground">Period </span>
            <span className="font-semibold">
              {thirteenth
                ? `Year ${slip.run.startsOn.slice(0, 4)}`
                : `${short(slip.run.startsOn)} – ${fullDate(slip.run.endsOn)}`}
            </span>
          </p>
          <p>
            <span className="text-muted-foreground">Pay date </span>
            <span className="font-semibold">{fullDate(slip.run.payDate)}</span>
          </p>
          {!slip.released && <p className="font-semibold text-status-unverified">Not released yet</p>}
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        {(
          [
            ["Employee", `${e.employeeCode} · ${e.fullName}`],
            ["Department", e.departmentName ?? "–"],
            ["Designation", e.designation ?? "–"],
            ["Workplace", e.workplaceName ?? "–"],
            ["Daily rate", slip.dailyRates.length ? slip.dailyRates.map((r) => peso(r)).join(", ") : "–"],
            ["Tax status", e.taxStatus === "minimum_wage" ? "Minimum wage earner" : "Regular"],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>

      {!thirteenth && (
        <section
          aria-label="Attendance"
          className="rounded-xl bg-muted px-4 py-3 text-sm print:bg-transparent print:px-0"
        >
          <span className="font-semibold">Attendance: </span>
          {worked} day{worked === 1 ? "" : "s"} worked · {leaveDays} paid leave · late {late.length}× (
          {minutesLabel(sum("lateMinutes"))}) · undertime {minutesLabel(sum("undertimeMinutes"))} · overtime{" "}
          {minutesLabel(sum("overtimeMinutes"))} · night {minutesLabel(sum("nightMinutes"))}
        </section>
      )}

      <div className="grid gap-5 sm:grid-cols-2 print:grid-cols-2">
        <LineTable title="Earnings" lines={earnings} totalLabel="Gross earnings" total={slip.totals.grossCentavos} />
        <LineTable
          title="Deductions"
          lines={deductions}
          totalLabel="Total deductions"
          total={slip.totals.deductionsCentavos}
        />
      </div>

      <div className="flex items-center justify-between rounded-xl border-2 border-primary/30 px-4 py-3">
        <span className="font-semibold">Net pay</span>
        <span className="text-xl font-bold tabular">{peso(slip.totals.netCentavos)}</span>
      </div>

      <div className="grid gap-3 text-sm sm:grid-cols-2 print:grid-cols-2">
        {employer.length > 0 && (
          <p>
            <span className="text-muted-foreground">Employer share: </span>
            {employer.map((l) => `${l.label.replace(" employer", "")} ${peso(l.amountCentavos)}`).join(" · ")}
          </p>
        )}
        <p>
          <span className="text-muted-foreground">Year to date: </span>
          gross {peso(slip.ytd.grossCentavos)} · tax {peso(slip.ytd.taxCentavos)} · SSS {peso(slip.ytd.sssEeCentavos)} ·
          PhilHealth {peso(slip.ytd.philhealthEeCentavos)} · Pag-IBIG {peso(slip.ytd.pagibigEeCentavos)}
        </p>
      </div>
      {(slip.contributionMode === "half" || notes.length > 0) && (
        <ul className="grid gap-1 text-xs text-muted-foreground">
          {slip.contributionMode === "half" && (
            <li>
              Contributions marked ½ month are half of the estimate for the month; the month&apos;s second payslip
              settles the balance on actual pay.
            </li>
          )}
          {notes.map((n) => (
            <li key={n.code}>
              {n.label}: {peso(n.amountCentavos)}
            </li>
          ))}
        </ul>
      )}

      {!thirteenth && d.length > 0 && (
        <>
          <details className="text-sm print:hidden">
            <summary className="cursor-pointer font-medium text-primary">Day-by-day breakdown</summary>
            <DayTable days={d} />
          </details>
          <section aria-hidden className="hidden text-sm print:block">
            <h3 className="mb-1 font-semibold">Day-by-day breakdown</h3>
            <DayTable days={d} />
          </section>
        </>
      )}
    </article>
  );
}

function DayTable({ days }: { days: PayslipDetail["daily"] }) {
  return (
    <div className="mt-2 overflow-x-auto" tabIndex={0} role="region" aria-label="Day-by-day breakdown">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1 pr-3 font-medium">Date</th>
            <th className="py-1 pr-3 font-medium">Worked</th>
            <th className="py-1 pr-3 font-medium">Late</th>
            <th className="py-1 pr-3 font-medium">Undertime</th>
            <th className="py-1 pr-3 font-medium">Overtime</th>
            <th className="py-1 pr-3 font-medium">Night</th>
            <th className="py-1 font-medium">Notes</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {days.map((x) => (
            <tr key={x.date}>
              <td className="py-1 pr-3 whitespace-nowrap">{dateLabel(x.date)}</td>
              <td className="py-1 pr-3 tabular">{x.regularMinutes ? minutesLabel(x.regularMinutes) : "–"}</td>
              <td className="py-1 pr-3 tabular">{x.lateMinutes ? `${x.lateMinutes} min` : "–"}</td>
              <td className="py-1 pr-3 tabular">{x.undertimeMinutes ? `${x.undertimeMinutes} min` : "–"}</td>
              <td className="py-1 pr-3 tabular">{x.overtimeMinutes ? minutesLabel(x.overtimeMinutes) : "–"}</td>
              <td className="py-1 pr-3 tabular">{x.nightMinutes ? minutesLabel(x.nightMinutes) : "–"}</td>
              <td className="py-1 text-muted-foreground">
                {[
                  x.dayType === "rest_day" ? "Rest day" : x.dayType && x.dayType !== "ordinary" ? "Holiday" : null,
                  x.leaveMinutes ? "Paid leave" : null,
                  x.holidayPaid ? "Holiday pay" : null,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
