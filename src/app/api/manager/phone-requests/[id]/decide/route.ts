import { route, parseJson } from "@/server/http";
import { decidePhoneRequest, decidePhoneSchema } from "@/server/services/device-registrations";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => ({
  request: await decidePhoneRequest({ actor, meta }, params.id, await parseJson(req, decidePhoneSchema)),
}));
