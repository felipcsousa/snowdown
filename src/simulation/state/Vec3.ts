/** Plain, serializable 3D vector used across simulation, physics and render. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** True only when all three components are finite (NaN guard for physics readback). */
export function isFiniteVec3(v: Vec3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

/**
 * NaN guard for engine readback: returns `v` when fully finite, otherwise
 * `fallback` — a non-finite value must never enter the simulation state
 * (contagion containment).
 */
export function sanitizeVec3(v: Vec3, fallback: Vec3): Vec3 {
  return isFiniteVec3(v) ? v : fallback;
}
