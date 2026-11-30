import { route } from "@/server/http";
import { getRun } from "@/server/services/payroll-runs";

export const GET = route<{ id: string }>(async (_req, { actor, meta, params }) => getRun({ actor, meta }, params.id));
