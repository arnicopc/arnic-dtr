import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { loadActor, type Actor, type ActorOptions } from "./actor";

/**
 * For server components: loads the signed-in actor and sends them to sign-in, two-factor setup
 * or the privacy notice when a gate applies. Must run inside a <Suspense> boundary.
 */
export async function pageActor(opts: ActorOptions & { allow?: (actor: Actor) => boolean } = {}): Promise<Actor> {
  const { gate, actor } = await loadActor(await headers(), opts);
  if (gate === "unauthenticated") redirect("/sign-in");
  if (gate === "two_factor") redirect("/security/two-factor");
  if (gate === "notice") redirect("/privacy-notice");
  if (opts.allow && !opts.allow(actor!)) redirect("/");
  return actor!;
}
