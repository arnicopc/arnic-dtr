"use client";

import { DataTable, type DataColumn } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { PERMISSIONS, type Permission } from "@/lib/permissions-catalogue";

type Person = {
  id: string;
  name: string;
  username: string | null;
  isSuperuser: boolean;
  active: boolean;
  grants: { permission: Permission; workplaceName: string; grantedBy: string; grantedAt: string }[];
};

/** Groups a person's grants as "Permission: Workplace A, Workplace B". */
function summarise(grants: Person["grants"]) {
  const byPerm = new Map<Permission, string[]>();
  for (const g of grants) byPerm.set(g.permission, [...(byPerm.get(g.permission) ?? []), g.workplaceName]);
  return [...byPerm.entries()];
}

const columns: DataColumn<Person>[] = [
  {
    id: "name",
    header: "Person",
    cell: (p) => (
      <span>
        <span className="font-medium">{p.name}</span>
        <span className="block text-xs text-muted-foreground">{p.username}</span>
      </span>
    ),
    sortValue: (p) => p.name,
    searchText: (p) => `${p.name} ${p.username ?? ""}`,
  },
  {
    id: "access",
    header: "Access",
    cell: (p) =>
      p.isSuperuser ? (
        <StatusBadge status="corrected" label="Superuser: everything, everywhere" />
      ) : (
        <ul className="grid gap-0.5 text-sm">
          {summarise(p.grants).map(([perm, places]) => (
            <li key={perm}>
              <span className="font-medium">{PERMISSIONS[perm].label}</span>
              <span className="text-muted-foreground"> · {places.join(", ")}</span>
            </li>
          ))}
        </ul>
      ),
    searchText: (p) =>
      p.isSuperuser
        ? "superuser"
        : p.grants.map((g) => `${PERMISSIONS[g.permission].label} ${g.workplaceName}`).join(" "),
    sortValue: (p) => (p.isSuperuser ? 1000 : p.grants.length),
  },
  {
    id: "status",
    header: "Status",
    cell: (p) =>
      p.active ? <StatusBadge status="approved" label="Active" /> : <StatusBadge status="voided" label="Deactivated" />,
  },
];

export function AccessTable({ people }: { people: Person[] }) {
  return (
    <DataTable
      data={people}
      columns={columns}
      getRowId={(p) => p.id}
      searchPlaceholder="Search people or permissions"
      emptyTitle="Nobody has extra access"
      initialSort={{ id: "access", desc: true }}
      pageSize={50}
    />
  );
}
