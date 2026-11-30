"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CircleCheckBig, LoaderCircle, MapPin, MapPinOff, RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { ErrorState } from "@/components/states";
import { PersonAvatar } from "@/components/person-avatar";
import { StatusBadge, verifierStatus, FLAG_LABELS } from "@/components/status-badge";
import { TimeDisplay } from "@/components/time";
import { api, ApiError } from "@/lib/api-client";
import { requestLocation, type LocationResult } from "@/lib/geolocation";
import { formatTime } from "@/lib/time";
import { useTicker } from "@/lib/use-ticker";
import { ScanSkeleton } from "./scan-skeleton";

type ScanResponse = {
  nonce: string;
  expiresAt: string;
  serverTime: string;
  suggestedAction: "clock_in" | "clock_out";
  recent: { type: "clock_in" | "clock_out"; at: string; secondsAgo: number } | null;
  cooldownS: number;
  verifier: { id: string; name: string; verifierType: string; authorityEndsAt: string };
  workplace: { id: string; name: string; timezone: string };
};

type ConfirmResponse = {
  duplicate: boolean;
  event: {
    id: string;
    type: "clock_in" | "clock_out";
    at: string;
    reference: string;
    verifier: { id: string; name: string; type: string };
    workplace: { name: string; timezone: string };
    geoStatus: string | null;
  };
  flags: string[];
};

type Phase =
  | { name: "checking" }
  | { name: "confirm"; scan: ScanResponse }
  | { name: "done"; result: ConfirmResponse }
  | { name: "error"; code: string; message: string };

const ERROR_COPY: Record<string, { title: string; next: string }> = {
  QR_EXPIRED: { title: "This code has expired", next: "Scan the code that is on the verifier's screen right now." },
  QR_INVALID: {
    title: "This isn't a DTR attendance code",
    next: "Scan the QR code shown on the verifier's DTR screen.",
  },
  SESSION_INACTIVE: {
    title: "This verifier has stopped verifying",
    next: "Ask a verifier who is on duty to show their code.",
  },
  AUTHORITY_EXPIRED: {
    title: "This verifier can't verify right now",
    next: "Their authority has ended. Ask a verifier who is on duty.",
  },
  SELF_VERIFY: { title: "You can't verify your own attendance", next: "Ask another verifier to show their code." },
  POLICY_DENIED: { title: "This verifier can't verify you", next: "As Lead on Duty, ask another lead or a manager." },
  NONCE_INVALID: { title: "This confirmation expired", next: "Scan the verifier's code again." },
  INVALID_STATE: {
    title: "That doesn't match your current status",
    next: "Go back home to check whether you're clocked in.",
  },
  RATE_LIMITED: { title: "Too many scans", next: "Wait a minute, then scan again." },
  OFFLINE: { title: "You're offline", next: "Your attendance was not recorded. Reconnect and try again." },
};

/** Seconds left until `until`, measured on the server's clock using the offset seen when the scan returned. */
function useCountdown(until: string | null, offsetMs: number) {
  const tick = useTicker(1000);
  if (!until || tick === 0) return null;
  return Math.max(0, Math.round((new Date(until).getTime() - (tick + offsetMs)) / 1000));
}

export function ScanFlow() {
  const params = useSearchParams();
  const token = useRef(params.get("t"));
  const [phase, setPhase] = useState<Phase>({ name: "checking" });
  const [offsetMs, setOffsetMs] = useState(0);
  const [location, setLocation] = useState<LocationResult | "pending">("pending");
  const [confirming, setConfirming] = useState(false);
  const [ackOpen, setAckOpen] = useState(false);
  const [ackMessage, setAckMessage] = useState("");
  const inFlight = useRef(false);
  const started = useRef(false);

  const scan = useCallback(async () => {
    if (!token.current) {
      setPhase({ name: "error", code: "QR_INVALID", message: "No code was found in this link." });
      return;
    }
    setPhase({ name: "checking" });
    try {
      const data = await api<ScanResponse>("/api/scan", { body: { token: token.current } });
      setOffsetMs(new Date(data.serverTime).getTime() - Date.now());
      setPhase({ name: "confirm", scan: data });
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError("INTERNAL", "Something went wrong.", 500);
      setPhase({ name: "error", code: e.code, message: e.message });
    }
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (token.current) window.history.replaceState(null, "", "/scan");
    void scan();
    void requestLocation().then(setLocation);
  }, [scan]);

  const scanData = phase.name === "confirm" ? phase.scan : null;
  const secondsLeft = useCountdown(scanData?.expiresAt ?? null, offsetMs);

  async function confirm(acknowledge = false) {
    if (!scanData || inFlight.current) return;
    inFlight.current = true;
    setConfirming(true);
    try {
      const loc = location === "pending" ? await requestLocation(3000) : location;
      const result = await api<ConfirmResponse>("/api/attendance/confirm", {
        body: {
          nonce: scanData.nonce,
          action: scanData.suggestedAction,
          location: loc.status === "ok" ? loc.location : null,
          acknowledgeQuickReversal: acknowledge || undefined,
        },
      });
      setPhase({ name: "done", result });
    } catch (err) {
      if (err instanceof ApiError && err.code === "QUICK_REVERSAL_ACK_REQUIRED") {
        setAckMessage(err.message);
        setAckOpen(true);
      } else if (err instanceof ApiError && err.code === "OFFLINE") {
        setPhase({ name: "error", code: "OFFLINE", message: err.message });
      } else {
        const e = err instanceof ApiError ? err : new ApiError("INTERNAL", "Something went wrong.", 500);
        setPhase({ name: "error", code: e.code, message: e.message });
      }
    } finally {
      inFlight.current = false;
      setConfirming(false);
    }
  }

  if (phase.name === "checking") return <ScanSkeleton />;

  if (phase.name === "error") {
    const copy = ERROR_COPY[phase.code];
    return (
      <div className="grid gap-4 pt-6">
        <ErrorState
          title={copy?.title ?? "We couldn't record your attendance"}
          description={
            <>
              {copy?.next ?? phase.message}
              {!copy && <span className="mt-1 block text-muted-foreground">{phase.message}</span>}
            </>
          }
        />
        {phase.code === "OFFLINE" && scanData === null && (
          <Button size="lg" variant="outline" onClick={() => void scan()}>
            <RefreshCw /> Try again
          </Button>
        )}
        <Button asChild size="lg" variant="outline">
          <Link href="/">Back to home</Link>
        </Button>
      </div>
    );
  }

  if (phase.name === "done") {
    const { event, duplicate, flags } = phase.result;
    const tz = event.workplace.timezone;
    const vStatus = verifierStatus(event.verifier.type);
    const reviewNotes = flags.filter((f) =>
      ["gps_unavailable", "outside_geofence", "shared_device", "unregistered_device", "long_shift"].includes(f),
    );
    return (
      <div className="grid gap-5 pt-6 text-center" role="status" aria-live="assertive">
        <div className="mx-auto grid size-24 place-items-center rounded-full bg-status-verified-soft">
          <CircleCheckBig aria-hidden className="size-14 text-status-verified" />
        </div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {event.type === "clock_in" ? "Clocked in" : "Clocked out"}{" "}
            <TimeDisplay value={event.at} timeZone={tz} className="text-primary" />
          </h1>
          {duplicate && (
            <p className="mt-1 text-sm text-muted-foreground">This was already recorded. Nothing new was added.</p>
          )}
          <p className="mt-2 text-sm text-muted-foreground">{event.workplace.name}</p>
        </div>
        <div className="mx-auto flex items-center gap-3 rounded-2xl border bg-card px-4 py-3 text-left">
          {event.verifier.id && <PersonAvatar userId={event.verifier.id} name={event.verifier.name} />}
          <div>
            <p className="text-sm text-muted-foreground">Verified by</p>
            <p className="font-medium">{event.verifier.name}</p>
          </div>
          {vStatus && <StatusBadge status={vStatus} />}
        </div>
        {reviewNotes.length > 0 && (
          <p className="mx-auto max-w-xs rounded-lg bg-status-unverified-soft px-3 py-2 text-sm text-status-unverified">
            Recorded. A manager may review this because of:{" "}
            {reviewNotes.map((f) => FLAG_LABELS[f].toLowerCase()).join(", ")}.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          Reference <span className="font-mono">{event.reference}</span>
        </p>
        <Button asChild size="xl">
          <Link href="/">Done</Link>
        </Button>
      </div>
    );
  }

  const s = phase.scan;
  const tz = s.workplace.timezone;
  const isIn = s.suggestedAction === "clock_in";
  const vStatus = verifierStatus(s.verifier.verifierType);
  const quickReversal = s.recent && s.recent.type !== s.suggestedAction && s.recent.secondsAgo < s.cooldownS;
  const expired = secondsLeft === 0;

  return (
    <div className="grid gap-4">
      <section aria-label="Verifier" className="flex items-center gap-3 rounded-2xl border bg-card p-4">
        <PersonAvatar userId={s.verifier.id} name={s.verifier.name} className="size-14" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-semibold">{s.verifier.name}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {vStatus && <StatusBadge status={vStatus} />}
            <span className="text-sm text-muted-foreground">{s.workplace.name}</span>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border bg-card p-5 text-center">
        <p className="text-sm text-muted-foreground">You are about to</p>
        <p className="mt-1 text-3xl font-bold tracking-tight">{isIn ? "Clock in" : "Clock out"}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          Official time will be the server time when you confirm (now about{" "}
          <TimeDisplay value={s.serverTime} timeZone={tz} />)
        </p>
      </section>

      {quickReversal && (
        <p role="alert" className="flex gap-2 rounded-xl bg-status-unverified-soft p-3 text-sm text-status-unverified">
          <TriangleAlert aria-hidden className="size-4 shrink-0" />
          You {s.recent!.type === "clock_in" ? "clocked in" : "clocked out"} at {formatTime(s.recent!.at, tz)}, less
          than {Math.ceil(s.cooldownS / 60)} minutes ago. Only continue if you really mean to{" "}
          {isIn ? "clock in" : "clock out"} now.
        </p>
      )}

      <p className="flex items-center gap-2 px-1 text-sm text-muted-foreground" aria-live="polite">
        {location === "pending" ? (
          <>
            <LoaderCircle aria-hidden className="size-4 animate-spin" /> Getting your location…
          </>
        ) : location.status === "ok" ? (
          <>
            <MapPin aria-hidden className="size-4 text-status-verified" /> Location captured (only for this action)
          </>
        ) : (
          <>
            <MapPinOff aria-hidden className="size-4" /> Location not available. You can still continue; a manager may
            review it.
          </>
        )}
      </p>

      <SubmitButton
        size="xl"
        className="w-full"
        pending={confirming}
        pendingLabel="Recording…"
        disabled={expired}
        onClick={() => void confirm(false)}
      >
        {isIn ? "Confirm clock-in" : "Confirm clock-out"}
      </SubmitButton>

      <div className="flex items-center justify-between px-1 text-sm">
        <Link href="/" className="font-medium text-muted-foreground underline-offset-4 hover:underline">
          Cancel
        </Link>
        <span className="tabular text-muted-foreground" aria-live="off">
          {expired
            ? "Expired, scan again"
            : secondsLeft !== null
              ? `Expires in ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`
              : ""}
        </span>
      </div>

      <ConfirmDialog
        open={ackOpen}
        onOpenChange={setAckOpen}
        title={isIn ? "Clock in again so soon?" : "Clock out so soon?"}
        consequence={ackMessage}
        confirmLabel={isIn ? "Yes, clock in" : "Yes, clock out"}
        onConfirm={async () => {
          setAckOpen(false);
          await confirm(true);
        }}
      />
    </div>
  );
}
