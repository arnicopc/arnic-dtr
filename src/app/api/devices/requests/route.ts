import { route, parseJson } from "@/server/http";
import { requestPhoneChange, requestPhoneSchema } from "@/server/services/device-registrations";

export const POST = route(async (req, { actor, meta }) =>
  Response.json(await requestPhoneChange({ actor, meta }, await parseJson(req, requestPhoneSchema)), { status: 201 }),
);
