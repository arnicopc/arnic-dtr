"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { toast } from "sonner";
import { Hourglass, MonitorSmartphone, ShieldCheck, Square, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { ServerClock, TimeDisplay } from "@/components/time";
import { api, ApiError } from "@/lib/api-client";
import { requestLocation } from "@/lib/geolocation";
import { formatTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useTicker } from "@/lib/use-ticker";
import { Roster } from "./roster";

type ActiveSessionData = {
  id: string;
  workplaceId: string;
  workplaceName: string;
  timezone: string;
  authorityType: "duty" | "temporary" | "manager" | "store_device";
  authorityEndsAt: string;
};

const AUTHORITY_LABEL = {
  duty: "Lead on Duty",
  temporary: "Temporary verifier",
  manager: "Manager",
  store_device: "Store device",
} as const;

const noopSubscribe = () => () => {};

/** Keeps the screen awake while the QR code is shown. Reports false when the browser can't. */
export function useWakeLock(enabled: boolean) {
  const supported = useSyncExternalStore(
    noopSubscribe,
    () => "wakeLock" in navigator,
    () => true,
  );
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled || !supported) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = () =>
      navigator.wakeLock.request("screen").then(
        (l) => {
          lock = l;
        },
        () => !cancelled && setFailed(true),
      );
    const onVisible = () => document.visibilityState === "visible" && void acquire();
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => {});
    };
  }, [enabled, supported]);
  return supported && !failed;
}

export function CountdownRing({ remaining, total }: { remaining: number; total: number }) {
  const r = 18;
  const c = 2 * Math.PI * r;
  const fraction = Math.max(0, Math.min(1, remaining / total));
  return (
    <span
      className="relative inline-grid size-11 place-items-center"
      aria-label={`New code in ${remaining} seconds`}
      role="timer"
    >
      <svg viewBox="0 0 44 44" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="22" cy="22" r={r} fill="none" stroke="currentColor" strokeWidth="4" className="text-muted" />
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - fraction)}
          className="text-primary transition-[stroke-dashoffset] duration-1000 ease-linear"
        />
      </svg>
      <span className="text-xs font-semibold tabular">{remaining}</span>
    </span>
  );
}

export function ActiveSession({
  session,
  approverName,
  pollS,
  serverTime,
}: {
  session: ActiveSessionData;
  approverName: string | null;
  pollS: number;
  serverTime: string;
}) {
  const router = useRouter();
  const [qr, setQr] = useState<{ dataUrl: string; expiresAt: number; total: number } | null>(null);
  const [offsetMs, setOffsetMs] = useState(0);
  const [ended, setEnded] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const wakeLockSupported = useWakeLock(!ended);
  const tick = useTicker(250, new Date(serverTime).getTime());

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const res = await api<{ url: string; expiresIn: number; serverTime: string }>(`/api/sessions/${session.id}/qr`);
        const dataUrl = await QRCode.toDataURL(res.url, {
          margin: 2,
          width: 640,
          errorCorrectionLevel: "M",
          color: { dark: "#000000", light: "#ffffff" },
        });
        if (cancelled) return;
        setOffsetMs(new Date(res.serverTime).getTime() - Date.now());
        setQr({ dataUrl, expiresAt: Date.now() + res.expiresIn * 1000, total: 30 });
        setProblem(null);
        timer = setTimeout(load, res.expiresIn * 1000 + 150);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && ["AUTHORITY_EXPIRED", "SESSION_INACTIVE", "NOT_FOUND"].includes(err.code)) {
          setEnded(true);
          setProblem(err.message);
          router.refresh();
          return;
        }
        setProblem(err instanceof ApiError ? err.message : "Couldn't refresh the code. Retrying…");
        timer = setTimeout(load, 3000);
      }
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [session.id, router]);

  const remaining = qr ? Math.max(0, Math.ceil((qr.expiresAt - tick) / 1000)) : 0;
  const minutesLeft = (new Date(session.authorityEndsAt).getTime() - (tick + offsetMs)) / 60000;
  const endingSoon = minutesLeft <= 5;
  const Icon = session.authorityType === "temporary" ? Hourglass : ShieldCheck;

  return (
    <div className="grid gap-4">
      <section
        aria-live="polite"
        className={cn(
          "flex items-start gap-3 rounded-2xl border p-3 text-sm",
          endingSoon
            ? "border-status-unverified/40 bg-status-unverified-soft text-status-unverified"
            : session.authorityType === "temporary"
              ? "border-status-temporary/30 bg-status-temporary-soft"
              : "bg-card",
        )}
      >
        {endingSoon ? (
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
        ) : (
          <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
        )}
        <p className="flex-1">
          <strong>{AUTHORITY_LABEL[session.authorityType]}</strong> at {session.workplaceName} until{" "}
          <TimeDisplay value={session.authorityEndsAt} timeZone={session.timezone} className="font-semibold" />
          {approverName && <> · approved by {approverName}</>}
          {endingSoon && minutesLeft > 0 && <> · ends in {Math.max(1, Math.round(minutesLeft))} min</>}
        </p>
      </section>

      <section
        aria-label="Attendance QR code"
        className="grid justify-items-center gap-3 rounded-2xl border bg-card p-4"
      >
        <div className="relative w-full max-w-sm overflow-hidden rounded-2xl bg-qr-surface p-3 shadow-inner">
          {qr && !ended ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qr.dataUrl}
              alt="Attendance QR code. Ask employees to scan it with their phone camera."
              className="aspect-square w-full"
            />
          ) : (
            <div className="grid aspect-square w-full place-items-center text-sm text-black/60">
              {ended ? "Session ended" : "Loading code…"}
            </div>
          )}
        </div>
        <div className="flex w-full max-w-sm items-center justify-between gap-3">
          {qr && !ended ? <CountdownRing remaining={remaining} total={qr.total} /> : <span className="size-11" />}
          <div className="text-right text-sm leading-tight">
            <p className="text-muted-foreground">Server time</p>
            <ServerClock
              serverTime={serverTime}
              timeZone={session.timezone}
              seconds
              className="text-lg font-semibold"
            />
          </div>
        </div>
        {problem && (
          <p role="alert" className="text-sm text-status-flagged">
            {problem}
          </p>
        )}
        {!wakeLockSupported && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <MonitorSmartphone aria-hidden className="size-4" /> Keep your screen on while employees scan.
          </p>
        )}
      </section>

      <Roster sessionId={session.id} timeZone={session.timezone} pollS={pollS} canFlag />

      <Button variant="outline" size="lg" onClick={() => setEndOpen(true)}>
        <Square /> End session
      </Button>
      <ConfirmDialog
        open={endOpen}
        onOpenChange={setEndOpen}
        title="End this verification session?"
        consequence="Your code stops working immediately. Employees will need another verifier to clock in or out."
        confirmLabel="End session"
        destructive
        onConfirm={async () => {
          await api(`/api/sessions/${session.id}/end`, { method: "POST" });
          toast.success("Session ended.");
          router.refresh();
        }}
      />
    </div>
  );
}

type StartOption = {
  workplaceId: string;
  workplaceName: string;
  kind: "duty" | "temporary" | "manager";
  endsAt: string | null;
};

export function StartSession({ options, timeZone }: { options: StartOption[]; timeZone: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start(o: StartOption) {
    if (pending) return;
    setPending(o.workplaceId);
    setError(null);
    const loc = await requestLocation(6000);
    try {
      const res = await api<{ flags: string[] }>("/api/sessions", {
        body: { workplaceId: o.workplaceId, location: loc.status === "ok" ? loc.location : null },
      });
      if (res.flags.includes("verifier_outside_geofence")) {
        toast.warning(
          "Session started. Your location is outside the workplace area, so it has been flagged for review.",
        );
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't start the session. Please try again.");
      setPending(null);
    }
  }

  return (
    <section className="grid gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Verify attendance</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Start a session to show a QR code that employees scan to clock in or out.
        </p>
      </div>
      {options.map((o) => (
        <div key={o.workplaceId + o.kind} className="flex items-center gap-3 rounded-2xl border bg-card p-4">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{o.workplaceName}</p>
            <p className="text-sm text-muted-foreground">
              {AUTHORITY_LABEL[o.kind]}
              {o.endsAt && <> · until {formatTime(o.endsAt, timeZone)}</>}
            </p>
          </div>
          <SubmitButton pending={pending === o.workplaceId} pendingLabel="Starting…" onClick={() => void start(o)}>
            Start
          </SubmitButton>
        </div>
      ))}
      {error && (
        <p role="alert" className="text-sm text-status-flagged">
          {error}
        </p>
      )}
      <p className="px-1 text-xs text-muted-foreground">
        Your location is checked once when you start, to confirm you&apos;re on site.
      </p>
    </section>
  );
}
