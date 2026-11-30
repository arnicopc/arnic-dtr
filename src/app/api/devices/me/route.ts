import { route } from "@/server/http";
import { myPhoneStatus } from "@/server/services/device-registrations";

export const GET = route(async (_req, { actor, meta }) => ({ phone: await myPhoneStatus({ actor, meta }) }));
