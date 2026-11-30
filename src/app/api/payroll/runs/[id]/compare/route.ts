import { z } from "zod";
import { route, parseJson } from "@/server/http";
import { compareWithOldSystem } from "@/server/services/payroll-reports";

const body = z.object({ csv: z.string().min(1).max(2_000_000) });

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const { csv } = await parseJson(req, body);
  return compareWithOldSystem({ actor, meta }, params.id, csv);
});
