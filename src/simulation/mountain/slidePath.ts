/**
 * A polyline a rider is carried along (into a chair, out of a top station):
 * position and heading by the share of its length already covered. Plain
 * arrays, rebuilt when a slide is planned — never per tick.
 */
export interface SlidePath {
  /** x, z pairs. */
  points: number[];
  /** Arc length at each point (m). */
  arcs: number[];
  length: number;
}

export function createSlidePath(): SlidePath {
  return { points: [0, 0, 0, 0], arcs: [0, 0], length: 0 };
}

/** Rebuilds `path` through the given points (at least two; repeats dropped). */
export function setSlidePath(
  path: SlidePath,
  points: ReadonlyArray<{ x: number; z: number }>,
): void {
  path.points.length = 0;
  path.arcs.length = 0;
  let length = 0;
  for (const p of points) {
    const n = path.arcs.length;
    if (n > 0) {
      const step = Math.hypot(p.x - path.points[n * 2 - 2]!, p.z - path.points[n * 2 - 1]!);
      if (step < 1e-4) continue;
      length += step;
    }
    path.points.push(p.x, p.z);
    path.arcs.push(length);
  }
  if (path.arcs.length === 1) {
    path.points.push(path.points[0]!, path.points[1]!);
    path.arcs.push(0);
  }
  path.length = length;
}

export interface SlideSample {
  x: number;
  z: number;
  /** Heading of travel (rad, 0 = −Z, + = right). */
  yaw: number;
}

/** Point and heading at `share` (0..1) of the path's length. */
export function sampleSlidePath(path: SlidePath, share: number, out: SlideSample): SlideSample {
  const { points, arcs } = path;
  const s = Math.max(0, Math.min(1, share)) * path.length;
  let i = 1;
  while (i < arcs.length - 1 && arcs[i]! < s) i++;
  const a = arcs[i - 1]!;
  const span = arcs[i]! - a;
  const t = span > 0 ? (s - a) / span : 0;
  const x0 = points[i * 2 - 2]!;
  const z0 = points[i * 2 - 1]!;
  const x1 = points[i * 2]!;
  const z1 = points[i * 2 + 1]!;
  out.x = x0 + (x1 - x0) * t;
  out.z = z0 + (z1 - z0) * t;
  out.yaw = Math.atan2(x1 - x0, -(z1 - z0));
  return out;
}

/** The points of `path` not reached yet at `share` of its length. */
export function remainingSlidePoints(
  path: SlidePath,
  share: number,
): Array<{ x: number; z: number }> {
  const s = Math.max(0, Math.min(1, share)) * path.length;
  const out: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < path.arcs.length; i++) {
    if (path.arcs[i]! > s + 1e-3) out.push({ x: path.points[i * 2]!, z: path.points[i * 2 + 1]! });
  }
  return out;
}
