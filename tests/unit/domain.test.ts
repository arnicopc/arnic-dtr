import { describe, expect, it } from "vitest";
import { distanceMeters, evaluateGeofence } from "@/lib/geo";
import { effectiveEvents, sequenceAlternates, stateFromEvents } from "@/server/attendance/state";
import { dutyWindow, isDutyActive, isGrantActive } from "@/server/authority";
import { formatTime, localDateKey, startOfLocalDay, zonedWallTimeToUtc } from "@/lib/time";
import type { AttendanceEvent, DutyAssignment, TempVerifierGrant } from "@/server/db/schema";

const d = (iso: string) => new Date(iso);

function ev(
  id: string,
  type: "clock_in" | "clock_out" | "void",
  effective: string,
  extra: Partial<AttendanceEvent> = {},
): AttendanceEvent {
  return {
    id,
    eventType: type,
    effectiveAt: d(effective),
    recordedAt: d(effective),
    voidsEventId: null,
    ...extra,
  } as AttendanceEvent;
}

describe("geofence", () => {
  const wp = { latitude: 14.5547, longitude: 121.0244, geofenceRadiusM: 100 };
  it("measures distance", () => {
    expect(distanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeGreaterThan(111_000);
    expect(distanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeLessThan(111_400);
  });
  it("classifies inside, outside and unavailable", () => {
    expect(evaluateGeofence({ lat: 14.5548, lng: 121.0245 }, wp).status).toBe("inside");
    const far = evaluateGeofence({ lat: 14.5583, lng: 121.0244 }, wp);
    expect(far.status).toBe("outside");
    expect(far.band).toBe("100-500m");
    expect(evaluateGeofence(null, wp)).toEqual({ status: "unavailable", distanceM: null, band: "unknown" });
  });
});

describe("attendance state", () => {
  it("is out with no events and in after a clock-in", () => {
    expect(stateFromEvents([]).state).toBe("out");
    const s = stateFromEvents([ev("a", "clock_in", "2026-11-03T00:00:00Z")]);
    expect(s.state).toBe("in");
    expect(s.openClockIn?.id).toBe("a");
  });

  it("ignores voided events and void markers", () => {
    const events = [
      ev("a", "clock_in", "2026-11-03T00:00:00Z"),
      ev("b", "clock_out", "2026-11-03T09:00:00Z"),
      ev("v", "void", "2026-11-03T09:00:00Z", { voidsEventId: "b" }),
    ];
    expect(effectiveEvents(events).map((e) => e.id)).toEqual(["a"]);
    expect(stateFromEvents(events).state).toBe("in");
  });

  it("orders by effective time so backdated corrections land in sequence", () => {
    const events = [
      ev("in1", "clock_in", "2026-11-02T00:00:00Z"),
      ev("in2", "clock_in", "2026-11-03T00:00:00Z"),
      ev("out1", "clock_out", "2026-11-02T09:00:00Z", { recordedAt: d("2026-11-03T05:00:00Z") }),
    ];
    expect(sequenceAlternates(events)).toBe(true);
    expect(stateFromEvents(events).state).toBe("in");
  });

  it("detects broken sequences", () => {
    expect(
      sequenceAlternates([ev("a", "clock_in", "2026-11-03T00:00:00Z"), ev("b", "clock_in", "2026-11-03T01:00:00Z")]),
    ).toBe(false);
    expect(sequenceAlternates([ev("a", "clock_out", "2026-11-03T00:00:00Z")])).toBe(false);
  });
});

describe("authority windows", () => {
  const duty = {
    startsAt: d("2026-11-03T00:00:00Z"),
    endsAt: d("2026-11-03T09:00:00Z"),
    cancelledAt: null,
  } as DutyAssignment;
  it("opens grace minutes early and closes at the end", () => {
    expect(dutyWindow(duty, 15).from.toISOString()).toBe("2026-11-02T23:45:00.000Z");
    expect(isDutyActive(duty, d("2026-11-02T23:50:00Z"), 15)).toBe(true);
    expect(isDutyActive(duty, d("2026-11-02T23:40:00Z"), 15)).toBe(false);
    expect(isDutyActive(duty, d("2026-11-03T08:59:59Z"), 15)).toBe(true);
    expect(isDutyActive(duty, d("2026-11-03T09:00:00Z"), 15)).toBe(false);
  });
  it("gives a cancelled duty no authority", () => {
    expect(isDutyActive({ ...duty, cancelledAt: d("2026-11-02T00:00:00Z") }, d("2026-11-03T01:00:00Z"), 15)).toBe(
      false,
    );
  });
  it("handles duties crossing midnight", () => {
    const night = {
      startsAt: d("2026-11-03T14:00:00Z"),
      endsAt: d("2026-11-03T23:00:00Z"),
      cancelledAt: null,
    } as DutyAssignment;
    expect(isDutyActive(night, d("2026-11-03T16:30:00Z"), 15)).toBe(true);
  });
  it("treats grants as active only when approved, unrevoked and within the window", () => {
    const grant = {
      status: "approved",
      revokedAt: null,
      validFrom: d("2026-11-03T01:00:00Z"),
      validUntil: d("2026-11-03T01:30:00Z"),
    } as TempVerifierGrant;
    expect(isGrantActive(grant, d("2026-11-03T01:29:59Z"))).toBe(true);
    expect(isGrantActive(grant, d("2026-11-03T01:30:00Z"))).toBe(false);
    expect(isGrantActive({ ...grant, revokedAt: d("2026-11-03T01:10:00Z") }, d("2026-11-03T01:15:00Z"))).toBe(false);
    expect(isGrantActive({ ...grant, status: "pending" }, d("2026-11-03T01:15:00Z"))).toBe(false);
  });
});

describe("time zones", () => {
  it("formats in the workplace zone", () => {
    expect(formatTime("2026-11-03T00:30:00Z", "Asia/Manila")).toMatch(/8:30/);
    expect(localDateKey("2026-11-03T17:00:00Z", "Asia/Manila")).toBe("2026-11-04");
  });
  it("finds local midnight", () => {
    expect(startOfLocalDay(d("2026-11-03T05:00:00Z"), "Asia/Manila").toISOString()).toBe("2026-11-02T16:00:00.000Z");
  });
  it("converts wall-clock input to UTC", () => {
    expect(zonedWallTimeToUtc("2026-11-03T08:02", "Asia/Manila").toISOString()).toBe("2026-11-03T00:02:00.000Z");
  });
});
