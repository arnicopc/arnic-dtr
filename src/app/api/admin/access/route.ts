import { route } from "@/server/http";
import { listWhoHasAccess } from "@/server/services/access";

export const GET = route(async (_req, { actor, meta }) => ({ people: await listWhoHasAccess({ actor, meta }) }));
