import { parseJson, route } from "@/server/http";
import { renameStoreDevice, renameStoreDeviceSchema } from "@/server/services/store-devices";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) =>
  renameStoreDevice({ actor, meta }, params.id, await parseJson(req, renameStoreDeviceSchema)),
);
