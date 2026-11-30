import { route } from "@/server/http";
import { listPhoneRequests } from "@/server/services/device-registrations";

export const GET = route(async (_req, { actor, meta }) => ({ requests: await listPhoneRequests({ actor, meta }) }));
