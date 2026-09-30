import type { Vec3 } from '../state/Vec3';
import { LiftPath } from './LiftPath';
import { detachLoopProfile, DETACH_ZONE_M, type DetachProfile } from './detachProfile';

/** Lateral distance between the up and return ropes (m). */
export const LIFT_CABLE_GAP_M = 5.2;
/** Loading/unloading point → bullwheel hub, along the line (m). */
export const LIFT_HUB_AHEAD_M = 12;
/**
 * Bullwheel hub → the station template's footprint centre, along the nose
 * axis (m) — the hub sits BEYOND the centre, toward the wheel (lift_station.py
 * WHEEL_Y). The ONE home of the station-placement contract: the terrain pads
 * (pinepeakLayout) and the render placement (pinepeakStations) both derive
 * from this pair, never from their own literals.
 */
export const LIFT_STATION_HUB_BACK_M = 4.3;
/** Rope radius at the bullwheel: the wheel spans both ropes. */
export const BULLWHEEL_RADIUS_M = LIFT_CABLE_GAP_M / 2;

/** Which side of the line the return rope runs: +1 left of travel, −1 right. */
export type ReturnSide = 1 | -1;

/**
 * Horizontal frame of a lift: `u` runs bottom → top, `l` points toward the
 * RETURN rope (left of `u` for side +1). The up rope is the path itself; the
 * bullwheel hubs and the tower/station centre line sit half a gap toward `l`.
 */
export interface LiftFrame {
  ux: number;
  uz: number;
  lx: number;
  lz: number;
}

export function liftFrame(
  first: { x: number; z: number },
  last: { x: number; z: number },
  side: ReturnSide = 1,
): LiftFrame {
  const dx = last.x - first.x;
  const dz = last.z - first.z;
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;
  return { ux, uz, lx: -uz * side, lz: ux * side };
}

/** A point on the loop: world position (rope height) and travel heading. */
export interface LoopSample {
  x: number;
  y: number;
  z: number;
  /** Heading of the rope in the sim's yaw convention (0 faces −Z). */
  yaw: number;
}

/**
 * The whole rope of a chairlift as ONE closed loop, parametrised by arc
 * length `a` from the BOTTOM loading point:
 *
 *   up line → top run-out (12 m, level) → half circle round the top
 *   bullwheel → level run back → return line → bottom run-out → half
 *   circle round the bottom bullwheel → level run to the loading point.
 *
 * Geometry per station: the rope is horizontal from the loading/unloading
 * point to the hub (12 m beyond it, at rope height), the wheel's rope radius
 * is half the cable gap, and the two lines sit ±radius from the hub. Chairs
 * hang from the grip on this loop, so their yaw follows the tangent (a full
 * 180° around each wheel). Shared by the simulation (the rider's chair pose)
 * and the renderer (ropes, chairs, wheels).
 */
export class LiftLoop {
  readonly path: LiftPath;
  readonly frame: LiftFrame;
  readonly side: ReturnSide;
  readonly gap: number;
  readonly radius: number;
  readonly runOut: number;
  /** Up line length (arc 0 = bottom loading point, arc `lineLength` = unloading point). */
  readonly lineLength: number;
  readonly totalLength: number;
  readonly hubBottom: Vec3;
  readonly hubTop: Vec3;
  /** Arc where each piece starts: [topRunOut, topArc, topBack, return, botRunOut, botArc, botBack]. */
  readonly breaks: readonly number[];
  private readonly p0: Vec3;
  private readonly pN: Vec3;
  private readonly scratchP: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly scratchT: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(
    points: readonly Vec3[],
    side: ReturnSide = 1,
    gap = LIFT_CABLE_GAP_M,
    runOut = LIFT_HUB_AHEAD_M,
  ) {
    this.path = new LiftPath(points);
    this.side = side;
    this.gap = gap;
    this.radius = gap / 2;
    this.runOut = runOut;
    this.p0 = points[0]!;
    this.pN = points[points.length - 1]!;
    this.frame = liftFrame(this.p0, this.pN, side);
    const L = this.path.totalLength;
    const E = runOut;
    const arc = Math.PI * this.radius;
    this.lineLength = L;
    this.breaks = [
      L,
      L + E,
      L + E + arc,
      L + 2 * E + arc,
      2 * L + 2 * E + arc,
      2 * L + 3 * E + arc,
      2 * L + 3 * E + 2 * arc,
    ];
    this.totalLength = 2 * L + 4 * E + 2 * arc;
    const f = this.frame;
    const r = this.radius;
    this.hubTop = {
      x: this.pN.x + f.ux * E + f.lx * r,
      y: this.pN.y,
      z: this.pN.z + f.uz * E + f.lz * r,
    };
    this.hubBottom = {
      x: this.p0.x - f.ux * E + f.lx * r,
      y: this.p0.y,
      z: this.p0.z - f.uz * E + f.lz * r,
    };
  }

  /** Slow (detached) arc intervals: each terminal, from `zone` m before the
   *  unloading point / after the loading point, through the wheel turn. */
  slowIntervals(zone = DETACH_ZONE_M): Array<[number, number]> {
    const z = Math.min(zone, this.lineLength * 0.2);
    const [, , , ret, botRun] = this.breaks as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    return [
      [0, z],
      [this.lineLength - z, ret],
      [botRun, this.totalLength],
    ];
  }

  /** Detachable timing for this loop (see detachProfile.ts). */
  detachProfile(zone = DETACH_ZONE_M): DetachProfile {
    return detachLoopProfile(this.totalLength, this.slowIntervals(zone));
  }

  /** Writes the loop sample at arc `a` (wrapped to the loop) into `out`. */
  poseAt(a: number, out: LoopSample): LoopSample {
    const total = this.totalLength;
    let s = a % total;
    if (s < 0) s += total;
    const L = this.lineLength;
    const [topRun, topArc, topBack, ret, botRun, botArc, botBack] = this.breaks as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const f = this.frame;
    const r = this.radius;
    const E = this.runOut;
    const p = this.scratchP;
    const t = this.scratchT;

    if (s < topRun) {
      // Up line.
      this.path.positionAt(s, p);
      this.path.tangentAt(s, t);
      return this.write(out, p.x, p.y, p.z, t.x, t.z);
    }
    if (s < topArc) {
      const d = s - topRun;
      return this.write(out, this.pN.x + f.ux * d, this.pN.y, this.pN.z + f.uz * d, f.ux, f.uz);
    }
    if (s < topBack) {
      // Half circle round the top hub: from the up side (−l) over the far
      // point (+u) to the return side (+l).
      const phi = (s - topArc) / r;
      const sn = Math.sin(phi);
      const cs = Math.cos(phi);
      const hub = this.hubTop;
      return this.write(
        out,
        hub.x + r * (-cs * f.lx + sn * f.ux),
        hub.y,
        hub.z + r * (-cs * f.lz + sn * f.uz),
        sn * f.lx + cs * f.ux,
        sn * f.lz + cs * f.uz,
      );
    }
    if (s < ret) {
      const d = s - topBack;
      return this.write(
        out,
        this.pN.x + f.lx * this.gap + f.ux * (E - d),
        this.pN.y,
        this.pN.z + f.lz * this.gap + f.uz * (E - d),
        -f.ux,
        -f.uz,
      );
    }
    if (s < botRun) {
      // Return line, top → bottom, offset toward the return side.
      this.path.positionAt(L - (s - ret), p);
      this.path.tangentAt(L - (s - ret), t);
      return this.write(out, p.x + f.lx * this.gap, p.y, p.z + f.lz * this.gap, -t.x, -t.z);
    }
    if (s < botArc) {
      const d = s - botRun;
      return this.write(
        out,
        this.p0.x + f.lx * this.gap - f.ux * d,
        this.p0.y,
        this.p0.z + f.lz * this.gap - f.uz * d,
        -f.ux,
        -f.uz,
      );
    }
    if (s < botBack) {
      // Half circle round the bottom hub: return side (+l) → far point (−u)
      // → up side (−l).
      const phi = (s - botArc) / r;
      const sn = Math.sin(phi);
      const cs = Math.cos(phi);
      const hub = this.hubBottom;
      return this.write(
        out,
        hub.x + r * (cs * f.lx - sn * f.ux),
        hub.y,
        hub.z + r * (cs * f.lz - sn * f.uz),
        -sn * f.lx - cs * f.ux,
        -sn * f.lz - cs * f.uz,
      );
    }
    const d = s - botBack;
    return this.write(
      out,
      this.p0.x - f.ux * (E - d),
      this.p0.y,
      this.p0.z - f.uz * (E - d),
      f.ux,
      f.uz,
    );
  }

  private write(
    out: LoopSample,
    x: number,
    y: number,
    z: number,
    tx: number,
    tz: number,
  ): LoopSample {
    out.x = x;
    out.y = y;
    out.z = z;
    out.yaw = Math.atan2(tx, -tz);
    return out;
  }

  /**
   * Bullwheel rotation (about +Y, three.js convention) for `phase` metres of
   * rope travelled at line speed. Both wheels turn the SAME way, opposite to
   * the sign of a counter-clockwise (atan2) sweep: the rope wraps the hub from
   * the up side over the far point to the return side (top) — a rim point at
   * hub − l·r must move along +u, and three's rotation.y = θ carries (x, z) by
   * v = θ̇ · (z, −x). A method, not a free function, so it always uses THIS
   * loop's wheel radius and return side.
   */
  bullwheelAngle(phase: number): number {
    return (-phase / this.radius) * this.side;
  }
}
