"use client";

import { DataTable, type DataColumn } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { TimeDisplay } from "@/components/time";

type Row = {
  id: string;
  employeeName: string;
  employeeNo: string | null;
  workplaceName: string;
  timezone: string;
  since: string;
  hours: number;
};

const columns: DataColumn<Row>[] = [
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
    id: "workplace",
    header: "Workplace",
    cell: (r) => r.workplaceName,
    sortValue: (r) => r.workplaceName,
    searchText: (r) => r.workplaceName,
  },
  {
    id: "since",
    header: "Clocked in",
    cell: (r) => <TimeDisplay value={r.since} timeZone={r.timezone} format="datetime" />,
    sortValue: (r) => new Date(r.since),
  },
  {
    id: "hours",
    header: "Open for",
    cell: (r) => <StatusBadge status="flagged" label={`${Math.floor(r.hours)} h`} />,
    sortValue: (r) => r.hours,
  },
];

export function OpenShiftsTable({ rows }: { rows: Row[] }) {
  return (
    <DataTable
      data={rows}
      columns={columns}
      getRowId={(r) => r.id}
      searchPlaceholder="Search employee"
      emptyTitle="No long open shifts"
      emptyDescription="Everyone who clocked in has clocked out within the limit."
      initialSort={{ id: "hours", desc: true }}
    />
  );
}
