import { route, parseJson } from "@/server/http";
import { z } from "zod";
import { acceptNotice } from "@/server/services/admin";

const body = z.object({ version: z.string().min(1) });

export const POST = route(
  async (req, { actor, meta }) => {
    const { version } = await parseJson(req, body);
    await acceptNotice({ actor, meta }, version);
    return { ok: true };
  },
  { skipNotice: true },
);
