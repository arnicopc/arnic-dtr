import { z } from "zod";
import { route, parseJson } from "@/server/http";
import { listOpenings, saveOpening, type openingSchema } from "@/server/services/opening-balances";

export const GET = route(async (req, { actor, meta }) => {
  const year = Number(new URL(req.url).searchParams.get("year")) || new Date().getUTCFullYear();
  return { rows: await listOpenings({ actor, meta }, year) };
});

// The service converts pesos to centavos, so the body goes to it unparsed: parsing here first would convert twice.
export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { entry: await saveOpening({ actor, meta }, (await parseJson(req, z.unknown())) as z.input<typeof openingSchema>) },
    { status: 201 },
  ),
);
