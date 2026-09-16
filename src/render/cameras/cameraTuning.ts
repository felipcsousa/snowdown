/**
 * Camera & motion-feedback tuning (ADR-014). Presentation only — none of
 * these values touch the physics simulation. All curves are pure functions.
 */

/** Smoothstep between sorted keypoints; clamps outside the range. */
export function curveAt(points: readonly (readonly [number, number])[], x: number): number {
  if (points.length === 0) return 0;
  if (x <= points[0]![0]) return points[0]![1];
  const last = points[points.length - 1]!;
  if (x >= last[0]) return last[1];
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i]!;
    const [x1, y1] = points[i + 1]!;
    if (x >= x0 && x <= x1) {
      const t = (x - x0) / (x1 - x0);
      const s = t * t * (3 - 2 * t);
      return y0 + (y1 - y0) * s;
    }
  }
  return last[1];
}

/** FOV by speed (km/h). Playtest-approved starting curve from the milestone. */
export const FOV_CURVE: readonly (readonly [number, number])[] = [
  [0, 65],
  [40, 68],
  [80, 74],
  [120, 80],
];

/**
 * Global framing multiplier applied on top of the curve (render-side only):
 * the reference shot uses a tighter, mildly telephoto framing — the rider
 * reads large against compressed background peaks. Keeps the curve's speed
 * response intact.
 */
export const FOV_FRAMING_SCALE = 0.87;

export function fovCurveKmh(speedKmh: number): number {
  return curveAt(FOV_CURVE, speedKmh);
}

/** Camera roll follows the edge (deg); clamped so the horizon stays readable. */
export const ROLL_GAIN_DEG_PER_EDGE_DEG = 0.1;
export const ROLL_MAX_DEG = 5;

export function rollTargetDeg(edgeAngleDeg: number, grounded: boolean): number {
  const raw = edgeAngleDeg * ROLL_GAIN_DEG_PER_EDGE_DEG * (grounded ? 1 : 0.3);
  return Math.max(-ROLL_MAX_DEG, Math.min(ROLL_MAX_DEG, raw));
}

/** Wind placeholder loudness (0..1) by speed (km/h); quadratic ramp, capped. */
export const WIND_REF_KMH = 130;
export const WIND_MAX_GAIN = 0.55;

export function windGain(speedKmh: number): number {
  const t = Math.min(1, Math.max(0, speedKmh / WIND_REF_KMH));
  return WIND_MAX_GAIN * t * t;
}

/** Speed lines visibility (0..1) by speed (km/h); zero below the threshold. */
export const SPEED_LINES_START_KMH = 85;
export const SPEED_LINES_FULL_KMH = 125;

export function speedLinesIntensity(speedKmh: number): number {
  const t = (speedKmh - SPEED_LINES_START_KMH) / (SPEED_LINES_FULL_KMH - SPEED_LINES_START_KMH);
  return Math.max(0, Math.min(1, t));
}

/** Spring integration: semi-implicit Euler toward a target. */
export function springStep(
  value: number,
  velocity: number,
  target: number,
  stiffness: number,
  dampingRatio: number,
  dt: number,
): { value: number; velocity: number } {
  const damping = dampingRatio * 2 * Math.sqrt(stiffness);
  const accel = stiffness * (target - value) - damping * velocity;
  const v = velocity + accel * dt;
  return { value: value + v * dt, velocity: v };
}

export const CAMERA_TUNING = {
  /** Spring stiffness (1/s²) for horizontal follow and vertical follow. */
  stiffnessH: 55,
  stiffnessV: 22,
  /** Critically damped by default. */
  dampingRatio: 1,
  /** 1/s — look-target smoothing and FOV smoothing rates. */
  lookRate: 8,
  fovRate: 2.5,
  rollRate: 6,

  // Fidelity pass 2: tighter/lower hero framing — the rider fills the lower
  // center of frame against the piste ahead (reference composition) while
  // the collision/ground-clearance guards keep the view playable.
  behindDist: 5.6,
  upDist: 2.8,
  /** Yaw/velocity blend: above this speed the camera trusts the velocity. */
  velocityBlendStart: 3, // m/s
  velocityBlendFull: 12, // m/s
  velocityBlendAmount: 0.65,

  /** Look-ahead: seconds of velocity projected ahead, clamped in meters. */
  lookaheadSec: 0.35,
  lookaheadMaxM: 7,

  /** Landing anticipation: airborne look pull toward the landing point. */
  anticipationStartAir: 0.25, // s
  anticipationFullAir: 0.9, // s
  anticipationWeight: 0.55,
  anticipationDownM: 2.5,

  /** Collision avoidance: keep this fraction of the free distance on hit. */
  collisionKeepFraction: 0.9,
  /** Minimum camera height above the last ground contact (m). */
  groundClearance: 0.6,

  /** Impact shake: amplitude per m/s of vertical impact speed, decay (1/s). */
  shakeAmpPerImpactMs: 0.02,
  shakeMinImpactMs: 4, // impacts softer than this don't shake
  shakeDecay: 7,
  /** Landing dip: impulse velocity per m/s of impact, spring to recover. */
  dipPerImpactMs: 0.09,
  dipStiffness: 90,
  dipDampingRatio: 0.55,
} as const;

export type CameraTuning = typeof CAMERA_TUNING;
