import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { user } from "@/server/db/schema";
import { auth } from "@/server/auth/auth";
import { createUserRecord, createUserSchema } from "@/server/services/admin";

afterAll(() => closeDb());

const PASSWORD = "Correct-Horse-42";

/** HTTP status the sign-in endpoint produces; errors raised by our before-hook surface as thrown APIErrors. */
async function signIn(username: string, password: string) {
  try {
    const res = await auth.api.signInUsername({
      body: { username, password },
      headers: new Headers({ "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200)}` }),
      asResponse: true,
    });
    return res.status;
  } catch (err) {
    return (err as { statusCode?: number }).statusCode ?? 500;
  }
}

async function makeAccount() {
  const username = `auth-${randomUUID().slice(0, 8)}`;
  const row = await createUserRecord(db, createUserSchema.parse({ username, name: "Auth Test", password: PASSWORD }));
  return { username, id: row.id };
}

describe("sign-in", () => {
  it("accepts the right password and rejects a wrong one", async () => {
    const { username } = await makeAccount();
    expect(await signIn(username, PASSWORD)).toBe(200);
    expect(await signIn(username, "wrong-password-1")).toBe(401);
  });

  it("locks the account after repeated failures, even for the right password", async () => {
    const { username } = await makeAccount();
    for (let i = 0; i < 5; i++) expect(await signIn(username, `wrong-${i}-password`)).toBe(401);
    expect(await signIn(username, PASSWORD)).toBe(429);
  });

  it("refuses deactivated accounts", async () => {
    const { username, id } = await makeAccount();
    await db.update(user).set({ active: false }).where(eq(user.id, id));
    expect(await signIn(username, PASSWORD)).not.toBe(200);
  });
});
