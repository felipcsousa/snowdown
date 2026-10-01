import type { XZ } from '../../../simulation/mountain/pinepeak/pinepeakLayout';

/**
 * A ground path the crowd moves along (presentation only): an arc-length
 * parametrised polyline in the XZ plane. Heights come from the terrain when
 * a figure is placed, so a track is valid on any slope.
 */

export interface TrackSample {
  x: number;
  z: number;
  /** Unit tangent (direction of travel). */
  tx: number;
  tz: number;
}

export class CrowdTrack {
  readonly length: number;
  private readonly xs: number[] = [];
  private readonly zs: number[] = [];
  private readonly cumulative: number[] = [];

  constructor(points: readonly XZ[]) {
    let acc = 0;
    for (const p of points) {
      const n = this.xs.length;
      if (n > 0) {
        const step = Math.hypot(p.x - this.xs[n - 1]!, p.z - this.zs[n - 1]!);
        // Repeated points carry no direction: skip them.
        if (step < 1e-6) continue;
        acc += step;
      }
      this.xs.push(p.x);
      this.zs.push(p.z);
      this.cumulative.push(acc);
    }
    if (this.xs.length < 2)
      throw new Error('CrowdTrack: o caminho precisa de ≥ 2 pontos distintos');
    this.length = acc;
  }

  /** Position and travel direction `s` metres from the start (clamped). */
  sample(s: number, out: TrackSample): TrackSample {
    const cum = this.cumulative;
    const last = cum.length - 1;
    const clamped = s <= 0 ? 0 : s >= this.length ? this.length : s;
    // Binary search for the segment that contains `clamped`.
    let lo = 0;
    let hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid]! <= clamped) lo = mid;
      else hi = mid;
    }
    const seg = cum[lo + 1]! - cum[lo]!;
    const t = (clamped - cum[lo]!) / seg;
    const dx = this.xs[lo + 1]! - this.xs[lo]!;
    const dz = this.zs[lo + 1]! - this.zs[lo]!;
    out.x = this.xs[lo]! + dx * t;
    out.z = this.zs[lo]! + dz * t;
    out.tx = dx / seg;
    out.tz = dz / seg;
    return out;
  }

  /** The vertices, start to end (tests, debug drawing). */
  points(): XZ[] {
    return this.xs.map((x, i) => ({ x, z: this.zs[i]! }));
  }
}

/**
 * Rounds a hand-placed waypoint list into a smooth path: a Catmull-Rom spline
 * through every waypoint, resampled about every `stepM` metres. The ends are
 * kept exactly.
 */
export function smoothPath(points: readonly XZ[], stepM = 3): XZ[] {
  if (points.length < 3) return points.map((p) => ({ x: p.x, z: p.z }));
  const out: XZ[] = [];
  const at = (i: number): XZ => points[Math.min(points.length - 1, Math.max(0, i))]!;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const steps = Math.max(1, Math.round(Math.hypot(p2.x - p1.x, p2.z - p1.z) / stepM));
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const spline = (a: number, b: number, c: number, d: number): number =>
        0.5 *
        (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
      out.push({ x: spline(p0.x, p1.x, p2.x, p3.x), z: spline(p0.z, p1.z, p2.z, p3.z) });
    }
  }
  const end = points[points.length - 1]!;
  out.push({ x: end.x, z: end.z });
  return out;
}
