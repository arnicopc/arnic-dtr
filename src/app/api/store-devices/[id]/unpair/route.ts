import { parseJson, route } from "@/server/http";
import { storeDeviceReasonSchema, unpairStoreDevice } from "@/server/services/store-devices";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) =>
  unpairStoreDevice({ actor, meta }, params.id, await parseJson(req, storeDeviceReasonSchema)),
);
