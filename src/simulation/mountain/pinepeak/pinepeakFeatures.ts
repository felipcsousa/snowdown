import type { TrimeshDesc } from '../../../physics/PhysicsWorld';
import type { Vec3 } from '../../state/Vec3';
import { wrapPi } from '../../math';
import type { PinePeakTerrain, PisteProfile } from './pinepeakTerrain';
import { pisteFrameAt } from './pinepeakTerrain';
import {
  KICKER_PROFILE_STEP_M,
  type JibDefinition,
  type JibKind,
  type KickerDefinition,
  type KickerSize,
} from '../MountainDefinition';
import { kickerStation } from '../parkGeometry';
import { hash01 } from './noise';

export type { KickerSize } from '../MountainDefinition';

/**
 * Riding features placed on the groomed pistes: park jumps (P20: approach,
 * takeoff, deck, knuckle, landing — built as one solid over the snow), jib
 * boxes, safety nets and the snowflake tokens that reward lines and air.
 * Pure data + collider geometry; the renderer draws the same shapes.
 */

interface KickerDims {
  length: number;
  width: number;
  height: number;
  deckHeight: number;
  /** Deck (table) length past the lip (m). */
  deckLength: number;
  /** Landing slope length (m). */
  landingLength: number;
  /** Speed (m/s) the jump is shaped for: the sweet spot is its landing. */
  designSpeedMs: number;
  approachM: number;
}

const KICKER_DIMS: Record<KickerSize, KickerDims> = {
  S: {
    length: 7,
    width: 7,
    height: 1.3,
    deckHeight: 0.9,
    deckLength: 4,
    landingLength: 12,
    designSpeedMs: 11,
    approachM: 45,
  },
  M: {
    length: 10,
    width: 9,
    height: 2.1,
    deckHeight: 1.5,
    deckLength: 7,
    landingLength: 16,
    designSpeedMs: 13,
    approachM: 60,
  },
  L: {
    length: 13,
    width: 10,
    height: 3.0,
    deckHeight: 2.2,
    deckLength: 10,
    landingLength: 20,
    designSpeedMs: 15,
    approachM: 80,
  },
};

/** Open lane (m) between the centreline and a jump's inner shoulder. */
const PARK_LANE_CLEAR_M = 3;
/**
 * Vertical launch the pop adds on the lip, as MEASURED on the Rapier world
 * (tests/pinepeakPark.test.ts): a loaded, lip-timed pop is ~2.6 m/s of
 * impulse, but released on the ramp most of it goes into the ramp — the
 * rider leaves the lip with ~1 m/s more climb than the ramp alone gives.
 */
const DESIGN_POP_MS = 1.0;
/** Speed band (m/s around the design speed) the sweet spot covers. */
const SWEET_BAND_MS = 2.5;
/** Normal impact (m/s) a sweet-spot landing stays under — well below the
 *  rider-condition fall threshold (8.5). */
const SAFE_IMPACT_MS = 6.5;
const GRAVITY_MS2 = 9.81;
/** Back face of the lip down to the deck (m along the axis). */
const LIP_BACK_M = 0.7;
/** Knuckle rounding half-width (m). */
const KNUCKLE_M = 1.6;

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

/** Extra drop (m) of a down box over its length, beyond the slope. */
const DOWN_BOX_DROP_M = 0.9;

const JIB_LAYOUT: Array<{ pisteId: string; at: number; side: number; kind: JibKind }> = [
  { pisteId: 'village-descent', at: 0.39, side: 0.32, kind: 'box' },
  { pisteId: 'village-descent', at: 0.54, side: 0.3, kind: 'down' },
  { pisteId: 'village-descent', at: 0.7, side: -0.32, kind: 'box' },
];

export function placeJibs(terrain: PinePeakTerrain): JibDefinition[] {
  const jibs: JibDefinition[] = [];
  for (const layout of JIB_LAYOUT) {
    const profile = terrain.pisteProfiles.find((p) => p.id === layout.pisteId);
    if (!profile) continue;
    const { i } = sampleAtFraction(profile, layout.at);
    const { p, dirX, dirZ } = pisteFrameAt(profile, i);
    const off = layout.side * profile.halfWidth;
    const ax = p.x - dirZ * off + dirX * JIB_RAMP_M;
    const az = p.z + dirX * off + dirZ * JIB_RAMP_M;
    const bx = ax + dirX * JIB_LENGTH_M;
    const bz = az + dirZ * JIB_LENGTH_M;
    const down = layout.kind === 'down' ? DOWN_BOX_DROP_M / 2 : 0;
    jibs.push({
      id: `jib-${layout.pisteId}-${jibs.length}`,
      kind: layout.kind,
      a: { x: ax, y: terrain.heightAt(ax, az) + JIB_HEIGHT_M + down, z: az },
      b: { x: bx, y: terrain.heightAt(bx, bz) + JIB_HEIGHT_M - down, z: bz },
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

  // cross-sections: ramp foot (r), top start (a), top end (b); L/R edges
  const rL = v(rx + nx * hw, heightAt(rx + nx * hw, rz + nz * hw) - 0.02, rz + nz * hw);
  const rR = v(rx - nx * hw, heightAt(rx - nx * hw, rz - nz * hw) - 0.02, rz - nz * hw);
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
  quad(top, rL, aL, aR, rR); // entry ramp
  quad(top, aL, bL, bR, aR); // slide top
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

/** A placed park jump (the definition's contract). */
export type Kicker = KickerDefinition;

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

/**
 * Height of the jump's surface above the snow at `d` metres PAST THE LIP:
 * back face down to the deck, the deck, a rounded knuckle, then the landing
 * easing back into the slope (steepest mid-landing, flat at both ends).
 */
export function jumpProfile(
  k: Pick<Kicker, 'height' | 'deckHeight' | 'deckLength' | 'landingLength' | 'profile'>,
  d: number,
): number {
  if (d <= 0) return k.height;
  if (k.profile) {
    const f = d / KICKER_PROFILE_STEP_M;
    const i = Math.floor(f);
    if (i >= k.profile.length - 1) return 0;
    const a = k.profile[i]!;
    return a + (k.profile[i + 1]! - a) * (f - i);
  }
  if (d < LIP_BACK_M) return k.height + (k.deckHeight - k.height) * (d / LIP_BACK_M);
  const land = (u: number): number =>
    k.deckHeight * 0.5 * (1 + Math.cos(Math.PI * Math.min(1, Math.max(0, u))));
  const u = (d - k.deckLength) / k.landingLength;
  if (d < k.deckLength - KNUCKLE_M) return k.deckHeight;
  if (d > k.deckLength + KNUCKLE_M) return land(u);
  // Knuckle: blend deck → landing so the edge rounds over.
  const w = (d - (k.deckLength - KNUCKLE_M)) / (2 * KNUCKLE_M);
  const s = w * w * (3 - 2 * w);
  return k.deckHeight * (1 - s) + land(u) * s;
}

/** Total length of the solid past the lip (m). */
export function jumpTailM(k: Pick<Kicker, 'deckLength' | 'landingLength'>): number {
  return k.deckLength + k.landingLength;
}

function sampleAtFraction(profile: PisteProfile, at: number): { i: number; s: number } {
  const total = profile.samples[profile.samples.length - 1]!.s;
  const target = total * at;
  const i = profile.samples.findIndex((p) => p.s >= target);
  return { i: Math.max(2, i < 0 ? profile.samples.length - 3 : i), s: target };
}

/**
 * The ramp's exit slope factor: the rise per metre of run at the lip is
 * LIP_SLOPE_FACTOR × height / length. Named apart from rampProfile's 1.8
 * exponent above — the two constants are independent tuning values.
 */
const LIP_SLOPE_FACTOR = 1.8;

/**
 * Takeoff angle (rad) off a kicker's lip: the ground slope under the lip
 * plus the ramp's exit slope. ONE formula on purpose — `flight` and the
 * design trajectory (trajectoryAbove) must launch at the same angle, or the
 * landings get shaped to a stale sweet spot.
 */
function lipExitAngle(
  k: Pick<Kicker, 'lip' | 'dirX' | 'dirZ' | 'length' | 'height'>,
  heightAt: (x: number, z: number) => number,
): number {
  const ground = (d: number): number => heightAt(k.lip.x + k.dirX * d, k.lip.z + k.dirZ * d);
  return Math.atan(ground(1) - ground(0) + (LIP_SLOPE_FACTOR * k.height) / k.length);
}

/**
 * Ballistic touchdown past the lip for a rider leaving it at `speedMs` with
 * `popMs` of pop, over the jump's landing surface: the distance (m) and the
 * impact speed along the surface normal (m/s) — what the rider-condition
 * hard-landing check reads.
 */
export function flight(
  k: Pick<
    Kicker,
    'lip' | 'dirX' | 'dirZ' | 'length' | 'height' | 'deckHeight' | 'deckLength' | 'landingLength'
  >,
  heightAt: (x: number, z: number) => number,
  speedMs: number,
  popMs: number,
): { distanceM: number; impactMs: number } {
  const ground = (d: number): number => heightAt(k.lip.x + k.dirX * d, k.lip.z + k.dirZ * d);
  const surface = (d: number): number => ground(d) + jumpProfile(k, d);
  // Lip exit direction: ramp slope at the lip on top of the ground slope.
  const angle = lipExitAngle(k, heightAt);
  const vd = speedMs * Math.cos(angle);
  let vy = speedMs * Math.sin(angle) + popMs * Math.cos(angle);
  let d = 0;
  let y = k.lip.y;
  const dt = 0.01;
  for (let i = 0; i < 800; i++) {
    vy -= GRAVITY_MS2 * dt;
    d += vd * dt;
    y += vy * dt;
    if (d > 0.3 && y <= surface(d)) {
      // Surface normal in the (along, up) plane at the touchdown.
      const slope = (surface(d + 0.25) - surface(d - 0.25)) / 0.5;
      const n = Math.hypot(slope, 1);
      const impactMs = -(vd * -slope + vy) / n;
      return { distanceM: d, impactMs };
    }
  }
  return { distanceM: d, impactMs: 0 };
}

/** Touchdown distance only (see `flight`). */
export function flightDistance(
  k: Parameters<typeof flight>[0],
  heightAt: (x: number, z: number) => number,
  speedMs: number,
  popMs: number,
): number {
  return flight(k, heightAt, speedMs, popMs).distanceM;
}

/** Rider height over the snow along the design trajectory (m, per step). */
function trajectoryAbove(
  k: Kicker,
  heightAt: (x: number, z: number) => number,
  speedMs: number,
  popMs: number,
  steps: number,
): number[] {
  const ground = (d: number): number => heightAt(k.lip.x + k.dirX * d, k.lip.z + k.dirZ * d);
  const angle = lipExitAngle(k, heightAt);
  const vd = speedMs * Math.cos(angle);
  const vy0 = speedMs * Math.sin(angle) + popMs * Math.cos(angle);
  const out: number[] = [];
  for (let i = 0; i < steps; i++) {
    const d = i * KICKER_PROFILE_STEP_M;
    const t = d / vd;
    out.push(k.lip.y + vy0 * t - 0.5 * GRAVITY_MS2 * t * t - ground(d));
  }
  return out;
}

/**
 * Shapes the jump to its design trajectory (how real landings are cut):
 * past the lip the deck holds at `deckHeight` until the knuckle, then the
 * landing face converges onto the design flight — nearly parallel to it, so
 * a rider at the design speed touches down softly at the target — and past
 * the target a transition eases the face back into the slope. Slower riders
 * come down earlier on the steep face (or on the knuckle), faster ones later
 * on the easing transition, harder.
 */
function shapeLanding(
  k: Kicker,
  heightAt: (x: number, z: number) => number,
  speedMs: number,
): void {
  const step = KICKER_PROFILE_STEP_M;
  const n = Math.ceil(90 / step);
  const traj = trajectoryAbove(k, heightAt, speedMs, DESIGN_POP_MS, n);
  // A tall table: the landing face is only as long as it is high, so the
  // deck rises toward the flight (capped at 1.3× the lip — still a table).
  const apex = Math.max(...traj.slice(0, Math.round(30 / step)));
  const cap = Math.max(k.deckHeight, Math.min(apex - 0.4, k.height * 1.3));
  k.deckHeight = cap;
  // Target touchdown low on the face: where the design flight has come down
  // to 35% of the deck height over the snow.
  let target = traj.findIndex((h, i) => i > 4 && h <= cap * 0.35);
  if (target < 0) target = n - 1;
  const hTarget = Math.max(0.2, traj[target]!);
  // Before the target: under the flight by a clearance that closes to 0.
  const profile: number[] = [];
  for (let i = 0; i <= target; i++) {
    const clearance = 1.1 * (1 - i / target);
    profile.push(Math.min(cap, Math.max(0, traj[i]! - clearance)));
  }
  // Right past the lip the table stays under the lip (the back face).
  const back = Math.round(LIP_BACK_M / step);
  for (let i = 0; i <= back && i < profile.length; i++)
    profile[i] = Math.min(profile[i]!, k.height);
  // Past the target: Hermite ease from (hTarget, flight slope) to the snow.
  const slope = (traj[target]! - traj[target - 1]!) / step; // < 0
  const easeLen = Math.max(6, (2.2 * hTarget) / Math.max(0.05, -slope));
  const m = Math.round(easeLen / step);
  for (let j = 1; j <= m; j++) {
    const u = j / m;
    const h00 = 2 * u ** 3 - 3 * u ** 2 + 1;
    const h10 = u ** 3 - 2 * u ** 2 + u;
    profile.push(Math.max(0, h00 * hTarget + h10 * easeLen * slope));
  }
  profile.push(0);
  // Past its crest the table never climbs again (a bump on a landing
  // catches riders); before it, it rises gently under the flight.
  let crest = 0;
  for (let i = 1; i < profile.length; i++) if (profile[i]! > profile[crest]!) crest = i;
  for (let i = crest + 1; i < profile.length; i++)
    profile[i] = Math.min(profile[i]!, profile[i - 1]!);
  const smooth = profile.slice();
  for (let i = back + 1; i < profile.length - 1; i++) {
    smooth[i] = (profile[i - 1]! + profile[i]! * 2 + profile[i + 1]!) / 4;
  }
  k.profile = smooth;
  // The knuckle: where the table starts to fall away past its crest.
  const top = Math.max(...smooth);
  const knuckle = smooth.findIndex((h, i) => i >= crest && h < top - 0.08);
  k.deckLength = Math.max(1, (knuckle < 0 ? crest : knuckle) * step);
  k.landingLength = (smooth.length - 1) * step - k.deckLength;
}

export function placeKickers(terrain: PinePeakTerrain): Kicker[] {
  const kickers: Kicker[] = [];
  for (const layout of KICKER_LAYOUT) {
    const profile = terrain.pisteProfiles.find((p) => p.id === layout.pisteId);
    if (!profile) continue;
    const { i } = sampleAtFraction(profile, layout.at);
    const { p, dirX, dirZ } = pisteFrameAt(profile, i);
    const dims = KICKER_DIMS[layout.size];
    // Its own lane: the inner shoulder's foot stays ≥ PARK_LANE_CLEAR_M off
    // the centreline — the through-line past a jump is always open.
    const inner = PARK_LANE_CLEAR_M + (dims.width / 2) * 1.15 + shoulderRun(dims.height);
    const side = Math.sign(layout.side) || 1;
    let off = side * Math.max(Math.abs(layout.side) * profile.halfWidth, inner);
    // The piste may bend under a long jump: push it out until the whole
    // footprint (ramp → landing) keeps the lane open.
    const tail = dims.length + dims.deckLength + dims.landingLength;
    for (let pass = 0; pass < 4; pass++) {
      const ox = p.x - dirZ * off;
      const oz = p.z + dirX * off;
      let closest = Infinity;
      for (const c of profile.samples) {
        const dx = c.x - ox;
        const dz = c.z - oz;
        const along = dx * dirX + dz * dirZ;
        if (along < -5 || along > tail + 5) continue;
        closest = Math.min(closest, Math.abs(-dx * dirZ + dz * dirX));
      }
      if (closest >= inner) break;
      off += side * (inner - closest + 0.3);
    }
    const ox = p.x + -dirZ * off;
    const oz = p.z + dirX * off;
    const lipX = ox + dirX * dims.length;
    const lipZ = oz + dirZ * dims.length;
    const k: Kicker = {
      id: `kicker-${layout.pisteId}-${kickers.length}`,
      pisteId: layout.pisteId,
      size: layout.size,
      origin: { x: ox, y: terrain.heightAt(ox, oz), z: oz },
      dirX,
      dirZ,
      length: dims.length,
      width: dims.width,
      height: dims.height,
      lip: { x: lipX, y: terrain.heightAt(lipX, lipZ) + dims.height, z: lipZ },
      deckHeight: dims.deckHeight,
      deckLength: dims.deckLength,
      landingLength: dims.landingLength,
      sweetFromM: 0,
      sweetToM: 0,
      approachM: dims.approachM,
    };
    // Steep pistes are their own landing: the built landing only rounds the
    // knuckle into the slope. The sweet spot is clear of the knuckle and
    // centred on where the design-speed flight comes down.
    shapeLanding(k, terrain.heightAt, dims.designSpeedMs);
    // Sweet spot: from the slow end of the speed band (clear of the knuckle)
    // to the fastest flight that still lands comfortably under the
    // hard-landing threshold.
    const slow = flightDistance(
      k,
      terrain.heightAt,
      dims.designSpeedMs - SWEET_BAND_MS,
      DESIGN_POP_MS,
    );
    let fast = slow;
    for (
      let v = dims.designSpeedMs - SWEET_BAND_MS;
      v <= dims.designSpeedMs + SWEET_BAND_MS;
      v += 0.25
    ) {
      const f = flight(k, terrain.heightAt, v, DESIGN_POP_MS);
      if (f.impactMs > SAFE_IMPACT_MS) break;
      fast = f.distanceM;
    }
    k.sweetFromM = Math.max(k.deckLength + 1, slow);
    k.sweetToM = Math.max(fast, k.sweetFromM + 4);
    kickers.push(k);
  }
  return kickers;
}

/** Horizontal run of a shoulder per metre of height (≈35° side slopes). */
export const SHOULDER_RUN = 1.4;
//* Floor and toe of the banked side, so the landing banks too instead of
// standing as a wall. Part of the collider, not decoration. */
const SHOULDER_MIN_RUN_M = 1.3;
const TOE_RUN_M = 1.1;
/** Lateral run beyond the half-width for a surface `surface` metres up —
 *  the bank plus the toe. Anything that has to stay clear of a jump (park
 *  lane, rope lines, snowbanks) uses this, so it follows the mesh. */
export function shoulderRun(surface: number): number {
  return Math.max(SHOULDER_RUN * surface, SHOULDER_MIN_RUN_M) + TOE_RUN_M;
}

/** Cross-section columns of the deck/landing (follows the snow across). */
const JUMP_COLS = 5;
/** The bank seats this far INTO the snow — never deeper: render and collider
 *  are the same mesh, so anything lower is a trench riders fall into. */
const BANK_SEAT_M = 0.05;

/**
 * The whole jump as an indexed mesh (world space): ramp rows up to the lip,
 * the back face, the deck, knuckle and landing easing back into the snow,
 * plus shaped-snow banks carried out from each top edge and down ONTO the
 * piste (seated at ground − 5 cm, ≈35–40° with a steeper chamfer off the
 * edge and a wobbling toe). `surface` = ridable top triangles (index range
 * [0, surfaceCount)); `toeCount` = triangles of the low toe band, the last
 * `toeCount` indices.
 */
export function kickerMesh(
  kicker: Kicker,
  heightAt: (x: number, z: number) => number,
): { positions: number[]; indices: number[]; surfaceCount: number; toeCount: number } {
  const positions: number[] = [];
  const indices: number[] = [];
  const nx = -kicker.dirZ;
  const nz = kicker.dirX;
  const half = kicker.width / 2;
  const at = (t: number, side: number, above: (t: number) => number | null): number => {
    const x = kicker.origin.x + kicker.dirX * t + nx * side;
    const z = kicker.origin.z + kicker.dirZ * t + nz * side;
    const lift = above(t);
    const y = heightAt(x, z) + (lift === null ? -0.6 : lift);
    positions.push(x, y, z);
    return positions.length / 3 - 1;
  };
  const surfaceAbove = (t: number): number =>
    t <= kicker.length
      ? rampProfile(t / kicker.length, kicker.height)
      : jumpProfile(kicker, t - kicker.length);
  // The landing flares a little wider than the ramp (safer to read).
  const flare = (t: number): number =>
    t > kicker.length ? 1 + 0.15 * Math.min(1, (t - kicker.length) / tail) : 1;
  // Row stations along the axis: ramp rows, the back face, then ~1 m rows.
  const stations: number[] = [];
  for (let r = 0; r <= RAMP_ROWS; r++) stations.push((r / RAMP_ROWS) * kicker.length);
  stations.push(kicker.length + LIP_BACK_M);
  const tail = jumpTailM(kicker);
  const n = Math.ceil((tail - LIP_BACK_M) / 1.1);
  for (let r = 1; r <= n; r++)
    stations.push(kicker.length + LIP_BACK_M + ((tail - LIP_BACK_M) * r) / n);
  const rows: number[][] = stations.map((t) => {
    const row: number[] = [];
    for (let c = 0; c < JUMP_COLS; c++) {
      const side = -half + (kicker.width * c) / (JUMP_COLS - 1);
      row.push(at(t, side * flare(t), surfaceAbove));
    }
    return row;
  });
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < JUMP_COLS - 1; c++) {
      const a = rows[r]![c]!;
      const b = rows[r]![c + 1]!;
      const cc = rows[r + 1]![c]!;
      const d = rows[r + 1]![c + 1]!;
      // +y-facing winding (seen from above, travel = +t).
      indices.push(a, b, cc, b, d, cc);
    }
  }
  const surfaceCount = indices.length;
  // Shoulders: piled snow carried OUT from the top edge and down onto the
  // piste, seating 5 cm into it. The 08b skirt dove 1.4 m below the snow
  // line and, because render and collider are the same mesh, that was a
  // trench beside every jump — so the seat is clamped at ground − 0.05 m by
  // construction and every bank vertex sits on or above the terrain. The run
  // reuses the SHOULDER_RUN contract (≈35°), wobbling only steeper, so the
  // park lane, rope and snowbanks that clear by `shoulderRun()` still clear
  // the mesh. Two bands per side — a chamfer off the edge, then a low toe —
  // read as shaped snow instead of a wall.
  const v = (t: number, across: number, y: number): number => {
    positions.push(
      kicker.origin.x + kicker.dirX * t + nx * across,
      y,
      kicker.origin.z + kicker.dirZ * t + nz * across,
    );
    return positions.length / 3 - 1;
  };
  const sideSigns: number[] = [-1, 1];
  const midIdx = sideSigns.map(() => new Array<number>(stations.length));
  const seatIdx = sideSigns.map(() => new Array<number>(stations.length));
  sideSigns.forEach((sideSign, s) => {
    const c = sideSign < 0 ? 0 : JUMP_COLS - 1;
    for (let r = 0; r < stations.length; r++) {
      const t = stations[r]!;
      const edge = rows[r]![c]!;
      const edgeY = positions[edge * 3 + 1]!;
      // Wobble runs only STEEPER than the 35° contract (0.85–0.96 × run), so
      // the silhouette varies without ever eating into the clearances.
      const w = 0.85 + 0.11 * hash01(r, sideSign > 0 ? 5 : 6, 23);
      const run = Math.max(SHOULDER_RUN * surfaceAbove(t), SHOULDER_MIN_RUN_M) * w;
      const seatAcross = sideSign * (half * flare(t) + run);
      const sx = kicker.origin.x + kicker.dirX * t + nx * seatAcross;
      const sz = kicker.origin.z + kicker.dirZ * t + nz * seatAcross;
      const seatY = heightAt(sx, sz) - BANK_SEAT_M;
      // Kink partway down: the chamfer takes most of the drop over under half
      // the run (steep off the edge), the toe eases the rest into the snow.
      const midRun = run * (0.45 + 0.1 * hash01(r, sideSign > 0 ? 7 : 8, 29));
      const midAcross = sideSign * (half * flare(t) + midRun);
      const mx = kicker.origin.x + kicker.dirX * t + nx * midAcross;
      const mz = kicker.origin.z + kicker.dirZ * t + nz * midAcross;
      const midY = Math.max(
        edgeY -
          (edgeY - seatY) * (0.55 + 0.08 * hash01(r, sideSign > 0 ? 9 : 10, 31)) +
          (hash01(r, sideSign > 0 ? 11 : 12, 37) - 0.5) * 0.12,
        heightAt(mx, mz) - 0.04,
      );
      midIdx[s]![r] = v(t, midAcross, midY);
      seatIdx[s]![r] = v(t, seatAcross, seatY);
    }
  });
  // Winding mirrors per side so both banks face up-and-out under FrontSide;
  // the same order on both sides (the 08b bug) leaves one bank back-facing.
  // pinepeakKickerSides.test.ts proves every bank triangle's normal has
  // ny > 0 and points away from the jump axis.
  for (const [s, sideSign] of sideSigns.entries()) {
    const c = sideSign < 0 ? 0 : JUMP_COLS - 1;
    for (let r = 0; r < stations.length - 1; r++) {
      const a = rows[r]![c]!;
      const b = rows[r + 1]![c]!;
      const m0 = midIdx[s]![r]!;
      const m1 = midIdx[s]![r + 1]!;
      if (sideSign < 0) indices.push(a, b, m0, b, m1, m0);
      else indices.push(a, m0, b, b, m0, m1);
    }
  }
  for (const [s, sideSign] of sideSigns.entries()) {
    for (let r = 0; r < stations.length - 1; r++) {
      const m0 = midIdx[s]![r]!;
      const m1 = midIdx[s]![r + 1]!;
      const t0 = seatIdx[s]![r]!;
      const t1 = seatIdx[s]![r + 1]!;
      if (sideSign < 0) indices.push(m0, m1, t0, m1, t1, t0);
      else indices.push(m0, t0, m1, m1, t0, t1);
    }
  }
  const toeCount = sideSigns.length * (stations.length - 1) * 6;
  return { positions, indices, surfaceCount, toeCount };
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
      const { nx, nz } = pisteFrameAt(profile, i);
      const weave = Math.sin(s / 95) * profile.halfWidth * 0.6;
      const x = p.x + nx * weave;
      const z = p.z + nz * weave;
      // Keep clear of the jumps (ramp through landing).
      if (kickers.some((k) => onJumpFootprint(k, x, z, 6))) continue;
      tokens.push({
        id: id++,
        position: { x, y: terrain.heightAt(x, z) + 1.1, z },
        air: false,
        pisteId: profile.id,
      });
    }
  }
  for (const k of kickers) {
    // Gold flakes on the design flight line: aim for the sweet spot.
    const reach = (k.sweetFromM + k.sweetToM) / 2;
    for (const f of [0.35, 0.7]) {
      const x = k.lip.x + k.dirX * reach * f;
      const z = k.lip.z + k.dirZ * reach * f;
      const floor = terrain.heightAt(x, z) + jumpProfile(k, reach * f);
      const y = Math.max(floor + 2.2, k.lip.y + 1.4 - f * 1.5);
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
        const { dirX, dirZ } = pisteFrameAt(profile, i);
        const nx = -dirZ * side;
        const nz = dirX * side;
        const edge = profile.halfWidth + 10;
        const drop = p.y - terrain.heightAt(p.x + nx * edge, p.z + nz * edge);
        // Outside of a bend: heading turns AWAY from this side.
        const c = s[Math.max(0, i - 6)]!;
        const d = s[Math.min(s.length - 1, i + 6)]!;
        const turn = wrapPi(Math.atan2(d.x - p.x, d.z - p.z) - Math.atan2(p.x - c.x, p.z - c.z));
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

/** Is (x, z) over a jump's footprint (ramp foot → landing end), ± `pad` m? */
export function onJumpFootprint(k: Kicker, x: number, z: number, pad = 0): boolean {
  const st = kickerStation(k, x, z);
  const shoulder = shoulderRun(Math.max(k.height, k.deckHeight));
  return (
    st.along > -pad &&
    st.along < k.length + jumpTailM(k) + pad &&
    Math.abs(st.across) < k.width * 0.58 + shoulder + pad
  );
}
