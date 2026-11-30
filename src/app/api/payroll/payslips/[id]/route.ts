import { route } from "@/server/http";
import { getPayslip } from "@/server/services/payslips";

export const GET = route<{ id: string }>(async (_req, { actor, meta, params }) =>
  getPayslip({ actor, meta }, params.id),
);
