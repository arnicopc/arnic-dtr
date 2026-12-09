import { parseJson, route } from "@/server/http";
import { setStoreDeviceEnabled, storeDeviceReasonSchema } from "@/server/services/store-devices";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) =>
  setStoreDeviceEnabled({ actor, meta }, params.id, false, await parseJson(req, storeDeviceReasonSchema)),
);
