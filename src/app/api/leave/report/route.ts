import { route } from "@/server/http";
import { csvResponse } from "@/server/csv-response";
import { leaveOverview } from "@/server/services/leave";
import { toCsv } from "@/server/services/payroll-reports";

export const GET = route(async (req, { actor, meta }) => {
  const year = Number(new URL(req.url).searchParams.get("year")) || new Date().getUTCFullYear();
  const data = await leaveOverview({ actor, meta }, year);
  const types = data.types.filter((t) => t.countsAgainstBalance);
  return csvResponse(
    `leave-balances-${year}.csv`,
    toCsv(
      [
        "Name",
        "Username",
        "Workplace",
        ...types.flatMap((t) => [`${t.label} credit`, `${t.label} used`, `${t.label} remaining`]),
      ],
      data.people.map((p) => [
        p.name,
        p.username,
        p.workplaceName,
        ...types.flatMap((t) => {
          const b = p.balances.find((x) => x.type === t.code)!;
          return [b.credit, b.used, b.remaining];
        }),
      ]),
    ),
  );
});
