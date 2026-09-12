import type { Vec3 } from './state/Vec3';

/** Simulation cadence. Gameplay must always derive from these, never from FPS. */
export const SIMULATION_HZ = 60;
export const FIXED_DT = 1 / SIMULATION_HZ;

/** Spiral-of-death limits (see SimulationClock). */
export const MAX_FRAME_DELTA = 0.25;
export const MAX_SUBSTEPS = 5;

/** Default gameplay RNG seed for live runs (scenarios pin their own). */
export const DEFAULT_SEED = 0x5e3d007;

export const GRAVITY: Vec3 = { x: 0, y: -9.81, z: 0 };
export const DOWN: Vec3 = { x: 0, y: -1, z: 0 };

export const GROUND = {
  position: { x: 0, y: -0.5, z: 0 } as Vec3,
  halfExtents: { x: 150, y: 0.5, z: 150 } as Vec3,
  /** Top surface height (position.y + halfExtents.y). */
  topY: 0,
};

export const PLAYER_CAPSULE = {
  halfHeight: 0.5,
  radius: 0.3,
  spawn: { x: 0, y: 2, z: 0 } as Vec3,
};

/** halfHeight + radius: distance from capsule center to its lowest point. */
export const PLAYER_HALF_EXTENT = PLAYER_CAPSULE.halfHeight + PLAYER_CAPSULE.radius;

/**
 * Rudimentary snowboard model tuning (docs/PHYSICS.md — P2). All rates are
 * exponential blend rates (1/s) so behavior is tick-rate independent.
 */
export const SNOWBOARD = {
  /** Full steering authority yaw rate (rad/s). */
  steerRate: 2.2,
  /** Speed (m/s) at which steering reaches full authority (plus a 0.25 base). */
  steerSpeedRamp: 2,
  /** Authority multiplier while airborne. */
  airSteerFactor: 0.3,
  /** 1/s — velocity realignment onto the surface plane when grounded. */
  alignRate: 10,
  /** μ longitudinal (along the board): snow glide friction. */
  longFriction: 0.05,
  /** μ longitudinal while braking (Shift) — skid stop. */
  brakeFriction: 0.9,
  /** 1/s — lateral velocity decay while carving (edge grip). */
  latGrip: 8,
  /** 1/s — lateral grip while braking (skiddy). */
  latGripBrake: 1.5,
  /** 1/s — residual lateral grip in the air. */
  airLatGrip: 0.2,
  /** Quadratic air drag coefficient (1/m). */
  drag: 0.006,
  /** Drag multiplier while tucking (Ctrl/C). */
  tuckDragFactor: 0.55,
  /** Pop impulse along boardUp (m/s). */
  jumpSpeed: 4.5,
  /** Probe margin beyond the capsule extent for grounded (m). */
  groundCheckMargin: 0.25,
  /** Fore/aft probe ray offsets from the center (m). */
  probeSpread: 0.5,
  /** 1/s — boardUp alignment to the surface normal (visual + frame). */
  boardAlignRate: 12,
} as const;
