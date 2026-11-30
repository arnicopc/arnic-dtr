import { route } from "@/server/http";
import { listLongOpenShifts } from "@/server/services/review";

export const GET = route(async (_req, { actor, meta }) => ({ shifts: await listLongOpenShifts({ actor, meta }) }));
