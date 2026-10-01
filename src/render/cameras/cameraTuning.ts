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
 * response intact. 0.9 → effective sweep ≈ 13.5° across the curve.
 * Per-map overrides live in PresentationProfile (render/presentation.ts).
 */
export const FOV_FRAMING_SCALE = 0.9;

/** Per-map chase framing overrides (dream values below are the default). */
export interface CameraFraming {
  /** Chase distance behind the rider (m). */
  behindDistM: number;
  /** Chase height above the rider (m). */
  upDistM: number;
  /** Multiplier on the FOV curve (telephoto < 1 < wide). */
  fovFramingScale: number;
}

export function fovCurveKmh(speedKmh: number): number {
  return curveAt(FOV_CURVE, speedKmh);
}

/** Camera roll follows the edge (deg); clamped so the horizon stays readable. */
export const ROLL_MAX_DEG = 5;
/** Full roll at this edge angle — matches the avatar's banking reference. */
export const ROLL_FULL_EDGE_DEG = 60;
/** Airborne roll factor — matches the avatar banking airborne factor. */
export const ROLL_AIRBORNE_FACTOR = 0.4;

export function rollTargetDeg(edgeAngleDeg: number, grounded: boolean): number {
  const raw =
    (edgeAngleDeg / ROLL_FULL_EDGE_DEG) * ROLL_MAX_DEG * (grounded ? 1 : ROLL_AIRBORNE_FACTOR);
  return Math.max(-ROLL_MAX_DEG, Math.min(ROLL_MAX_DEG, raw));
}

/** Wind placeholder loudness (0..1) by speed (km/h); quadratic ramp, capped. */
// r41 speed-feel: wind reference 95 -> 80 (audible sooner).
export const WIND_REF_KMH = 80;
export const WIND_MAX_GAIN = 0.5;

export function windGain(speedKmh: number): number {
  const t = Math.min(1, Math.max(0, speedKmh / WIND_REF_KMH));
  return WIND_MAX_GAIN * t * t;
}

/** Speed lines visibility (0..1) by speed (km/h); zero below the threshold. */
// r41 speed-feel: lines wake at 32 and saturate at 68 km/h (was 45/85) —
// cruise descents now sit deep in the feedback band.
export const SPEED_LINES_START_KMH = 32;
export const SPEED_LINES_FULL_KMH = 68;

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
  // Closer to H (55): kills vertical drift on rollers while keeping some
  // smoothing — the softer Y let the camera float on repeated terrain rolls.
  stiffnessV: 38,
  /** Critically damped by default. */
  dampingRatio: 1,
  /** 1/s — look-target smoothing and FOV smoothing rates. */
  lookRate: 8,
  fovRate: 2.5,
  rollRate: 6,

  // r36 target-parity framing, retuned P12.5 against the reference shot:
  // rider reads ~42% of frame height at cruise (lente ~3,3 m atrás com 90% do
  // lag cancelado por feed-forward), horizonte alto com a pista preenchendo a
  // base do quadro. P12.5: the lag is cancelled by feed-forward in
  // ChaseCamera (the spring state advances by a low-passed posVel × 2/ω ×
  // this fraction) — the r36 trick of shortening the desired offset was
  // inert above ~5.5 m/s once minFollowDist floored it.
  behindDist: 3.6,
  upDist: 2.0,
  /** Fraction of the spring follow lag cancelled by feed-forward (0..1). */
  speedFollowCompensation: 1.0,
  /** 1/s — low-pass rate of the feed-forward velocity (lens-shake guard). */
  ffSmoothingRate: 12,
  /** Yaw/velocity blend: above this speed the camera trusts the velocity. */
  velocityBlendStart: 3, // m/s
  velocityBlendFull: 12, // m/s
  // Trust the velocity heading more at speed (drift reads as lag otherwise).
  velocityBlendAmount: 0.78,

  /** Look-ahead: seconds of velocity projected ahead, clamped in meters. */
  // Fidelity pass 4: deep look-ahead so fast descents open the view down the
  // fall line instead of staring at the rider's back (0.6-0.8 s, cap ≥ 20 m).
  lookaheadSec: 0.7,
  lookaheadMaxM: 22,

  /** Landing anticipation: airborne look pull toward the landing point. */
  anticipationStartAir: 0.25, // s
  anticipationFullAir: 0.9, // s
  anticipationWeight: 0.55,
  anticipationDownM: 2.5,

  /** Collision avoidance: keep this fraction of the free distance on hit. */
  collisionKeepFraction: 0.9,
  /** The lens never comes closer to the rider than this (m). */
  collisionMinDist: 1.3,
  /** An occluder must block the ray this long (s) before the lens reacts. */
  collisionHoldSec: 0.12,
  /** 1/s — how fast the free distance closes on an obstruction / reopens. */
  collisionInRate: 8,
  collisionOutRate: 2.5,
  /** Extra height (m) at full squeeze: the lens looks down over the rider. */
  collisionLift: 1.5,
  /** Minimum camera height above the last ground contact (m): the lens must
   *  clear the rising snow behind it on steep groom. */
  groundClearance: 1.5,

  /** Impact shake: amplitude per m/s of vertical impact speed, decay (1/s). */
  shakeAmpPerImpactMs: 0.02,
  shakeMinImpactMs: 4, // impacts softer than this don't shake
  shakeDecay: 7,
  /** Landing dip: downward impulse velocity per m/s of impact speed. */
  dipPerLandingMs: 0.12,
  dipStiffness: 90,
  dipDampingRatio: 0.55,
} as const;

export type CameraTuning = typeof CAMERA_TUNING;

/** Context-aware "social" framing: slow / on-foot / boarding contexts sit
 *  lower and closer with a narrower lens so buildings and props read big. */
export const SOCIAL_FRAMING = {
  /** Speed (km/h) below which the social framing is fully on / fully off. */
  fullBelowKmh: 10,
  offAboveKmh: 18,
  /** Multipliers on the chase distance / height at full blend. */
  distScale: 0.85,
  heightScale: 0.78,
  /** FOV reduction (deg) at full blend. */
  fovDeltaDeg: -5,
  /** Critically damped blend: stiffness (omega^2, omega = 6 rad/s). */
  stiffness: 36,
} as const;

/** Target 0..1 social weight from player context (pure). Lift ride and
 *  airtime always resolve to 0 (existing framings own those). */
export function socialTarget(ctx: {
  speedKmh: number;
  onFoot: boolean;
  boarding: boolean;
  onLift: boolean;
  grounded: boolean;
}): number {
  if (ctx.onLift || !ctx.grounded) return 0;
  if (ctx.onFoot || ctx.boarding) return 1;
  const s = SOCIAL_FRAMING;
  const t = Math.min(
    1,
    Math.max(0, (ctx.speedKmh - s.fullBelowKmh) / (s.offAboveKmh - s.fullBelowKmh)),
  );
  return 1 - t * t * (3 - 2 * t);
}

/** Framing multipliers for a blend weight 0..1 (pure, linear in blend). */
export function socialScales(blend: number): { dist: number; height: number; fovDeg: number } {
  const b = Math.min(1, Math.max(0, blend));
  const s = SOCIAL_FRAMING;
  return {
    dist: 1 + (s.distScale - 1) * b,
    height: 1 + (s.heightScale - 1) * b,
    fovDeg: s.fovDeltaDeg * b,
  };
}
