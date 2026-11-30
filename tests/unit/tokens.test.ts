import { describe, expect, it } from "vitest";
import { signToken, verifyToken, windowAt, type TokenKeys } from "@/server/tokens";

const keys: TokenKeys = {
  active: "k2",
  keys: new Map([
    ["k2", "second-secret-second-secret-second-secret"],
    ["k1", "first-secret-first-secret-first-secret-00"],
  ]),
};
const timing = { windowS: 30, overlapS: 10 };
const SESSION = "6f1c1a52-6a7e-4a2c-9b1e-3c0d7b9f4a11";
const windowStart = new Date(Math.floor(Date.UTC(2026, 10, 3, 8, 0, 0) / 30000) * 30000);
const plus = (s: number) => new Date(windowStart.getTime() + s * 1000);

describe("QR tokens", () => {
  it("accepts a token from the current window", () => {
    const { token } = signToken(keys, SESSION, plus(3), timing);
    expect(verifyToken(keys, token, plus(29), timing)).toMatchObject({ ok: true, sessionId: SESSION });
  });

  it.each([
    [9, true],
    [10, true],
    [11, false],
  ])("previous window at %ss into the next window → accepted=%s", (into, accepted) => {
    const { token } = signToken(keys, SESSION, plus(5), timing);
    const result = verifyToken(keys, token, plus(30 + into), timing);
    expect(result.ok).toBe(accepted);
    if (!accepted) expect(result).toMatchObject({ ok: false, reason: "expired" });
  });

  it("rejects a token two windows old even at the start of the window", () => {
    const { token } = signToken(keys, SESSION, plus(5), timing);
    expect(verifyToken(keys, token, plus(60), timing)).toMatchObject({ ok: false, reason: "expired" });
  });

  it("rejects a tampered MAC or session", () => {
    const { token } = signToken(keys, SESSION, plus(5), timing);
    const parts = token.split(".");
    const otherSession = Buffer.from("00000000-0000-0000-0000-000000000000").toString("base64url");
    expect(
      verifyToken(keys, [parts[0], parts[1], otherSession, parts[3], parts[4]].join("."), plus(6), timing),
    ).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    const flipped = parts[4].slice(0, -2) + (parts[4].endsWith("AA") ? "BB" : "AA");
    expect(verifyToken(keys, [...parts.slice(0, 4), flipped].join("."), plus(6), timing).ok).toBe(false);
  });

  it("rejects a forged future window", () => {
    const { token } = signToken(keys, SESSION, plus(5), timing);
    const parts = token.split(".");
    parts[3] = String(Number(parts[3]) + 1);
    expect(verifyToken(keys, parts.join("."), plus(35), timing)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("rejects unknown key ids and malformed input", () => {
    const { token } = signToken(keys, SESSION, plus(5), timing);
    expect(verifyToken(keys, token.replace(".k2.", ".k9."), plus(6), timing).ok).toBe(false);
    expect(verifyToken(keys, "not-a-token", plus(6), timing).ok).toBe(false);
    expect(verifyToken(keys, "v1.k2.x.y.z", plus(6), timing).ok).toBe(false);
  });

  it("still verifies tokens signed with an older key during rotation", () => {
    const old: TokenKeys = { active: "k1", keys: keys.keys };
    const { token } = signToken(old, SESSION, plus(5), timing);
    expect(verifyToken(keys, token, plus(6), timing).ok).toBe(true);
  });

  it("reports seconds until expiry", () => {
    expect(signToken(keys, SESSION, plus(12), timing).expiresIn).toBe(18);
    expect(windowAt(plus(29), 30)).toBe(windowAt(plus(0), 30));
  });
});
