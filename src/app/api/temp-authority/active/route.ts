import { route } from "@/server/http";
import { listActiveGrants } from "@/server/services/temp-authority";

export const GET = route(async (_req, { actor, meta }) => ({ grants: await listActiveGrants({ actor, meta }) }));
