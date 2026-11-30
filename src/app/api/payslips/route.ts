import { route } from "@/server/http";
import { myPayslips } from "@/server/services/payslips";

export const GET = route(async (_req, { actor, meta }) => ({ payslips: await myPayslips({ actor, meta }) }));
