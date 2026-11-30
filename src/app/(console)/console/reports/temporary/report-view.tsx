"use client";

import { usePathname, useRouter } from "next/navigation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataTable, type DataColumn } from "@/components/data-table";
import { TimeDisplay } from "@/components/time";

type Row = {
  id: string;
  type: string;
  at: string;
  employeeName: string;
  verifierName: string;
  approverName: string;
  originalLeadName: string | null;
  workplaceName: string;
  timezone: string;
  authorityStartsAt: string | null;
  authorityEndsAt: string | null;
};

const columns: DataColumn<Row>[] = [
  {
    id: "at",
    header: "When",
    cell: (r) => <TimeDisplay value={r.at} timeZone={r.timezone} format="datetime" />,
    sortValue: (r) => new Date(r.at),
  },
  {
    id: "employee",
    header: "Employee",
    cell: (r) => <span className="font-medium">{r.employeeName}</span>,
    sortValue: (r) => r.employeeName,
    searchText: (r) => r.employeeName,
  },
  {
    id: "type",
    header: "Action",
    cell: (r) => (r.type === "clock_in" ? "Clock-in" : "Clock-out"),
    sortValue: (r) => r.type,
  },
  {
    id: "verifier",
    header: "Temporary verifier",
    cell: (r) => r.verifierName,
    sortValue: (r) => r.verifierName,
    searchText: (r) => r.verifierName,
  },
  {
    id: "approver",
    header: "Approved by",
    cell: (r) => r.approverName,
    sortValue: (r) => r.approverName,
    searchText: (r) => r.approverName,
  },
  { id: "lead", header: "Original lead", cell: (r) => r.originalLeadName ?? "–" },
  {
    id: "window",
    header: "Authority window",
    cell: (r) =>
      r.authorityStartsAt && r.authorityEndsAt ? (
        <span className="tabular text-muted-foreground">
          <TimeDisplay value={r.authorityStartsAt} timeZone={r.timezone} />–
          <TimeDisplay value={r.authorityEndsAt} timeZone={r.timezone} />
        </span>
      ) : (
        "–"
      ),
  },
  { id: "workplace", header: "Workplace", cell: (r) => r.workplaceName, searchText: (r) => r.workplaceName },
];

export function ReportView({ rows, days }: { rows: Row[]; days: number }) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <DataTable
      data={rows}
      columns={columns}
      getRowId={(r) => r.id}
      searchPlaceholder="Search people or workplace"
      emptyTitle="No temporarily verified attendance"
      emptyDescription={`Nothing in the last ${days} days.`}
      initialSort={{ id: "at", desc: true }}
      pageSize={50}
      toolbar={
        <Select value={String(days)} onValueChange={(v) => router.push(`${pathname}?days=${v}`)}>
          <SelectTrigger className="w-40" aria-label="Period">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="1">Today</SelectItem>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
          </SelectContent>
        </Select>
      }
    />
  );
}
