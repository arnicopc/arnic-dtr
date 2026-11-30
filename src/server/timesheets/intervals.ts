/** Half-open time intervals in epoch milliseconds. */
export type Interval = readonly [number, number];

export const MINUTE = 60_000;

export const interval = (start: Date | number, end: Date | number): Interval => [+start, +end];

export function lengthMin(list: readonly Interval[]): number {
  return Math.round(list.reduce((sum, [a, b]) => sum + Math.max(0, b - a), 0) / MINUTE);
}

/** Sorted, non-overlapping union. */
export function union(list: readonly Interval[]): Interval[] {
  const sorted = list.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of sorted) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export function intersect(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const [a0, a1] of a) {
    for (const [b0, b1] of b) {
      const s = Math.max(a0, b0);
      const e = Math.min(a1, b1);
      if (e > s) out.push([s, e]);
    }
  }
  return union(out);
}

export function subtract(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  let rest: Interval[] = union(a);
  for (const [b0, b1] of union(b)) {
    const next: Interval[] = [];
    for (const [a0, a1] of rest) {
      if (b1 <= a0 || b0 >= a1) next.push([a0, a1]);
      else {
        if (b0 > a0) next.push([a0, b0]);
        if (b1 < a1) next.push([b1, a1]);
      }
    }
    rest = next;
  }
  return rest;
}
