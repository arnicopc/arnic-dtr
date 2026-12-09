import { parseJson, route } from "@/server/http";
import { createStoreDevice, createStoreDeviceSchema, listStoreDevices } from "@/server/services/store-devices";

export const GET = route(async (_req, { actor, meta }) => ({ devices: await listStoreDevices({ actor, meta }) }));

export const POST = route(async (req, { actor, meta }) =>
  Response.json(await createStoreDevice({ actor, meta }, await parseJson(req, createStoreDeviceSchema)), {
    status: 201,
  }),
);
