"use client";

import { useSyncExternalStore } from "react";

const subscribers = new Map<number, { listeners: Set<() => void>; id: ReturnType<typeof setInterval> | null }>();

function subscribe(ms: number) {
  return (listener: () => void) => {
    let entry = subscribers.get(ms);
    if (!entry) {
      entry = { listeners: new Set(), id: null };
      subscribers.set(ms, entry);
    }
    entry.listeners.add(listener);
    if (!entry.id) {
      const e = entry;
      e.id = setInterval(() => e.listeners.forEach((l) => l()), ms);
    }
    return () => {
      entry!.listeners.delete(listener);
      if (entry!.listeners.size === 0 && entry!.id) {
        clearInterval(entry!.id);
        entry!.id = null;
      }
    };
  };
}

const subscribeCache = new Map<number, ReturnType<typeof subscribe>>();

/**
 * Current client time in milliseconds, rounded down to `ms` and re-rendering every `ms`.
 * Returns `serverFallback` during server rendering so markup is deterministic.
 */
export function useTicker(ms: number, serverFallback = 0): number {
  if (!subscribeCache.has(ms)) subscribeCache.set(ms, subscribe(ms));
  return useSyncExternalStore(
    subscribeCache.get(ms)!,
    () => Math.floor(Date.now() / ms) * ms,
    () => serverFallback,
  );
}

const offsets = new Map<string, number>();
const noopSubscribe = () => () => {};

/** Milliseconds between the server's clock (as of `serverTime`) and this device, measured once per value. */
export function useServerOffset(serverTime: string): number {
  return useSyncExternalStore(
    noopSubscribe,
    () => {
      if (!offsets.has(serverTime)) offsets.set(serverTime, new Date(serverTime).getTime() - Date.now());
      return offsets.get(serverTime)!;
    },
    () => 0,
  );
}
