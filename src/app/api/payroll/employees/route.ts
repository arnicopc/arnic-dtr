import { route } from "@/server/http";
import { listPayRecords } from "@/server/services/pay-records";

export const GET = route(async (_req, { actor, meta }) => ({ employees: await listPayRecords({ actor, meta }) }));
