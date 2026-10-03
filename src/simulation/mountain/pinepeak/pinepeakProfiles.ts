import { mix, smoothstep } from './noise';
import type { XZ } from './pinepeakLayout';
import {
  BERM_SPEED_MS,
  FLOW_FLOOR_OF_MEAN,
  LAUNCH_SAFE_SPEED_MS,
  MIN_GRADE,
} from '../../tuning/pisteFlow';

/**
 * Groomed-corridor profiles (pure, no grid): a centerline becomes samples,
 * the samples become a smooth monotone fall line pinned to its pads, with
 * berms on the bends and crests that never launch a rider. The terrain bake
 * (pinepeakTerrain.ts) stamps the result into the heightfield.
 */

/** Distance between samples of a corridor (m). */
export const SAMPLE_STEP_M = 4;

/** Catmull-Rom through the control points, resampled every `step` meters. */
export function sampleCurve(points: readonly XZ[], step: number): XZ[] {
  const dense: XZ[] = [];
  const n = points.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(n - 1, i + 2)]!;
    const segLen = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const sub = Math.max(2, Math.ceil(segLen / 1.5));
    for (let k = 0; k < sub; k++) {
      const t = k / sub;
      const t2 = t * t;
      const t3 = t2 * t;
      const cr = (a: number, b: number, c: number, d: number): number =>
        0.5 *
        (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      dense.push({ x: cr(p0.x, p1.x, p2.x, p3.x), z: cr(p0.z, p1.z, p2.z, p3.z) });
    }
  }
  dense.push({ ...points[n - 1]! });

  // Arc-length resample.
  const out: XZ[] = [{ ...dense[0]! }];
  let carried = 0;
  for (let i = 1; i < dense.length; i++) {
    const a = dense[i - 1]!;
    const b = dense[i]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    let pos = step - carried;
    while (pos <= len) {
      const t = pos / len;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      pos += step;
    }
    carried = len - (pos - step);
  }
  const last = dense[dense.length - 1]!;
  const tail = out[out.length - 1]!;
  if (Math.hypot(last.x - tail.x, last.z - tail.z) > step * 0.4) out.push({ ...last });
  return out;
}

/** Plan length of a polyline (m). */
export function polylineLengthM(samples: readonly XZ[]): number {
  let length = 0;
  for (let i = 1; i < samples.length; i++) {
    length += Math.hypot(samples[i]!.x - samples[i - 1]!.x, samples[i]!.z - samples[i - 1]!.z);
  }
  return length;
}

/**
 * The least grade a corridor keeps over its run: a share of its own mean
 * grade (FLOW_FLOOR_OF_MEAN), never below MIN_GRADE and never above `cap`
 * (the piste's flow grade, or the connector's own max).
 */
export function flowFloorGrade(startY: number, endY: number, lengthM: number, cap: number): number {
  return Math.max(MIN_GRADE, Math.min(cap, ((startY - endY) / lengthM) * FLOW_FLOOR_OF_MEAN));
}

function smoothArray(values: Float64Array, radius: number, passes: number): void {
  const n = values.length;
  const tmp = new Float64Array(n);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) {
      let sum = 0;
      let count = 0;
      for (let k = -radius; k <= radius; k++) {
        const j = Math.min(n - 1, Math.max(0, i + k));
        sum += values[j]!;
        count++;
      }
      tmp[i] = sum / count;
    }
    values.set(tmp);
  }
}

/** Steepest berm cross-slope (tan ≈ 11°). */
const BERM_MAX_SLOPE = 0.2;

/**
 * Signed berm cross-slope along a centerline: tan φ = v²·κ/g, where κ is the
 * (smoothed) signed curvature — a left-hand bend raises the RIGHT (outside)
 * edge. Zero on straights; the centreline height is never touched.
 */
export function bermSlopes(samples: readonly XZ[]): Float64Array {
  const n = samples.length;
  const out = new Float64Array(n);
  const heading = (a: XZ, b: XZ): number => Math.atan2(b.x - a.x, b.z - a.z);
  for (let i = 0; i < n; i++) {
    const a = samples[Math.max(0, i - 3)]!;
    const m = samples[i]!;
    const b = samples[Math.min(n - 1, i + 3)]!;
    let turn = heading(m, b) - heading(a, m);
    while (turn > Math.PI) turn -= Math.PI * 2;
    while (turn < -Math.PI) turn += Math.PI * 2;
    const arc = Math.hypot(m.x - a.x, m.z - a.z) + Math.hypot(b.x - m.x, b.z - m.z);
    const kappa = arc > 1e-6 ? turn / arc : 0;
    // heading = atan2(x, z): a positive turn swings toward +x, which is the
    // rider's LEFT (right = forward × up = −x when facing +z) — a left bend,
    // so the RIGHT edge (negative lateral) rises: negative cross-slope.
    out[i] = -Math.max(
      -BERM_MAX_SLOPE,
      Math.min(BERM_MAX_SLOPE, (BERM_SPEED_MS ** 2 * kappa) / 9.81),
    );
  }
  smoothArray(out, 5, 3);
  return out;
}

/**
 * Groomed height for a point near sample i: projected onto the adjacent
 * segment and interpolated — nearest-sample lookup would stair-step the
 * piste (≈1 m risers every 4 m on a red).
 */
export function profileAt(
  samples: readonly XZ[],
  profile: Float64Array,
  i: number,
  x: number,
  z: number,
): number {
  const s = samples;
  const p = profile;
  const project = (a: number, b: number): number | null => {
    const ax = s[a]!.x;
    const az = s[a]!.z;
    const dx = s[b]!.x - ax;
    const dz = s[b]!.z - az;
    const len2 = dx * dx + dz * dz;
    if (len2 < 1e-9) return null;
    const t = ((x - ax) * dx + (z - az) * dz) / len2;
    if (t < 0 || t > 1) return null;
    return p[a]! + (p[b]! - p[a]!) * t;
  };
  if (i + 1 < s.length) {
    const ahead = project(i, i + 1);
    if (ahead !== null) return ahead;
  }
  if (i > 0) {
    const behind = project(i - 1, i);
    if (behind !== null) return behind;
  }
  return p[i]!;
}

/** The optional tail of `groomedProfile`. */
export interface GroomedProfileOptions {
  /** A cut ramp off the start pad (grade and run), so riders roll into
   *  speed instead of pushing across a flat. */
  kick?: { grade: number; metres: number };
  /** Grade band floor: the corridor's own flow grade. */
  minGrade?: number;
}

/** Smoothed, monotone-descending groomed profile pinned to its anchors. */
export function groomedProfile(
  samples: readonly XZ[],
  heightAt: (x: number, z: number) => number,
  startY: number,
  endY: number,
  maxGrade: number,
  { kick, minGrade = MIN_GRADE }: GroomedProfileOptions = {},
): Float64Array {
  const n = samples.length;
  const profile = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // Average across the corridor so sidehills settle mid-way (cut + fill).
    const p = samples[i]!;
    const a = samples[Math.max(0, i - 1)]!;
    const b = samples[Math.min(n - 1, i + 1)]!;
    const tx = b.x - a.x;
    const tz = b.z - a.z;
    const len = Math.hypot(tx, tz) || 1;
    const nx = -tz / len;
    const nz = tx / len;
    let sum = 0;
    for (const o of [-14, -7, 0, 7, 14]) sum += heightAt(p.x + nx * o, p.z + nz * o);
    profile[i] = sum / 5;
  }
  smoothArray(profile, 9, 4);
  // Pin both ends onto their pads: a short ease at the start (the rider
  // leaves the pad moving), a long one into the arrival pad.
  const easeIn = Math.min(n - 1, Math.round(16 / SAMPLE_STEP_M));
  const easeOut = Math.min(n - 1, Math.round(30 / SAMPLE_STEP_M));
  for (let i = 0; i <= easeIn; i++)
    profile[i] = mix(profile[i]!, startY, 1 - smoothstep(0, easeIn, i));
  for (let i = 0; i <= easeOut; i++) {
    profile[n - 1 - i] = mix(profile[n - 1 - i]!, endY, 1 - smoothstep(0, easeOut, i));
  }
  // Grade band [MIN_GRADE, maxGrade]: forward pass from the start pad, then
  // a backward pass from the end pad; a few rounds settle both pins
  // (steep raw pitches become fill, flats become cut).
  const ds = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    ds[i] = Math.hypot(samples[i]!.x - samples[i - 1]!.x, samples[i]!.z - samples[i - 1]!.z);
  }
  for (let round = 0; round < 4; round++) {
    profile[0] = startY;
    for (let i = 1; i < n; i++) {
      const lo = profile[i - 1]! - maxGrade * ds[i]!;
      const hi = profile[i - 1]! - minGrade * ds[i]!;
      profile[i] = Math.min(hi, Math.max(lo, profile[i]!));
    }
    profile[n - 1] = endY;
    for (let i = n - 2; i >= 0; i--) {
      const lo = profile[i + 1]! + minGrade * ds[i + 1]!;
      const hi = profile[i + 1]! + maxGrade * ds[i + 1]!;
      profile[i] = Math.min(hi, Math.max(lo, profile[i]!));
    }
  }
  smoothArray(profile, 3, 3);
  if (kick) {
    // Leaving the summit plaza the run drops away at once (a cut ramp), so
    // riders roll off the lift into speed instead of pushing across a flat.
    let s = 0;
    for (let i = 1; i < n && s < kick.metres; i++) {
      s += ds[i]!;
      profile[i] = Math.min(profile[i]!, startY - kick.grade * s);
    }
  }
  limitConvexCurvature(profile, samples);
  // Re-assert the gentle floor after the crest cuts (lowering only).
  for (let i = 1; i < n - 1; i++) {
    profile[i] = Math.min(profile[i]!, profile[i - 1]! - MIN_GRADE * ds[i]! * 0.5);
  }
  return profile;
}

/**
 * Groomed crests never launch a rider: the convex (steepening) curvature of
 * the fall line is capped so a rider at LAUNCH_SAFE_SPEED_MS (pisteFlow)
 * stays in contact (v²·κ < g). Crest points are cut down onto the capped
 * arc; compressions (concave) are left alone — they only load the legs.
 */
const MAX_CONVEX_CURVATURE = (9.81 / (LAUNCH_SAFE_SPEED_MS * LAUNCH_SAFE_SPEED_MS)) * 0.8;

function limitConvexCurvature(profile: Float64Array, samples: readonly XZ[]): void {
  const n = profile.length;
  for (let iter = 0; iter < 400; iter++) {
    let changed = false;
    for (let i = 1; i < n - 1; i++) {
      const d0 = Math.hypot(samples[i]!.x - samples[i - 1]!.x, samples[i]!.z - samples[i - 1]!.z);
      const d1 = Math.hypot(samples[i + 1]!.x - samples[i]!.x, samples[i + 1]!.z - samples[i]!.z);
      const chord = (profile[i - 1]! * d1 + profile[i + 1]! * d0) / (d0 + d1);
      const cap = chord + MAX_CONVEX_CURVATURE * 0.5 * d0 * d1;
      if (profile[i]! > cap + 1e-4) {
        profile[i] = cap;
        changed = true;
      }
    }
    if (!changed) break;
  }
}
