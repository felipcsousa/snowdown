import type { Vec3 } from '../state/Vec3';

/**
 * Interior path indices where lift TOWERS live. The exporter resamples lift
 * paths at ~14 m for cable fidelity, but real chairlifts space towers
 * ~110 m — every consumer (visuals, obstacle colliders) picks towers through
 * this helper so both agree (P12.2).
 */
export function towerIndicesAlong(pathLength: number, spacingM = 110): number[] {
  const samplesPerTower = Math.max(1, Math.round(spacingM / 14));
  const indices: number[] = [];
  for (let i = 1; i < pathLength - 1; i += samplesPerTower) {
    indices.push(i);
  }
  return indices;
}

/**
 * Arc-length parametrized polyline (P7 §16). The lift `path` from the
 * MountainDefinition is geometry-independent data; from the Blender pipeline
 * it will come from a `LIFT_<id>` curve resampled to points.
 */
export class LiftPath {
  readonly totalLength: number;
  private readonly px: Float64Array;
  private readonly py: Float64Array;
  private readonly pz: Float64Array;
  private readonly cumulative: Float64Array;

  constructor(points: readonly Vec3[]) {
    if (points.length < 2) throw new Error('LiftPath: path precisa de ≥ 2 pontos');
    const n = points.length;
    this.px = new Float64Array(n);
    this.py = new Float64Array(n);
    this.pz = new Float64Array(n);
    this.cumulative = new Float64Array(n);
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const p = points[i]!;
      this.px[i] = p.x;
      this.py[i] = p.y;
      this.pz[i] = p.z;
      if (i > 0) {
        acc += Math.hypot(p.x - points[i - 1]!.x, p.y - points[i - 1]!.y, p.z - points[i - 1]!.z);
      }
      this.cumulative[i] = acc;
    }
    this.totalLength = acc;
  }

  /** World position at arc length `s` (clamped to [0, totalLength]). */
  positionAt(s: number, out: Vec3): Vec3 {
    const i = this.segmentFor(s);
    const segLen = this.cumulative[i + 1]! - this.cumulative[i]!;
    const t = segLen > 1e-9 ? (s - this.cumulative[i]!) / segLen : 0;
    out.x = this.px[i]! + (this.px[i + 1]! - this.px[i]!) * t;
    out.y = this.py[i]! + (this.py[i + 1]! - this.py[i]!) * t;
    out.z = this.pz[i]! + (this.pz[i + 1]! - this.pz[i]!) * t;
    return out;
  }

  /** Unit tangent pointing bottom → top at arc length `s`. */
  tangentAt(s: number, out: Vec3): Vec3 {
    const i = this.segmentFor(s);
    const dx = this.px[i + 1]! - this.px[i]!;
    const dy = this.py[i + 1]! - this.py[i]!;
    const dz = this.pz[i + 1]! - this.pz[i]!;
    const len = Math.hypot(dx, dy, dz) || 1;
    out.x = dx / len;
    out.y = dy / len;
    out.z = dz / len;
    return out;
  }

  private segmentFor(s: number): number {
    const clamped = Math.min(this.totalLength, Math.max(0, s));
    // Binary search: first segment whose end reaches `clamped`.
    let lo = 0;
    let hi = this.cumulative.length - 2;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (clamped <= this.cumulative[mid + 1]!) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }
}
