"use client";

import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { MonitorSmartphone, Store, TriangleAlert } from "lucide-react";
import { ServerClock } from "@/components/time";
import { api, ApiError } from "@/lib/api-client";
import { requestLocation } from "@/lib/geolocation";
import { useTicker } from "@/lib/use-ticker";
import { CountdownRing, useWakeLock } from "@/app/(app)/verify/session-panels";
import { Roster } from "@/app/(app)/verify/roster";

type StoreSession = {
  id: string;
  workplaceName: string;
  timezone: string;
  deviceName: string;
  authorityEndsAt: string;
};

type Phase =
  | { name: "starting" }
  | { name: "running"; session: StoreSession }
  | { name: "not_paired"; message: string }
  | { name: "error"; message: string };

const POLL_S = 10;

/** Starts or resumes the store device's session, keeps the QR code fresh, and restarts after the time limit. */
export function StoreQr() {
  const [phase, setPhase] = useState<Phase>({ name: "starting" });
  const [qr, setQr] = useState<{ dataUrl: string; expiresAt: number; serverTime: string } | null>(null);
  const [restarts, setRestarts] = useState(0);
  const wakeLockSupported = useWakeLock(phase.name === "running");
  const tick = useTicker(250);
  const sessionId = phase.name === "running" ? phase.session.id : null;
  const restart = useCallback(() => setRestarts((n) => n + 1), []);

  // Start (or resume) the session; runs again after each time limit.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loc = await requestLocation(8000);
      try {
        const res = await api<{ session: StoreSession }>("/api/store/session", {
          body: { location: loc.status === "ok" ? loc.location : null },
        });
        if (!cancelled) setPhase({ name: "running", session: res.session });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.code === "UNAUTHENTICATED") {
          setPhase({ name: "not_paired", message: err.message });
        } else {
          setPhase({ name: "error", message: err instanceof ApiError ? err.message : "Couldn't start. Retrying…" });
          setTimeout(() => !cancelled && restart(), 5000);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [restarts, restart]);

  // Keep the QR code fresh while the session runs.
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const res = await api<{ url: string; expiresIn: number; serverTime: string; sessionId: string }>(
          "/api/store/qr",
        );
        const dataUrl = await QRCode.toDataURL(res.url, {
          margin: 2,
          width: 720,
          errorCorrectionLevel: "M",
          color: { dark: "#000000", light: "#ffffff" },
        });
        if (cancelled) return;
        if (res.sessionId !== sessionId) {
          restart();
          return;
        }
        setQr({ dataUrl, expiresAt: Date.now() + res.expiresIn * 1000, serverTime: res.serverTime });
        timer = setTimeout(load, res.expiresIn * 1000 + 150);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.code === "UNAUTHENTICATED") {
          setPhase({ name: "not_paired", message: err.message });
          return;
        }
        if (err instanceof ApiError && ["SESSION_INACTIVE", "AUTHORITY_EXPIRED"].includes(err.code)) {
          setQr(null);
          restart();
          return;
        }
        timer = setTimeout(load, 3000);
      }
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [sessionId, restart]);

  if (phase.name === "not_paired") {
    return (
      <section className="mt-16 grid justify-items-center gap-3 rounded-2xl border bg-card p-8 text-center">
        <Store aria-hidden className="size-10 text-muted-foreground" />
        <h1 className="text-2xl font-semibold tracking-tight">This computer isn&apos;t set up as a store device.</h1>
        <p className="max-w-md text-muted-foreground">
          A manager can set it up: sign in on this computer, open <strong>Store devices</strong> in the back office and
          choose <strong>Set up this computer</strong>. Until then, employees here can record an exception clock-out.
        </p>
      </section>
    );
  }

  const running = phase.name === "running" ? phase.session : null;
  const remaining = qr ? Math.max(0, Math.ceil((qr.expiresAt - tick) / 1000)) : 0;

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-sm text-muted-foreground">Store device{running && ` · ${running.deviceName}`}</p>
          <h1 className="text-2xl font-semibold tracking-tight">
            {running ? running.workplaceName : "Starting the store QR code…"}
          </h1>
        </div>
        {qr && running && (
          <div className="text-right text-sm leading-tight">
            <p className="text-muted-foreground">Server time</p>
            <ServerClock
              key={qr.serverTime}
              serverTime={qr.serverTime}
              timeZone={running.timezone}
              seconds
              className="text-2xl font-semibold"
            />
          </div>
        )}
      </header>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <section
          aria-label="Attendance QR code"
          className="grid justify-items-center gap-3 rounded-2xl border bg-card p-4"
        >
          <p className="text-center text-lg font-medium">Scan with your phone camera to clock in or out</p>
          <div className="w-full max-w-lg overflow-hidden rounded-2xl bg-qr-surface p-3 shadow-inner">
            {qr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qr.dataUrl}
                alt="Attendance QR code. Scan it with your phone camera to clock in or out."
                className="aspect-square w-full"
              />
            ) : (
              <div className="grid aspect-square w-full place-items-center text-sm text-black/60">Loading code…</div>
            )}
          </div>
          {qr && <CountdownRing remaining={remaining} total={30} />}
          {phase.name === "error" && (
            <p role="alert" className="flex items-center gap-2 text-sm text-status-flagged">
              <TriangleAlert aria-hidden className="size-4" /> {phase.message}
            </p>
          )}
          {!wakeLockSupported && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <MonitorSmartphone aria-hidden className="size-4" /> Keep this computer awake and the page open.
            </p>
          )}
        </section>

        {running && (
          <Roster sessionId={running.id} timeZone={running.timezone} pollS={POLL_S} endpoint="/api/store/roster" />
        )}
      </div>
    </>
  );
}
