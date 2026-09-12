import type { Vec3 } from './Vec3';

/** Pure interpolation math used by the render layer between sim states. */

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec3(from: Vec3, to: Vec3, t: number, out: Vec3): Vec3 {
  out.x = lerp(from.x, to.x, t);
  out.y = lerp(from.y, to.y, t);
  out.z = lerp(from.z, to.z, t);
  return out;
}

/** Shortest-arc angle interpolation (radians). */
export function lerpAngle(from: number, to: number, t: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return from + delta * t;
}
