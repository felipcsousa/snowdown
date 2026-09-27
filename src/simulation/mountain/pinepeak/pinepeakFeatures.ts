import type { TrimeshDesc } from '../../../physics/PhysicsWorld';
import type { Vec3 } from '../../state/Vec3';
import { wrapPi } from '../../math';
import type { PinePeakTerrain, PisteProfile } from './pinepeakTerrain';
import type { JibDefinition } from '../MountainDefinition';

/**
 * Riding features placed on the groomed pistes: kickers (solid snow ramps —
 * the trick launchers) and the snowflake tokens that reward lines and air.
 * Pure data + collider geometry; the renderer draws the same shapes.
 */

export type KickerSize = 'S' | 'M' | 'L';

const KICKER_DIMS: Record<KickerSize, { length: number; width: number; height: number }> = {
  S: { length: 7, width: 7, height: 1.3 },
  M: { length: 10, width: 9, height: 2.1 },
  L: { length: 13, width: 10, height: 3.0 },
};

interface KickerLayout {
  pisteId: string;
  /** Position along the piste (0..1 of its length). */
  at: number;
  size: KickerSize;
  /** Lateral offset as a fraction of the half width (+ = right of travel). */
  side: number;
}

const KICKER_LAYOUT: KickerLayout[] = [
  { pisteId: 'summit-line', at: 0.36, size: 'M', side: 0.35 },
  { pisteId: 'summit-line', at: 0.56, size: 'L', side: -0.3 },
  { pisteId: 'summit-line', at: 0.8, size: 'M', side: 0.3 },
  { pisteId: 'pine-traverse', at: 0.62, size: 'M', side: -0.3 },
  { pisteId: 'ridge-run', at: 0.72, size: 'L', side: 0.25 },
  { pisteId: 'lake-route', at: 0.45, size: 'S', side: 0.3 },
  // Village Descent = the terrain park: S → M → M line between jib boxes.
  { pisteId: 'village-descent', at: 0.32, size: 'S', side: -0.3 },
  { pisteId: 'village-descent', at: 0.47, size: 'M', side: -0.3 },
  { pisteId: 'village-descent', at: 0.62, size: 'M', side: 0.3 },
];

/** Jib boxes (terrain park): top length, half width, height over the snow. */
const JIB_LENGTH_M = 9;
const JIB_HALF_WIDTH_M = 0.55;
const JIB_HEIGHT_M = 0.65;
/** Entry ramp length (m) — the exit is a clean drop-off. */
const JIB_RAMP_M = 1.8;

const JIB_LAYOUT: Array<{ pisteId: string; at: number; side: number }> = [
  { pisteId: 'village-descent', at: 0.39, side: 0.32 },
  { pisteId: 'village-descent', at: 0.54, side: 0.3 },
  { pisteId: 'village-descent', at: 0.7, side: -0.32 },
];

export function placeJibs(terrain: PinePeakTerrain): JibDefinition[] {
  const jibs: JibDefinition[] = [];
  for (const layout of JIB_LAYOUT) {
    const profile = terrain.pisteProfiles.find((p) => p.id === layout.pisteId);
    if (!profile) continue;
    const { i } = sampleAtFraction(profile, layout.at);
    const a0 = profile.samples[i - 2]!;
    const b0 = profile.samples[Math.min(profile.samples.length - 1, i + 2)]!;
    const len = Math.hypot(b0.x - a0.x, b0.z - a0.z) || 1;
    const dirX = (b0.x - a0.x) / len;
    const dirZ = (b0.z - a0.z) / len;
    const p = profile.samples[i]!;
    const off = layout.side * profile.halfWidth;
    const ax = p.x - dirZ * off + dirX * JIB_RAMP_M;
    const az = p.z + dirX * off + dirZ * JIB_RAMP_M;
    const bx = ax + dirX * JIB_LENGTH_M;
    const bz = az + dirZ * JIB_LENGTH_M;
    jibs.push({
      a: { x: ax, y: terrain.heightAt(ax, az) + JIB_HEIGHT_M, z: az },
      b: { x: bx, y: terrain.heightAt(bx, bz) + JIB_HEIGHT_M, z: bz },
      halfWidth: JIB_HALF_WIDTH_M,
    });
  }
  return jibs;
}

/**
 * Jib box solid (world space): entry ramp from the snow up to the top, the
 * sliding top, both sides and the drop-off end, all skirted 0.3 m into the
 * snow. `top` indices = the ridable surface (ramp + top), `body` the rest.
 */
export function jibMesh(
  jib: JibDefinition,
  heightAt: (x: number, z: number) => number,
): { positions: number[]; top: number[]; body: number[] } {
  const dx = jib.b.x - jib.a.x;
  const dz = jib.b.z - jib.a.z;
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;
  const nx = -uz;
  const nz = ux;
  const hw = jib.halfWidth;
  const positions: number[] = [];
  const v = (x: number, y: number, z: number): number => {
    positions.push(x, y, z);
    return positions.length / 3 - 1;
  };
  const rx = jib.a.x - ux * JIB_RAMP_M;
  const rz = jib.a.z - uz * JIB_RAMP_M;
  const ry = heightAt(rx, rz) - 0.02;
  // cross-sections: ramp foot (r), top start (a), top end (b); L/R edges
  const rL = v(rx + nx * hw, ry, rz + nz * hw);
  const rR = v(rx - nx * hw, ry, rz - nz * hw);
  const aL = v(jib.a.x + nx * hw, jib.a.y, jib.a.z + nz * hw);
  const aR = v(jib.a.x - nx * hw, jib.a.y, jib.a.z - nz * hw);
  const bL = v(jib.b.x + nx * hw, jib.b.y, jib.b.z + nz * hw);
  const bR = v(jib.b.x - nx * hw, jib.b.y, jib.b.z - nz * hw);
  const g = (x: number, z: number): number => heightAt(x, z) - 0.3;
  const aLg = v(jib.a.x + nx * hw, g(jib.a.x + nx * hw, jib.a.z + nz * hw), jib.a.z + nz * hw);
  const aRg = v(jib.a.x - nx * hw, g(jib.a.x - nx * hw, jib.a.z - nz * hw), jib.a.z - nz * hw);
  const bLg = v(jib.b.x + nx * hw, g(jib.b.x + nx * hw, jib.b.z + nz * hw), jib.b.z + nz * hw);
  const bRg = v(jib.b.x - nx * hw, g(jib.b.x - nx * hw, jib.b.z - nz * hw), jib.b.z - nz * hw);
  const quad = (out: number[], p: number, q: number, r: number, s: number): void => {
    out.push(p, q, r, p, r, s);
  };
  const top: number[] = [];
  const body: number[] = [];
  quad(top, rL, rR, aR, aL); // entry ramp
  quad(top, aL, aR, bR, bL); // slide top
  quad(body, rL, aL, aLg, aLg); // ramp side wedges (degenerate 4th = tri)
  body.push(rR, aRg, aR);
  quad(body, aL, bL, bLg, aLg); // left side
  quad(body, aR, aRg, bRg, bR); // right side
  quad(body, bL, bR, bRg, bLg); // drop-off end
  return { positions, top, body };
}

export function jibColliders(
  jibs: readonly JibDefinition[],
  heightAt: (x: number, z: number) => number,
): TrimeshDesc {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const j of jibs) {
    const mesh = jibMesh(j, heightAt);
    const base = positions.length / 3;
    positions.push(...mesh.positions);
    for (const i of [...mesh.top, ...mesh.body]) indices.push(base + i);
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

export interface Kicker {
  pisteId: string;
  size: KickerSize;
  /** Ramp start (ground level) and unit travel direction (XZ). */
  origin: Vec3;
  dirX: number;
  dirZ: number;
  length: number;
  width: number;
  height: number;
  /** Lip world position (top center). */
  lip: Vec3;
}

export interface Token {
  id: number;
  position: Vec3;
  /** Air tokens hang over a kicker's flight line (worth more). */
  air: boolean;
  pisteId: string;
}

const RAMP_ROWS = 8;

/** Ramp height at t ∈ [0, 1] of its length: flat start, kicking lip. */
export function rampProfile(t: number, height: number): number {
  return height * Math.pow(Math.min(1, Math.max(0, t)), 1.8);
}

function sampleAtFraction(profile: PisteProfile, at: number): { i: number; s: number } {
  const total = profile.samples[profile.samples.length - 1]!.s;
  const target = total * at;
  const i = profile.samples.findIndex((p) => p.s >= target);
  return { i: Math.max(2, i < 0 ? profile.samples.length - 3 : i), s: target };
}

export function placeKickers(terrain: PinePeakTerrain): Kicker[] {
  const kickers: Kicker[] = [];
  for (const layout of KICKER_LAYOUT) {
    const profile = terrain.pisteProfiles.find((p) => p.id === layout.pisteId);
    if (!profile) continue;
    const { i } = sampleAtFraction(profile, layout.at);
    const a = profile.samples[i - 2]!;
    const b = profile.samples[Math.min(profile.samples.length - 1, i + 2)]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const dirX = (b.x - a.x) / len;
    const dirZ = (b.z - a.z) / len;
    const p = profile.samples[i]!;
    const off = layout.side * profile.halfWidth;
    const ox = p.x + -dirZ * off;
    const oz = p.z + dirX * off;
    const dims = KICKER_DIMS[layout.size];
    const lipX = ox + dirX * dims.length;
    const lipZ = oz + dirZ * dims.length;
    kickers.push({
      pisteId: layout.pisteId,
      size: layout.size,
      origin: { x: ox, y: terrain.heightAt(ox, oz), z: oz },
      dirX,
      dirZ,
      ...dims,
      lip: { x: lipX, y: terrain.heightAt(lipX, lipZ) + dims.height, z: lipZ },
    });
  }
  return kickers;
}

/**
 * Kicker surface as an indexed mesh (world space): ramp rows across the
 * width, a steep back face to the landing and closed sides. Base vertices
 * sit 0.6 m below the snow so the ramp grows out of the piste seamlessly.
 */
export function kickerMesh(
  kicker: Kicker,
  heightAt: (x: number, z: number) => number,
): { positions: number[]; indices: number[] } {
  const positions: number[] = [];
  const indices: number[] = [];
  const nx = -kicker.dirZ;
  const nz = kicker.dirX;
  const half = kicker.width / 2;
  const backLen = kicker.height * 1.1;
  const vertex = (t: number, side: number, lift: number | null): number => {
    const x = kicker.origin.x + kicker.dirX * t + nx * side;
    const z = kicker.origin.z + kicker.dirZ * t + nz * side;
    const ground = heightAt(x, z);
    const y =
      lift === null
        ? ground - 0.6
        : ground + (t <= kicker.length ? rampProfile(t / kicker.length, kicker.height) : lift);
    positions.push(x, y, z);
    return positions.length / 3 - 1;
  };
  // Ramp top (rows 0..RAMP_ROWS), then the back face down to the landing.
  const top: Array<[number, number]> = [];
  for (let r = 0; r <= RAMP_ROWS; r++) {
    const t = (r / RAMP_ROWS) * kicker.length;
    top.push([vertex(t, -half, 0), vertex(t, half, 0)]);
  }
  const backL = vertex(kicker.length + backLen, -half * 0.9, -0.3);
  const backR = vertex(kicker.length + backLen, half * 0.9, -0.3);
  for (let r = 0; r < RAMP_ROWS; r++) {
    const [a, b] = top[r]!;
    const [c, d] = top[r + 1]!;
    // +y-facing winding (seen from above, travel = +t).
    indices.push(a, b, c, b, d, c);
  }
  const [lipL, lipR] = top[RAMP_ROWS]!;
  indices.push(lipL, lipR, backL, lipR, backR, backL);
  // Sides: each top edge vertex down to the buried base.
  for (const sideIdx of [0, 1] as const) {
    const side = sideIdx === 0 ? -half : half;
    for (let r = 0; r < RAMP_ROWS; r++) {
      const t0 = (r / RAMP_ROWS) * kicker.length;
      const t1 = ((r + 1) / RAMP_ROWS) * kicker.length;
      const a = top[r]![sideIdx];
      const b = top[r + 1]![sideIdx];
      const c = vertex(t0, side, null);
      const d = vertex(t1, side, null);
      if (sideIdx === 0) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }
  return { positions, indices };
}

export function kickerColliders(
  kickers: readonly Kicker[],
  heightAt: (x: number, z: number) => number,
): TrimeshDesc {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const k of kickers) {
    const mesh = kickerMesh(k, heightAt);
    const base = positions.length / 3;
    positions.push(...mesh.positions);
    for (const i of mesh.indices) indices.push(base + i);
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** Snowflake tokens: a weaving line down every piste + arcs over kickers. */
export function placeTokens(terrain: PinePeakTerrain, kickers: readonly Kicker[]): Token[] {
  const tokens: Token[] = [];
  let id = 0;
  for (const profile of terrain.pisteProfiles) {
    const samples = profile.samples;
    const total = samples[samples.length - 1]!.s;
    for (let s = 90; s < total - 60; s += 62) {
      const i = samples.findIndex((p) => p.s >= s);
      const p = samples[i]!;
      const a = samples[Math.max(0, i - 2)]!;
      const b = samples[Math.min(samples.length - 1, i + 2)]!;
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const weave = Math.sin(s / 95) * profile.halfWidth * 0.6;
      const x = p.x + (-(b.z - a.z) / len) * weave;
      const z = p.z + ((b.x - a.x) / len) * weave;
      // Keep clear of kicker ramps.
      if (kickers.some((k) => Math.hypot(k.origin.x - x, k.origin.z - z) < k.length + 12)) continue;
      tokens.push({
        id: id++,
        position: { x, y: terrain.heightAt(x, z) + 1.1, z },
        air: false,
        pisteId: profile.id,
      });
    }
  }
  for (const k of kickers) {
    const reach = k.size === 'L' ? 22 : k.size === 'M' ? 16 : 11;
    for (const f of [0.35, 0.7]) {
      const x = k.lip.x + k.dirX * reach * f;
      const z = k.lip.z + k.dirZ * reach * f;
      const y = Math.max(terrain.heightAt(x, z) + 2.4, k.lip.y + 1.4 - f * 1.5);
      tokens.push({ id: id++, position: { x, y, z }, air: true, pisteId: k.pisteId });
    }
  }
  return tokens;
}

/** One run of orange safety netting (world XZ polyline along a piste edge). */
export interface SafetyNet {
  points: Array<{ x: number; z: number }>;
}

export const NET_HEIGHT_M = 1.7;

/**
 * Safety netting where a piste edge is dangerous: the outside of tight
 * bends and any edge where the ground falls away steeply (fill banks,
 * gullies). Nets are SOLID — they catch riders who miss the line.
 */
export function placeSafetyNets(terrain: PinePeakTerrain): SafetyNet[] {
  const nets: SafetyNet[] = [];
  for (const profile of terrain.pisteProfiles) {
    const s = profile.samples;
    const total = s[s.length - 1]!.s;
    for (const side of [-1, 1] as const) {
      let run: Array<{ x: number; z: number }> = [];
      const flush = (): void => {
        if (run.length >= 6) nets.push({ points: run });
        run = [];
      };
      for (let i = 2; i < s.length - 2; i++) {
        const p = s[i]!;
        if (p.s < 45 || p.s > total - 40) {
          flush();
          continue;
        }
        const a = s[i - 2]!;
        const b = s[i + 2]!;
        const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const nx = (-(b.z - a.z) / len) * side;
        const nz = ((b.x - a.x) / len) * side;
        const edge = profile.halfWidth + 10;
        const drop = p.y - terrain.heightAt(p.x + nx * edge, p.z + nz * edge);
        // Outside of a bend: heading turns AWAY from this side.
        const c = s[Math.max(0, i - 6)]!;
        const d = s[Math.min(s.length - 1, i + 6)]!;
        const turn = wrapPi(
          Math.atan2(d.x - p.x, d.z - p.z) - Math.atan2(p.x - c.x, p.z - c.z),
        );
        const outside = side === 1 ? turn > 0.24 : turn < -0.24;
        if (drop > 2.2 || outside) {
          const o = profile.halfWidth + 3;
          run.push({ x: p.x + nx * o, z: p.z + nz * o });
        } else {
          flush();
        }
      }
      flush();
    }
  }
  return nets;
}

/** Nets as a thin vertical collider wall (ground − 0.3 → NET_HEIGHT_M). */
export function netColliders(
  nets: readonly SafetyNet[],
  heightAt: (x: number, z: number) => number,
): TrimeshDesc {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const net of nets) {
    const base = positions.length / 3;
    for (const p of net.points) {
      const y = heightAt(p.x, p.z);
      positions.push(p.x, y - 0.3, p.z, p.x, y + NET_HEIGHT_M, p.z);
    }
    for (let i = 0; i < net.points.length - 1; i++) {
      const a = base + i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}
