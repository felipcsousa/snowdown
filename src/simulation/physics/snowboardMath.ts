import type { Vec3 } from '../state/Vec3';

/**
 * Pure math for the rudimentary snowboard model (docs/PHYSICS.md).
 * No physics engine, no state — every function here is unit-tested and used
 * by SnowboardPhysicsSystem / GroundProbeSystem inside the fixed tick.
 */

export const WORLD_UP: Vec3 = { x: 0, y: 1, z: 0 };
export const GRAVITY_ACCEL = 9.81;

/**
 * Cosine of the horizontal travel against the board nose: +1 riding
 * nose-first, −1 tail-first (0 = sideways). Callers pick their own
 * commitment threshold — the projection itself is this one function.
 */
export function travelAlong(
  velocity: Readonly<Vec3>,
  boardForward: Readonly<Vec3>,
): number {
  const hv = Math.hypot(velocity.x, velocity.z);
  if (hv <= 1e-3) return 1;
  return (velocity.x * boardForward.x + velocity.z * boardForward.z) / hv;
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    // `+ 0` normaliza −0 para +0 (serialização/igualdade determinística).
    x: a.y * b.z - a.z * b.y + 0,
    y: a.z * b.x - a.x * b.z + 0,
    z: a.x * b.y - a.y * b.x + 0,
  };
}

export function vecLength(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

export function normalizeVec(a: Vec3): Vec3 {
  const len = vecLength(a);
  if (len < 1e-8) return { x: 0, y: 0, z: 0 };
  return { x: a.x / len, y: a.y / len, z: a.z / len };
}

export function addVec(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function subVec(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scaleVec(a: Vec3, s: number): Vec3 {
  return { x: a.x * s + 0, y: a.y * s + 0, z: a.z * s + 0 };
}

/** Component of `v` orthogonal to `normal` (assumes |normal| = 1). */
export function projectOnPlane(v: Vec3, normal: Vec3): Vec3 {
  const d = dot(v, normal);
  return { x: v.x - normal.x * d, y: v.y - normal.y * d, z: v.z - normal.z * d };
}

export interface VelocityDecomposition {
  /** Component along the surface normal. */
  normalV: Vec3;
  /** In-surface component (tangent). */
  tangent: Vec3;
  /** Tangent part along the board's forward axis. */
  longitudinal: Vec3;
  /** Tangent part along the board's lateral (right) axis. */
  lateral: Vec3;
  /** Signed speeds matching the vectors above. */
  normalSpeed: number;
  longSpeed: number;
  latSpeed: number;
}

/**
 * Splits velocity relative to the board frame: normal (into/out of the snow),
 * longitudinal (along the board) and lateral (across the board — what grip
 * fights). Assumes all axes are unit length and forward/lateral lie in the
 * surface plane.
 */
export function decomposeVelocity(
  v: Vec3,
  normal: Vec3,
  forward: Vec3,
  lateral: Vec3,
): VelocityDecomposition {
  const normalSpeed = dot(v, normal);
  const normalV = scaleVec(normal, normalSpeed);
  const tangent = subVec(v, normalV);
  const longSpeed = dot(tangent, forward);
  const longitudinal = scaleVec(forward, longSpeed);
  const lateralV = subVec(tangent, longitudinal);
  return {
    normalV,
    tangent,
    longitudinal,
    lateral: lateralV,
    normalSpeed,
    longSpeed,
    latSpeed: dot(tangent, lateral),
  };
}

/** World-space forward for a yaw (0 = −Z, positive = turning right/+X). */
export function yawToForward(yaw: number): Vec3 {
  return { x: Math.sin(yaw), y: 0, z: -Math.cos(yaw) };
}

/**
 * Board forward projected onto the surface plane (unit). Falls back to the
 * flat forward when the projection degenerates (surface ≈ parallel to forward).
 */
export function forwardOnSurface(yaw: number, surfaceNormal: Vec3): Vec3 {
  const projected = normalizeVec(projectOnPlane(yawToForward(yaw), surfaceNormal));
  if (vecLength(projected) < 1e-6) return yawToForward(yaw);
  return projected;
}

/** Board right axis (unit), orthogonal to forward and surface normal. */
export function lateralFromForwardNormal(forward: Vec3, surfaceNormal: Vec3): Vec3 {
  const right = normalizeVec(cross(forward, surfaceNormal));
  if (vecLength(right) < 1e-6) return { x: 1, y: 0, z: 0 };
  return right;
}

/** Exponential blend factor for a rate (1/s) over dt — frame-rate independent. */
export function rateBlend(ratePerSec: number, dtSec: number): number {
  return Math.min(1, Math.max(0, ratePerSec * dtSec));
}
