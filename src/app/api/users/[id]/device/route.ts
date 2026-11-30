import { route } from "@/server/http";
import { phoneHistory } from "@/server/services/device-registrations";

export const GET = route<{ id: string }>(async (_req, { actor, meta, params }) => ({
  phone: await phoneHistory({ actor, meta }, params.id),
}));
