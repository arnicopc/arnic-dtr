import { route } from "@/server/http";
import { fail } from "@/server/errors";
import { getUserPhoto } from "@/server/services/admin";

export const GET = route<{ id: string }>(async (_req, { params }) => {
  const photo = await getUserPhoto(params.id);
  if (!photo) fail("NOT_FOUND", "No photo.");
  return new Response(new Uint8Array(photo.data), {
    headers: { "content-type": photo.contentType, "cache-control": "private, max-age=300" },
  });
});
