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
  /**
   * Hard cap on TOTAL speed (horizontal + vertical, m/s). 34 ≈ 122 km/h sits
   * ABOVE the tuck terminal drag reaches on a 30° fall line (~32.5 measured),
   * so normal riding — including the ride gate's >15 m/s sanity — never feels
   * it; it only stops extreme blowups (teleports with residual velocity,
   * geometry edge cases) from growing without bound.
   */
  terminalVelocityMs: number;
  /** Pop along boardUp (m/s). */
  jumpSpeed: number;

  // --- ground probing (consumed by GroundProbeSystem) ---
  groundCheckMargin: number;
  probeSpread: number;
  boardAlignRate: number;
  /** 1/s — velocity realignment onto the surface plane when landing. */
  alignRate: number;

  // --- surface follow (P8: contact retention over rollers) ---
  /** Max clearance (m) above the surface where a lost contact is reattached. */
  surfaceFollowClearance: number;
  /** Velocity along the contact normal (m/s) above which a takeoff is REAL
   *  (no retention) — world vy is meaningless on steep pitches. */
  surfaceFollowMaxRiseMs: number;

  // --- surface roughness (P8: feel-only channel, never launches) ---
  /** Radius (m) of the roughness sampling cross in GroundProbeSystem. */
  roughnessSampleRadius: number;
  /** Height residual (m) that maps to full roughness (0..1). */
  roughnessNormalization: number;
  /** Fraction of lateral grip lost at full roughness (0..1). */
  roughGripLoss: number;
  /** Extra longitudinal μ at full roughness. */
  roughFrictionAdd: number;

  // --- rider condition (P8: RIDING → FALLEN → RECOVERING → RIDING) ---
  /** Pre-impact speed along the landing normal (m/s) that counts as hard. */
  fallImpactMs: number;
  /** Horizontal speed lost in ONE tick that counts as an obstacle crash (m/s). */
  crashSpeedDropMs: number;
  /** Edge-catch trigger: min speed (m/s) for an unstable skid. */
  fallSkidMinSpeedMs: number;
  /** Edge-catch trigger: slip angle (deg) past grip release. */
  fallSkidSlipDeg: number;
  /** Edge-catch trigger: min (smoothed) skidRatio. */
  fallSkidRatioMin: number;
  /** Edge-catch trigger: how long (s) the unstable skid must persist. */
  fallSkidMinSec: number;
  /** Seconds down before recovery starts. */
  fallDownSec: number;
  /** Recovery duration (s); control authority ramps back across it. */
  fallRecoverSec: number;
  /** Extra longitudinal μ while down (tumble/slide decay). */
  fallSlideFriction: number;
  /** Fraction of horizontal speed kept at the moment of a fall (impact). */
  fallImpactSpeedKeep: number;
  /** Exponential bleed of horizontal speed while down (1/s): the slide
   *  comes to rest within fallDownSec, whatever the slope. */
  fallSlideDampingPerSec: number;

  // --- skating (P8: propulsion on flats) ---
  /** Forward impulse per push (m/s) at rest, along boardForward. */
  skateImpulseMs: number;
  /** Skating is dead above this speed (m/s). */
  skateMaxSpeedMs: number;
  /** Skating requires terrain at or below this slope (deg). */
  skateMaxSlopeDeg: number;
  /** Cooldown between pushes (s). */
  skateCooldownSec: number;

  // --- yaw authority composition ---
  /** Yaw authority of a flat base (edge grip = 0). */
  flatBaseYawAuthority: number;
  /** Authority a full-bite edge adds on top of the flat-base floor (0..1). */
  edgeAuthorityRange: number;
  /** Yaw response traded away per unit tuck and per unit stabilization (0..1). */
  tuckStabilizationTradeoff: number;
  /** Slip angle (deg) at which stabilization's yaw damp saturates. */
  slipStabilityDampDeg: number;
  /** Extra yaw authority per unit tail weight (loose stance pivots more). */
  tailAuthorityBonus: number;

  // --- grip-limited yaw (Simple assist) ---
  /** Share of the edge's grip a grip-limited turn may spend on rotation (the
   *  rest keeps killing the residual slide). */
  assistGripShare: number;
  /** Slip (deg) the assist lets the board lead the travel by: a hint of
   *  slide, short of where the edge starts letting go. */
  assistSlipTargetDeg: number;
  /** 1/s — how fast the board may open up to that slip. */
  assistSlipGain: number;
  /** The yaw limit fades in between these speeds (m/s): a slow board pivots. */
  assistLimitFromMs: number;
  assistLimitFullMs: number;

  // --- grip modifiers ---
  /** Extra edge-load grip per unit nose weight (nose bites more). */
  nosePressureBonus: number;
  /** Grip fraction removed per unit brake (braking breaks traction early). */
  brakeGripRelease: number;

  // --- scrub (kinetic lateral friction) ---
  /** Extra lateral scrub per unit tail weight (loose tail washes more). */
  tailScrubBonus: number;
  /** Slip window for scrub = this × slipFullReleaseDeg (saturation point). */
  slipScrubSaturationFactor: number;

  // --- press buffers (sim-time; presses just before landing still fire) ---
  /** Window (ms) a pop press stays armed waiting for a grounded tick. */
  popBufferMs: number;
  /** Window (ms) a skate press stays armed waiting for a valid tick. */
  skateBufferMs: number;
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
  // 0.3 × 13 m/s² ≈ what kinetic friction gives a sliding board (0.38 g): a
  // released edge never holds less than plain sliding snow would.
  slipRemainder: 0.3,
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
  terminalVelocityMs: 34,
  jumpSpeed: 4.5,

  groundCheckMargin: 0.25,
  probeSpread: 0.5,
  boardAlignRate: 12,
  alignRate: 10,

  surfaceFollowClearance: 0.45,
  // 2.2 m/s: absorve os micro-impulsos das emendas do trimesh (a sonda só
  // perde o contato depois de atravessar a margem de 0.25 m, já com −0.8);
  // pop (4.5·N) e lip de kicker (≥ 2.6 no normal) seguem reais.
  surfaceFollowMaxRiseMs: 2.2,

  roughnessSampleRadius: 2,
  roughnessNormalization: 0.35,
  roughGripLoss: 0.15,
  roughFrictionAdd: 0.05,

  fallImpactMs: 8.5,
  crashSpeedDropMs: 6,
  fallSkidMinSpeedMs: 11,
  fallSkidSlipDeg: 40,
  fallSkidRatioMin: 0.85,
  fallSkidMinSec: 0.25,
  fallDownSec: 0.9,
  // Getting up, held in place (≈1.2 s). No ceremony after it: the fall
  // itself is the cost, and the rider is back on the board.
  fallRecoverSec: 1.2,
  // P14: a crash costs real speed — the impact eats 45% at once and the
  // sliding body brakes at μ 0.3 while down (was 0.12, barely felt).
  // Swept against the medal autopilot: harder settings strand the Pine
  // Traverse bot on its flat traverse after a fall.
  fallSlideFriction: 0.3,
  fallImpactSpeedKeep: 0.55,
  fallSlideDampingPerSec: 3.2,

  skateImpulseMs: 2.8,
  skateMaxSpeedMs: 8,
  skateMaxSlopeDeg: 4,
  skateCooldownSec: 0.6,

  flatBaseYawAuthority: 0.35,
  edgeAuthorityRange: 0.65,
  tuckStabilizationTradeoff: 0.4,
  slipStabilityDampDeg: 30,
  tailAuthorityBonus: 0.15,

  assistGripShare: 0.9,
  assistSlipTargetDeg: 6,
  assistSlipGain: 4,
  assistLimitFromMs: 3,
  assistLimitFullMs: 8,

  nosePressureBonus: 0.08,
  brakeGripRelease: 0.45,

  tailScrubBonus: 0.25,
  // Full scrub by ~56° of slip: with the edge released at 45°, the board is
  // either gripping or scrubbing — no dead band where it does neither.
  slipScrubSaturationFactor: 1.25,

  popBufferMs: 180,
  skateBufferMs: 200,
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
