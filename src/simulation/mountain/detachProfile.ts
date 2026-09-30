/**
 * Detachable chairlift timing: at each terminal the grip releases the haul
 * rope and the chair crawls through the station (loading / unloading, and the
 * turn around the bullwheel) at a fraction of line speed, then re-attaches.
 * Chairs stay evenly spaced in TIME, so they bunch up in the stations exactly
 * like the real thing.
 *
 * "Phase" is distance at line speed (m); "arc" is distance along the path (or
 * along the whole rope loop, see LiftLoop). The arc axis is cut into segments,
 * each advancing `ratio` × phase; slow segments are the terminals.
 */
export interface DetachSegment {
  a0: number;
  a1: number;
  ratio: number;
  /** Phase at `a0`. */
  p0: number;
}

export interface DetachProfile {
  /** Arc length covered by the segments (line length or full loop). */
  length: number;
  segments: readonly DetachSegment[];
  /** Nominal terminal zone (m) and speed ratio (straight-line profile). */
  zone: number;
  ratio: number;
  /** Total phase length of one pass (the loop the chairs are spaced on). */
  phaseLength: number;
}

/** Station zone (m) and speed ratio of a detachable terminal. */
export const DETACH_ZONE_M = 18;
export const DETACH_RATIO = 0.3;

function build(
  length: number,
  cuts: ReadonlyArray<readonly [number, number, number]>,
  zone: number,
  ratio: number,
): DetachProfile {
  const segments: DetachSegment[] = [];
  let phase = 0;
  for (const [a0, a1, r] of cuts) {
    if (a1 - a0 <= 1e-9) continue;
    segments.push({ a0, a1, ratio: r, p0: phase });
    phase += (a1 - a0) / r;
  }
  return { length, segments, zone, ratio, phaseLength: phase };
}

/** Straight line: slow zones at both ends (up line only, no turnaround). */
export function detachProfile(
  length: number,
  zone = DETACH_ZONE_M,
  ratio = DETACH_RATIO,
): DetachProfile {
  const z = Math.min(zone, length * 0.2);
  return build(
    length,
    [
      [0, z, ratio],
      [z, length - z, 1],
      [length - z, length, ratio],
    ],
    z,
    ratio,
  );
}

/**
 * Closed rope loop of `length` metres: `slow` lists the arc intervals crawled
 * at `ratio` (sorted, disjoint, inside [0, length]); everything else runs at
 * line speed.
 */
export function detachLoopProfile(
  length: number,
  slow: ReadonlyArray<readonly [number, number]>,
  ratio = DETACH_RATIO,
): DetachProfile {
  const cuts: Array<readonly [number, number, number]> = [];
  let at = 0;
  for (const [a0, a1] of slow) {
    cuts.push([at, a0, 1], [a0, a1, ratio]);
    at = a1;
  }
  cuts.push([at, length, 1]);
  return build(length, cuts, DETACH_ZONE_M, ratio);
}

export function phaseToArc(p: number, prof: DetachProfile): number {
  const segs = prof.segments;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    const p1 = s.p0 + (s.a1 - s.a0) / s.ratio;
    if (p <= p1 || i === segs.length - 1) return Math.min(prof.length, s.a0 + (p - s.p0) * s.ratio);
  }
  return prof.length;
}

export function arcToPhase(s: number, prof: DetachProfile): number {
  const segs = prof.segments;
  for (let i = 0; i < segs.length; i++) {
    const g = segs[i]!;
    if (s <= g.a1 || i === segs.length - 1) return g.p0 + (s - g.a0) / g.ratio;
  }
  return prof.phaseLength;
}

/** Chair speed factor at arc s (1 on the line, ratio in the stations). */
export function detachSpeedFactor(s: number, prof: DetachProfile): number {
  const segs = prof.segments;
  for (let i = 0; i < segs.length; i++) {
    const g = segs[i]!;
    if (s < g.a1 || i === segs.length - 1) return g.ratio;
  }
  return 1;
}
