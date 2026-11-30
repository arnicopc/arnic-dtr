import { route } from "@/server/http";
import { cancelPhoneRequest } from "@/server/services/device-registrations";

export const POST = route<{ id: string }>(async (_req, { actor, meta, params }) =>
  cancelPhoneRequest({ actor, meta }, params.id),
);
