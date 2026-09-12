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
 * Bootstrap locomotion tuning. Placeholder for the snowboard model
 * (docs/PHYSICS.md) — tune for feel, not realism, until then.
 */
export const MOVEMENT_DEFAULTS = {
  moveSpeed: 6, // m/s
  groundAccel: 10, // 1/s — velocity approach rate when grounded
  airAccel: 3, // 1/s — velocity approach rate when airborne
  jumpSpeed: 5, // m/s
  groundCheckMargin: 0.2, // m beyond the capsule extent for the grounded ray
};
