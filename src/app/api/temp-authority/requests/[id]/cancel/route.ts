import { route } from "@/server/http";
import { cancelOwnRequest } from "@/server/services/temp-authority";

export const POST = route<{ id: string }>(async (_req, { actor, meta, params }) => ({
  request: await cancelOwnRequest({ actor, meta }, params.id),
}));
