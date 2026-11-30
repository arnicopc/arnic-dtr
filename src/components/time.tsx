"use client";

import { useServerOffset, useTicker } from "@/lib/use-ticker";
import { formatDate, formatDateTime, formatTime, tzAbbrev, DEFAULT_TZ } from "@/lib/time";
import { cn } from "@/lib/utils";

/** An absolute time rendered in the workplace's timezone. Deterministic, so safe to server-render. */
export function TimeDisplay({
  value,
  timeZone = DEFAULT_TZ,
  format = "time",
  className,
  showZone = false,
}: {
  value: string | Date;
  timeZone?: string;
  format?: "time" | "date" | "datetime" | "seconds";
  className?: string;
  showZone?: boolean;
}) {
  const date = new Date(value);
  const text =
    format === "date"
      ? formatDate(date, timeZone)
      : format === "datetime"
        ? formatDateTime(date, timeZone)
        : formatTime(date, timeZone, format === "seconds");
  return (
    <time dateTime={date.toISOString()} className={cn("tabular", className)}>
      {text}
      {showZone && <span className="text-muted-foreground"> {tzAbbrev(timeZone, date)}</span>}
    </time>
  );
}

/** Shows server time, ticking from the offset measured against the server at load. */
export function ServerClock({
  serverTime,
  timeZone = DEFAULT_TZ,
  className,
  seconds = false,
}: {
  serverTime: string;
  timeZone?: string;
  className?: string;
  seconds?: boolean;
}) {
  const tick = useTicker(1000, new Date(serverTime).getTime());
  const offset = useServerOffset(serverTime);
  const now = new Date(tick + offset);
  return (
    <time
      dateTime={now.toISOString()}
      className={cn("tabular", className)}
      aria-label={`Server time ${formatTime(now, timeZone)}`}
      suppressHydrationWarning
    >
      {formatTime(now, timeZone, seconds)}
    </time>
  );
}
