"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataTable, type DataColumn } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { dateLabel, minutesLabel, periodIssues } from "@/components/timesheet";
import type { TimesheetTotals } from "@/server/timesheets/compute";

type Row = {
  id: string;
  name: string;
  username: string | null;
  workplaceName: string | null;
  scheduledDays: number;
  totals: TimesheetTotals;
};

export function TimesheetsView({
  period,
  previousFrom,
  nextFrom,
  workplaces,
  workplaceId,
  rows,
}: {
  period: { from: string; to: string };
  previousFrom: string;
  nextFrom: string | null;
  workplaces: { id: string; name: string }[];
  workplaceId: string | null;
  rows: Row[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const href = (from: string, wp: string | null = workplaceId) =>
    `${pathname}?from=${from}${wp ? `&workplace=${wp}` : ""}`;

  const columns: DataColumn<Row>[] = [
    {
      id: "name",
      header: "Employee",
      cell: (r) => (
        <span>
          <span className="font-medium">{r.name}</span>
          <span className="block text-xs text-muted-foreground">
            {r.username}
            {r.workplaceName && ` · ${r.workplaceName}`}
          </span>
        </span>
      ),
      sortValue: (r) => r.name,
      searchText: (r) => `${r.name} ${r.username ?? ""} ${r.workplaceName ?? ""}`,
    },
    {
      id: "days",
      header: "Days worked",
      cell: (r) => (
        <span className="tabular">
          {r.totals.daysWorked}
          <span className="text-muted-foreground"> / {r.scheduledDays}</span>
        </span>
      ),
      sortValue: (r) => r.totals.daysWorked,
    },
    {
      id: "absent",
      header: "Absent",
      cell: (r) => <span className="tabular">{r.totals.absences}</span>,
      sortValue: (r) => r.totals.absences,
    },
    {
      id: "late",
      header: "Late",
      cell: (r) => (
        <span className="tabular">
          {r.totals.lateCount ? `${r.totals.lateCount}× · ${minutesLabel(r.totals.lateMinutes)}` : "–"}
        </span>
      ),
      sortValue: (r) => r.totals.lateMinutes,
    },
    {
      id: "undertime",
      header: "Undertime",
      cell: (r) => (
        <span className="tabular">{r.totals.undertimeMinutes ? minutesLabel(r.totals.undertimeMinutes) : "–"}</span>
      ),
      sortValue: (r) => r.totals.undertimeMinutes,
    },
    {
      id: "ot",
      header: "Overtime",
      cell: (r) => (
        <span className="tabular">{r.totals.overtimeMinutes ? minutesLabel(r.totals.overtimeMinutes) : "–"}</span>
      ),
      sortValue: (r) => r.totals.overtimeMinutes,
    },
    {
      id: "night",
      header: "Night",
      cell: (r) => <span className="tabular">{r.totals.nightMinutes ? minutesLabel(r.totals.nightMinutes) : "–"}</span>,
      sortValue: (r) => r.totals.nightMinutes,
    },
    {
      id: "leave",
      header: "Paid leave",
      cell: (r) => <span className="tabular">{r.totals.paidLeaveDays || "–"}</span>,
      sortValue: (r) => r.totals.paidLeaveDays,
    },
    {
      id: "issues",
      header: "Needs attention",
      cell: (r) => {
        const issues = periodIssues(r.totals);
        if (r.scheduledDays === 0) return <StatusBadge status="unverified" label="No schedule" />;
        return issues.length ? (
          <span className="grid gap-1">
            {issues.map((i) => (
              <StatusBadge key={i} status="flagged" label={i} />
            ))}
          </span>
        ) : (
          <StatusBadge status="verified" label="Ready" />
        );
      },
      sortValue: (r) => (r.scheduledDays === 0 ? 99 : periodIssues(r.totals).length),
    },
  ];

  return (
    <DataTable
      data={rows}
      columns={columns}
      getRowId={(r) => r.id}
      onRowClick={(r) => router.push(`/console/timesheets/${r.id}?from=${period.from}`)}
      searchPlaceholder="Search employee"
      emptyTitle="No employees"
      emptyDescription="No active employees are based at the workplaces you can see."
      initialSort={{ id: "issues", desc: true }}
      toolbar={
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="icon" aria-label="Previous period">
            <Link href={href(previousFrom)}>
              <ChevronLeft />
            </Link>
          </Button>
          <span className="min-w-36 text-center text-sm font-medium">
            {dateLabel(period.from, { month: "short", day: "numeric" })} –{" "}
            {dateLabel(period.to, { month: "short", day: "numeric", year: "numeric" })}
          </span>
          {nextFrom ? (
            <Button asChild variant="outline" size="icon" aria-label="Next period">
              <Link href={href(nextFrom)}>
                <ChevronRight />
              </Link>
            </Button>
          ) : (
            <Button variant="outline" size="icon" aria-label="Next period" disabled>
              <ChevronRight />
            </Button>
          )}
          {workplaces.length > 1 && (
            <Select
              value={workplaceId ?? "all"}
              onValueChange={(v) => router.push(href(period.from, v === "all" ? null : v))}
            >
              <SelectTrigger className="w-44" aria-label="Workplace">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All workplaces</SelectItem>
                {workplaces.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      }
    />
  );
}
