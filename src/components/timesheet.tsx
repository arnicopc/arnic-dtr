import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { TimeDisplay } from "@/components/time";
import type { DayResult, TimesheetTotals } from "@/server/timesheets/compute";
import { cn } from "@/lib/utils";

/** 453 → "7h 33m", 45 → "45m", 0 → "0m". */
export function minutesLabel(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h && rest) return `${h}h ${rest}m`;
  if (h) return `${h}h`;
  return `${rest}m`;
}

/** "08:00" → "8:00 AM". */
export function clockLabel(time: string): string {
  const [h, m] = time.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function dateLabel(
  date: string,
  opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" },
) {
  return new Intl.DateTimeFormat("en-PH", { ...opts, timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
}

export function scheduleLabel(day: Pick<DayResult, "schedule">): string {
  const s = day.schedule;
  if (s.kind === "none") return "No schedule";
  if (s.kind === "rest") return "Rest day";
  return `${clockLabel(s.startTime)} – ${clockLabel(s.endTime)}`;
}

const HOLIDAY_LABEL = {
  regular: "Regular holiday",
  double_regular: "Double holiday",
  special_non_working: "Special non-working day",
  special_working: "Special working day",
} as const;

/** Every badge that explains a day, in a fixed order. Colour, icon and words together. */
export function DayBadges({ day, className }: { day: DayResult; className?: string }) {
  const badges: React.ReactNode[] = [];
  if (day.holiday !== "none")
    badges.push(<StatusBadge key="hol" status="holiday" label={HOLIDAY_LABEL[day.holiday]} />);
  if (day.schedule.kind === "rest") badges.push(<StatusBadge key="rest" status="restDay" />);
  if (day.inProgress) badges.push(<StatusBadge key="prog" status="inProgress" />);
  if (day.openShift) badges.push(<StatusBadge key="open" status="openShift" />);
  if (day.absent) badges.push(<StatusBadge key="abs" status="absent" />);
  if (day.leave)
    badges.push(
      <StatusBadge
        key="leave"
        status="leave"
        label={`${day.leave.label}${day.leave.portion === "half" ? " (half day)" : ""}`}
      />,
    );
  if (day.lateMinutes)
    badges.push(<StatusBadge key="late" status="late" label={`Late ${minutesLabel(day.lateMinutes)}`} />);
  if (day.undertimeMinutes)
    badges.push(<StatusBadge key="ut" status="undertime" label={`Undertime ${minutesLabel(day.undertimeMinutes)}`} />);
  if (day.overtimeMinutes)
    badges.push(<StatusBadge key="ot" status="overtime" label={`Overtime ${minutesLabel(day.overtimeMinutes)}`} />);
  const night = day.nightRegularMinutes + day.nightOvertimeMinutes;
  if (night) badges.push(<StatusBadge key="night" status="night" label={`Night ${minutesLabel(night)}`} />);
  if (day.needsApproval) badges.push(<StatusBadge key="appr" status="needsApproval" />);
  else if (day.unpaidExtraMinutes >= 5)
    badges.push(
      <StatusBadge key="extra" status="unpaidTime" label={`Unpaid extra ${minutesLabel(day.unpaidExtraMinutes)}`} />,
    );
  if (day.pendingOvertime) badges.push(<StatusBadge key="pend" status="pending" label="Overtime request pending" />);
  if (!badges.length) return null;
  return <div className={cn("flex flex-wrap gap-1.5", className)}>{badges}</div>;
}

/** One day of a timesheet as a card: schedule, scans, paid time, badges and what to do next. */
export function TimesheetDay({
  day,
  timeZone,
  actions = false,
}: {
  day: DayResult;
  timeZone: string;
  /** Show the employee's shortcuts to request a correction or overtime. */
  actions?: boolean;
}) {
  const worked = day.regularMinutes + day.overtimeMinutes;
  return (
    <article
      className="grid gap-2 px-4 py-3"
      aria-label={dateLabel(day.date, { weekday: "long", month: "long", day: "numeric" })}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold">{dateLabel(day.date)}</h3>
          <p className="text-sm text-muted-foreground">
            {scheduleLabel(day)}
            {day.holidayNames.length > 0 && <> · {day.holidayNames.join(", ")}</>}
          </p>
        </div>
        <p className="shrink-0 text-right text-sm">
          <span className="font-semibold tabular">{worked ? minutesLabel(worked) : "–"}</span>
          {day.leave?.paidMinutes ? (
            <span className="block text-xs text-muted-foreground">+ {minutesLabel(day.leave.paidMinutes)} leave</span>
          ) : null}
        </p>
      </div>
      {day.shifts.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {day.shifts.map((s) => (
            <li key={s.inEventId} className="tabular">
              <span className="text-muted-foreground">In</span> <TimeDisplay value={s.inAt} timeZone={timeZone} />
              {" · "}
              <span className="text-muted-foreground">Out</span>{" "}
              {s.outAt ? <TimeDisplay value={s.outAt} timeZone={timeZone} /> : <span>—</span>}
            </li>
          ))}
        </ul>
      )}
      <DayBadges day={day} />
      {day.holidayPay && (
        <p className="text-sm text-muted-foreground">
          {day.holidayPay.paid ? "Holiday paid. " : "Holiday not paid. "}
          {day.holidayPay.reason}
        </p>
      )}
      {day.notes.map((n) => (
        <p key={n} className="text-sm text-muted-foreground">
          {n}
        </p>
      ))}
      {actions && (day.openShift || day.needsApproval || day.unpaidExtraMinutes >= 15 || day.absent) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium">
          {(day.openShift || day.absent) && (
            <Link
              href={`/corrections/new?kind=add_missing&type=${day.openShift ? "clock_out" : "clock_in"}`}
              className="text-primary underline-offset-4 hover:underline"
            >
              Request a correction
            </Link>
          )}
          {(day.needsApproval || day.unpaidExtraMinutes >= 15) && !day.pendingOvertime && (
            <Link href={`/overtime?date=${day.date}`} className="text-primary underline-offset-4 hover:underline">
              Request overtime
            </Link>
          )}
        </div>
      )}
    </article>
  );
}

/** Period totals as a compact grid of figures. */
export function TotalsGrid({ totals, className }: { totals: TimesheetTotals; className?: string }) {
  const items: [string, string][] = [
    ["Days worked", String(totals.daysWorked)],
    ["Absences", String(totals.absences)],
    ["Late", totals.lateCount ? `${totals.lateCount}× · ${minutesLabel(totals.lateMinutes)}` : "0"],
    ["Undertime", minutesLabel(totals.undertimeMinutes)],
    ["Overtime", minutesLabel(totals.overtimeMinutes)],
    ["Night", minutesLabel(totals.nightMinutes)],
    ["Paid leave", `${totals.paidLeaveDays} day${totals.paidLeaveDays === 1 ? "" : "s"}`],
    ["Paid holidays", String(totals.paidHolidays)],
  ];
  return (
    <dl className={cn("grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4", className)}>
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-semibold tabular">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What still needs attention before the period can be paid. */
export function periodIssues(totals: TimesheetTotals): string[] {
  const out: string[] = [];
  if (totals.openShifts)
    out.push(`${totals.openShifts} open shift${totals.openShifts === 1 ? "" : "s"} need a correction`);
  if (totals.pendingOvertime)
    out.push(
      `${totals.pendingOvertime} day${totals.pendingOvertime === 1 ? "" : "s"} with an overtime request waiting`,
    );
  if (totals.needsApproval)
    out.push(`${totals.needsApproval} day${totals.needsApproval === 1 ? "" : "s"} of rest-day work without approval`);
  return out;
}
