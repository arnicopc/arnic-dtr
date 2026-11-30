import { route } from "@/server/http";
import { withdrawOvertime } from "@/server/services/overtime";

export const POST = route<{ id: string }>(async (_req, { actor, meta, params }) => ({
  request: await withdrawOvertime({ actor, meta }, params.id),
}));
