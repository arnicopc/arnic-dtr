import { route, parseJson } from "@/server/http";
import { createHoliday, holidaySchema, listHolidays } from "@/server/services/schedules";

export const GET = route(async (req, { actor, meta }) => {
  const year = Number(new URL(req.url).searchParams.get("year")) || new Date().getUTCFullYear();
  return { holidays: await listHolidays({ actor, meta }, year) };
});

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { holiday: await createHoliday({ actor, meta }, await parseJson(req, holidaySchema)) },
    { status: 201 },
  ),
);
