import { GRAVITY_ACCEL } from '../physics/snowboardMath';

/**
 * Centralized snowboard tuning (ADR-012). Every mechanical constant and every
 * response curve of the snowboard model lives here — no magic numbers in
 * systems. Rates are per-second (frame-rate independent); accel figures in
 * m/s²; angles in degrees.
 */

/** Surface condition: multiplies available grip and sets kinetic scrub. */
export interface SnowSurface {
  name: 'packed' | 'ice' | 'powder';
  /** Multiplier on available lateral grip. */
  gripMultiplier: number;
  /** Kinetic friction while skidding/sliding. */
  kineticFriction: number;
}

export const SURFACES: Record<SnowSurface['name'], SnowSurface> = {
  packed: { name: 'packed', gripMultiplier: 1.0, kineticFriction: 0.38 },
  ice: { name: 'ice', gripMultiplier: 0.42, kineticFriction: 0.22 },
  powder: { name: 'powder', gripMultiplier: 0.68, kineticFriction: 0.5 },
};

/** Length-free smoothstep on [a, b] — the only curve primitive we need. */
export function smoothstep01(x: number, a: number, b: number): number {
  if (b <= a) return x >= b ? 1 : 0;
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export interface SnowboardTuning {
  surface: SnowSurface;

  // --- steering ---
  /** Yaw rate at full steering intent (rad/s). */
  yawRateMax: number;
  /** Authority floor at rest; ramps to 1 at yawSpeedFullAt (m/s). */
  yawSpeedRampMin: number;
  yawSpeedFullAt: number;
  /** High-speed ease-off window (m/s) and its floor. */
  yawHighSpeedDropStart: number;
  yawHighSpeedDropEnd: number;
  yawHighSpeedFloor: number;
  /** Steering authority multiplier while airborne. */
  airSteerFactor: number;

  // --- edge ---
  /** Steering intent → target edge angle (deg). */
  maxEdgeAngleDeg: number;
  /** 1/s — how fast the edge builds/releases toward target. */
  edgeResponseRate: number;

  // --- grip composition (availableLateralGrip = product of factors) ---
  /** Lateral acceleration the edge can deliver in perfect conditions (m/s²). */
  baseLateralGrip: number;
  /** Edge curve: bites fast (edgeBiteStart→Full), plateaus, washes out excessive. */
  edgeBiteStartDeg: number;
  edgeBiteFullDeg: number;
  excessiveEdgeStartDeg: number;
  excessiveEdgeEndDeg: number;
  /** Grip kept at/after excessiveEdgeEndDeg. */
  excessiveEdgeRemainder: number;
  /** Slip release: full grip below slipBreakDeg, released by slipFullReleaseDeg. */
  slipBreakDeg: number;
  slipFullReleaseDeg: number;
  /** Grip kept when the edge is fully released by slip. */
  slipRemainder: number;
  /** Speed grip curve (m/s). */
  gripSpeedFullAt: number;
  gripHighSpeedStart: number;
  gripHighSpeedEnd: number;
  gripHighSpeedFloor: number;
  /** Pressure ramp floor: an unloaded edge bites less. */
  pressureMin: number;

  // --- carve / skid split ---
  /** 1/s — residual lateral velocity kill while carving (edge holds). */
  carveLateralKillRate: number;
  /** 1/s — smoothing of skidRatio/edgePressure readouts. */
  readoutSmoothRate: number;

  // --- longitudinal friction (snow-contact based, never velocity multipliers) ---
  /** μ of a gliding base (straight line). */
  glideFriction: number;
  /** μ of a flat plowing base (brake with released edge). */
  plowFriction: number;

  // --- air / misc ---
  /** Quadratic air drag (1/m). */
  drag: number;
  /** Drag multiplier while tucking. */
  tuckDragFactor: number;
  /** Pop along boardUp (m/s). */
  jumpSpeed: number;

  // --- ground probing (consumed by GroundProbeSystem) ---
  groundCheckMargin: number;
  probeSpread: number;
  boardAlignRate: number;
  /** 1/s — velocity realignment onto the surface plane when landing. */
  alignRate: number;
}

export const DEFAULT_TUNING: SnowboardTuning = {
  surface: SURFACES.packed,

  yawRateMax: 2.4,
  yawSpeedRampMin: 0.3,
  yawSpeedFullAt: 6,
  yawHighSpeedDropStart: 20,
  yawHighSpeedDropEnd: 40,
  yawHighSpeedFloor: 0.75,
  airSteerFactor: 0.35,

  maxEdgeAngleDeg: 60,
  edgeResponseRate: 6,

  baseLateralGrip: 13,
  edgeBiteStartDeg: 1.5,
  edgeBiteFullDeg: 12,
  excessiveEdgeStartDeg: 46,
  excessiveEdgeEndDeg: 75,
  excessiveEdgeRemainder: 0.55,
  slipBreakDeg: 8,
  slipFullReleaseDeg: 45,
  slipRemainder: 0.2,
  gripSpeedFullAt: 4,
  gripHighSpeedStart: 22,
  gripHighSpeedEnd: 45,
  gripHighSpeedFloor: 0.8,
  pressureMin: 0.55,

  carveLateralKillRate: 7,
  readoutSmoothRate: 10,

  glideFriction: 0.035,
  plowFriction: 0.3,

  drag: 0.006,
  tuckDragFactor: 0.55,
  jumpSpeed: 4.5,

  groundCheckMargin: 0.25,
  probeSpread: 0.5,
  boardAlignRate: 12,
  alignRate: 10,
};

// ---------------------------------------------------------------------------
// Curves (pure, individually tested)
// ---------------------------------------------------------------------------

/** Edge bite: near zero at flat base, full bite by ~18°, washes out past ~46°. */
export function edgeGripFactor(edgeAngleDeg: number, t: SnowboardTuning = DEFAULT_TUNING): number {
  const rise = smoothstep01(edgeAngleDeg, t.edgeBiteStartDeg, t.edgeBiteFullDeg);
  const washout =
    1 -
    (1 - t.excessiveEdgeRemainder) *
      smoothstep01(edgeAngleDeg, t.excessiveEdgeStartDeg, t.excessiveEdgeEndDeg);
  return rise * washout + 0;
}

/** Edge release by slip angle: carving holds until slipBreak, then lets go. */
export function slipGripFactor(slipAngleDeg: number, t: SnowboardTuning = DEFAULT_TUNING): number {
  const slip = Math.abs(slipAngleDeg);
  return 1 - (1 - t.slipRemainder) * smoothstep01(slip, t.slipBreakDeg, t.slipFullReleaseDeg);
}

/** Snow bite needs speed; very high speed slightly washes the edge. */
export function speedGripFactor(speed: number, t: SnowboardTuning = DEFAULT_TUNING): number {
  const highSpeedDrop =
    1 - (1 - t.gripHighSpeedFloor) * smoothstep01(speed, t.gripHighSpeedStart, t.gripHighSpeedEnd);
  return smoothstep01(speed, 0.4, t.gripSpeedFullAt) * highSpeedDrop + 0; // +0 normaliza −0
}

/** Edge load ramps grip: an unloaded edge bites less than a working one. */
export function pressureGripFactor(
  pressure01: number,
  t: SnowboardTuning = DEFAULT_TUNING,
): number {
  const p = Math.min(1, Math.max(0, pressure01));
  return t.pressureMin + (1 - t.pressureMin) * p;
}

/** Steering authority over speed: floor at rest, full at yawSpeedFullAt, ease-off high. */
export function yawSpeedFactor(speed: number, t: SnowboardTuning = DEFAULT_TUNING): number {
  const ramp = Math.max(t.yawSpeedRampMin, Math.min(1, speed / t.yawSpeedFullAt));
  const ease =
    1 -
    (1 - t.yawHighSpeedFloor) * smoothstep01(speed, t.yawHighSpeedDropStart, t.yawHighSpeedDropEnd);
  return ramp * ease + 0;
}

export interface GripInputs {
  edgeAngleDeg: number;
  slipAngleDeg: number;
  speed: number;
  /** Edge load in 0..1 (smoothed). */
  pressure01: number;
}

/**
 * availableLateralGrip = baseGrip × edgeFactor × slipFactor × speedFactor ×
 * pressureFactor × snowFactor. The single source of "how much the edge can
 * hold right now", in m/s² of lateral acceleration.
 */
export function availableLateralGrip(
  inputs: GripInputs,
  t: SnowboardTuning = DEFAULT_TUNING,
): number {
  return (
    t.baseLateralGrip *
    edgeGripFactor(inputs.edgeAngleDeg, t) *
    slipGripFactor(inputs.slipAngleDeg, t) *
    speedGripFactor(inputs.speed, t) *
    pressureGripFactor(inputs.pressure01, t) *
    t.surface.gripMultiplier
  );
}

// ---------------------------------------------------------------------------
// Edge state classification (debug HUD acceptance criterion)
// ---------------------------------------------------------------------------

export type EdgeStateTone = 'good' | 'warn' | 'bad' | 'info';

export interface EdgeStateLabel {
  label: 'AIRBORNE' | 'GLIDE' | 'CLEAN CARVE' | 'PARTIAL SKID' | 'FULL SKID';
  tone: EdgeStateTone;
}

export function classifyEdgeState(
  grounded: boolean,
  speed: number,
  edgeAngleDeg: number,
  slipAngleDeg: number,
  skidRatio: number,
): EdgeStateLabel {
  if (!grounded) return { label: 'AIRBORNE', tone: 'info' };
  if (speed < 1 || (edgeAngleDeg < 6 && Math.abs(slipAngleDeg) < 5)) {
    return { label: 'GLIDE', tone: 'info' };
  }
  if (skidRatio < 0.2) return { label: 'CLEAN CARVE', tone: 'good' };
  if (skidRatio < 0.65) return { label: 'PARTIAL SKID', tone: 'warn' };
  return { label: 'FULL SKID', tone: 'bad' };
}

/** Normal-load acceleration per unit mass (m/s²) on a surface with normal N. */
export function normalLoad(Ny: number): number {
  return GRAVITY_ACCEL * Math.max(0, Ny);
}
