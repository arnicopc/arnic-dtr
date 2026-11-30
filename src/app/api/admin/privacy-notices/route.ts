import { route, parseJson } from "@/server/http";
import { assertCan } from "@/server/access";
import { db } from "@/server/db";
import { listNotices, noticeSchema, publishNotice } from "@/server/services/admin";

export const GET = route(async (_req, { actor }) => {
  await assertCan(db, actor.id, "privacy.manage");
  return { notices: await listNotices() };
});

export const POST = route(async (req, { actor, meta }) =>
  Response.json({ notice: await publishNotice({ actor, meta }, await parseJson(req, noticeSchema)) }, { status: 201 }),
);
