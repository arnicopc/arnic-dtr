import { route, parseJson } from "@/server/http";
import { removePhoneRegistration, removePhoneSchema } from "@/server/services/device-registrations";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) =>
  removePhoneRegistration({ actor, meta }, params.id, await parseJson(req, removePhoneSchema)),
);
