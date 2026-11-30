import { afterEach, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/server/errors";

afterEach(() => vi.restoreAllMocks());

describe("error logging", () => {
  it("never writes query parameters such as coordinates, nonces or tokens to the log", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const leaky = Object.assign(
      new Error(
        "Failed query: insert into attendance_evidence values ($1,$2)\nparams: 14.5547,121.0244,nonce-ABC123secret,v1.k1.token",
      ),
      { name: "DrizzleQueryError", cause: { code: "23505", constraint: "scan_nonce_hash", table: "scan_attempts" } },
    );
    const res = errorResponse(leaky);
    expect(res.status).toBe(500);
    const body = await res.json();
    const logged = JSON.stringify(spy.mock.calls);
    for (const secret of ["14.5547", "121.0244", "nonce-ABC123secret", "v1.k1.token", "params"]) {
      expect(logged).not.toContain(secret);
      expect(JSON.stringify(body)).not.toContain(secret);
    }
    expect(logged).toContain("scan_nonce_hash");
    expect(logged).toContain("23505");
  });
});
