import type { Vec3 } from '../simulation/state/Vec3';
import type { PlayerState } from '../simulation/state/PlayerState';
import { clamp, clamp01, smoothstep01 } from '../simulation/math';

/**
 * Ride audio mix — the pure half of the procedural soundscape (RideAudio.ts
 * is the WebAudio half that only ramps toward these targets). Every layer is
 * a continuous function of the simulation, not a triggered sample, so the
 * edge can be ridden by ear:
 *
 *   board  — carve hiss (clean edge: pitch climbs with edge angle and speed,
 *            panned to the loaded rail), ice ring (a tonal sing of a hard edge
 *            on ice), scrape (skid/brake rasp chopped by chatter), glide (flat
 *            base run), powder (deep soft whoosh);
 *   air    — wind body rumble and helmet whistle, whose PROFILE changes with
 *            posture (tuck: less buffeting, a narrower, higher, cleaner
 *            whistle), and jacket flutter;
 *   world  — mountain bed, crowd murmur near the base areas, lift cable hum.
 *
 * The surface under the board (powder / packed / ice) reshapes every board
 * layer: the same carve sounds muffled in powder and glassy on ice.
 */

export interface SurfaceMix {
  powder: number;
  packed: number;
  ice: number;
}

export interface RideAudioInput {
  /** Strapped in, riding the board (not seated, walking or down). */
  riding: boolean;
  grounded: boolean;
  onLift: boolean;
  onFoot: boolean;
  speedMs: number;
  /** Signed edge angle (deg): + = right rail down (board frame). */
  edgeAngleDeg: number;
  edgePressure: number;
  /** 0 = clean carve, 1 = full sideslip. */
  skidRatio: number;
  brake: number;
  tuck: number;
  /** Terrain roughness 0..1 (probe). */
  roughness: number;
  /** +1 riding nose-first, −1 tail-first (the rails swap sides for the ear). */
  travelSign: number;
  surface: SurfaceMix;
  /** 0..1 proximity to a crowded base area. */
  crowd: number;
  /** Sliding a jib box (P20). */
  onJib?: boolean;
  /** 0..1 how close to falling off the box (louder, rougher grind). */
  jibWobble?: number;
}

/**
 * The board actually speaking to the surface: strapped in and up, in contact
 * with the snow — and not sliding a jib box, which mutes the snow layers in
 * favour of the grind. ONE gate for both halves of the soundscape (this
 * mix's `board` and MaterialAudio's level) so they can never disagree about
 * when the board talks.
 */
export function boardOnSnow(s: Pick<RideAudioInput, 'riding' | 'grounded' | 'onJib'>): boolean {
  return s.riding && s.grounded && !s.onJib;
}

export interface RideAudioMix {
  carveGain: number;
  carveHz: number;
  carveQ: number;
  /** −1 left … +1 right: the loaded rail, as the camera behind hears it. */
  edgePan: number;
  iceRingGain: number;
  iceRingHz: number;
  scrapeGain: number;
  scrapeHz: number;
  scrapeQ: number;
  chatterHz: number;
  /** 0..1 amplitude-modulation depth of the scrape (board chatter). */
  chatterDepth: number;
  glideGain: number;
  glideHz: number;
  /** 0..1 chatter depth on the base run (rough terrain rattles the board). */
  glideRattle: number;
  powderGain: number;
  powderHz: number;
  windLowGain: number;
  windLowHz: number;
  windHighGain: number;
  windHighHz: number;
  windHighQ: number;
  /** 0..1 turbulence (gust AM depth): upright buffets, tuck streams. */
  gustDepth: number;
  clothGain: number;
  clothFlutterHz: number;
  ambienceGain: number;
  crowdGain: number;
  liftHumGain: number;
  /** Box grind: base on the slick top, pitch with speed, rasp with wobble. */
  grindGain: number;
  grindHz: number;
  /** Footsteps per second while walking (0 = none). */
  stepRate: number;
}

/**
 * Surface under the board. Off-piste is powder; groomed piste is packed,
 * turning to ice on steep pitches where the icy patches (`iceField`) are —
 * steep groomers get scraped down to the hard layer.
 */
export function surfaceMix(offPiste: boolean, slopeDeg: number, ice01: number): SurfaceMix {
  if (offPiste) return { powder: 1, packed: 0, ice: 0 };
  const ice = clamp01(ice01) * (0.35 + 0.65 * smoothstep01(slopeDeg, 14, 30));
  return { powder: 0, packed: 1 - ice, ice };
}

/** Deterministic hash → 0..1 on an integer lattice point. */
function hash2(ix: number, iz: number): number {
  const s = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Icy-patch field over the mountain (0..1): smooth value noise at a ~45 m
 * scale, thresholded so ice comes in patches rather than everywhere.
 */
export function iceField(x: number, z: number): number {
  const fx = x / 45;
  const fz = z / 45;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const ux = tx * tx * (3 - 2 * tx);
  const uz = tz * tz * (3 - 2 * tz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  const n = a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
  return smoothstep01(n, 0.55, 0.8);
}

/** A crowded spot (base area, lift boarding): centre + radius (m). */
export interface CrowdSpot {
  x: number;
  z: number;
  radius: number;
}

/** 0..1: full inside a spot, fading out over `falloffM` beyond its edge. */
export function crowdProximity(
  x: number,
  z: number,
  spots: readonly CrowdSpot[],
  falloffM = 70,
): number {
  let best = 0;
  for (const s of spots) {
    const d = Math.hypot(x - s.x, z - s.z);
    best = Math.max(best, 1 - smoothstep01(d, s.radius, s.radius + falloffM));
  }
  return best;
}

/** Horizontal distance (m) to the nearest lift tower (interior path vertex). */
export function nearestTowerDistance(x: number, z: number, path: readonly Vec3[]): number {
  let best = Infinity;
  for (let i = 1; i < path.length - 1; i++) {
    const p = path[i]!;
    best = Math.min(best, Math.hypot(x - p.x, z - p.z));
  }
  return best;
}

export function rideAudioMix(s: Readonly<RideAudioInput>): RideAudioMix {
  const v = Math.max(0, s.speedMs);
  const board = boardOnSnow(s) ? 1 : 0;
  const { powder, ice } = s.surface;
  const packed = clamp01(1 - powder - ice);
  const edge = clamp01(Math.abs(s.edgeAngleDeg) / 45);
  const slide = clamp01(Math.max(s.skidRatio, s.brake * 0.9));
  const load = 0.6 + 0.4 * clamp01(s.edgePressure);
  const move = smoothstep01(v, 1.5, 14);
  const speedK = smoothstep01(v, 3, 26);
  // Toe edge (the rider's chest side) bites a little brighter; heel darker.
  // In board terms that's the + rail for regular riding nose-first — the ear
  // only needs the two edges to be distinct, so the geometric side decides.
  const railTint = s.edgeAngleDeg >= 0 ? 1.08 : 0.94;

  // --- clean carve: a steady hiss that rises with the edge ---------------
  const carveBase = board * move * (0.18 + 0.82 * edge) * load * (1 - slide) * 0.34;
  const carveGain = carveBase * (packed + 0.45 * powder + 0.75 * ice);
  const carveHz =
    (900 + 1800 * edge + 38 * Math.min(v, 30)) * railTint * (1 - 0.5 * powder + 0.45 * ice);
  const carveQ = 1.1 + 2.4 * ice - 0.5 * powder;
  const edgePan =
    board *
    clamp(s.edgeAngleDeg / 35, -1, 1) *
    clamp(s.travelSign, -1, 1) *
    0.55 *
    (0.4 + 0.6 * edge);
  // Hard edge on ice rings: a thin tonal sing that climbs with speed.
  const iceRingGain = board * ice * edge * speedK * (1 - slide) * 0.07;
  const iceRingHz = 2400 + 1600 * edge + 30 * Math.min(v, 30);

  // --- skid / brake: rasp chopped by chatter ------------------------------
  const scrapeGain =
    board * smoothstep01(v, 0.8, 9) * slide * 0.42 * (packed + 0.55 * powder + 1.1 * ice);
  const scrapeHz = (380 + 22 * Math.min(v, 25)) * (1 - 0.35 * powder + 1.3 * ice);
  const scrapeQ = 0.7 + 0.9 * ice - 0.2 * powder;
  const chatterHz = (12 + 1.1 * Math.min(v, 25)) * (1 + 0.6 * ice);
  const chatterDepth = clamp01(0.3 + 0.35 * ice + 0.6 * s.roughness * speedK - 0.25 * powder);

  // --- base run and powder ------------------------------------------------
  const glideGain = board * move * (0.05 + 0.07 * speedK) * (1 - 0.5 * slide) * (1 - 0.7 * powder);
  const glideHz = (500 + 70 * Math.min(v, 30)) * (1 + 0.5 * ice);
  const glideRattle = clamp01(s.roughness * 1.4 * speedK + 0.25 * ice * speedK);
  const powderGain = board * powder * move * (0.1 + 0.1 * speedK + 0.08 * edge + 0.1 * slide);
  const powderHz = 300 + 220 * edge + 14 * Math.min(v, 30);

  // --- wind: posture shapes the profile -----------------------------------
  const tuck = s.riding ? clamp01(s.tuck) : 0;
  const airborne = s.riding && !s.grounded ? 1 : 0;
  const lift = s.onLift ? 1 : 0;
  const windV = lift ? Math.min(v, 6) : v;
  const windK = smoothstep01(windV, 2, 30);
  const windLowGain = windK * windK * 0.42 * (1 - 0.55 * tuck) * (1 + 0.3 * airborne);
  const windLowHz = 160 + 11 * Math.min(windV, 35);
  const windHighGain =
    smoothstep01(windV, 7, 32) * 0.1 * (0.55 + 0.7 * tuck) * (1 + 0.2 * airborne);
  const windHighHz = (650 + 40 * Math.min(windV, 35)) * (1 + 0.35 * tuck);
  const windHighQ = 1.6 + 4.5 * tuck;
  const gustDepth = clamp01(0.4 - 0.3 * tuck + 0.2 * airborne);
  const clothGain = smoothstep01(windV, 7, 26) * 0.09 * (1 - 0.65 * tuck) * (s.riding ? 1 : 0.3);
  const clothFlutterHz = 5 + 0.85 * Math.min(windV, 35);

  // --- world --------------------------------------------------------------
  // The mountain bed sits under everything; it's what you hear on the chair.
  const ambienceGain = 0.035 + 0.025 * lift + 0.02 * (s.onFoot ? 1 : 0);
  const crowdGain = clamp01(s.crowd) * 0.13;
  const liftHumGain = lift * 0.045;
  const stepRate = s.onFoot && v > 0.3 ? clamp(v / 0.72, 0.8, 4) : 0;
  const grinding = s.onJib && s.riding ? 1 : 0;
  const wobble = clamp01(s.jibWobble ?? 0);
  const grindGain = grinding * smoothstep01(v, 1, 10) * (0.16 + 0.12 * wobble);
  const grindHz = 1300 + 55 * Math.min(v, 20) + 500 * wobble;

  return {
    carveGain,
    carveHz,
    carveQ,
    edgePan,
    iceRingGain,
    iceRingHz,
    scrapeGain,
    scrapeHz,
    scrapeQ,
    chatterHz,
    chatterDepth,
    glideGain,
    glideHz,
    glideRattle,
    powderGain,
    powderHz,
    windLowGain,
    windLowHz,
    windHighGain,
    windHighHz,
    windHighQ,
    gustDepth,
    clothGain,
    clothFlutterHz,
    ambienceGain,
    crowdGain,
    liftHumGain,
    grindGain,
    grindHz,
    stepRate,
  };
}

/** Minimal rider snapshot the event detector reads (PlayerState-shaped). */
export interface AudioEventState {
  grounded: boolean;
  velocity: Vec3;
  condition: PlayerState['condition'];
  airtimeSec: number;
  onFoot: boolean;
  board: { edgeAngleDeg: number; edgePressure: number };
}

/** Pop / kicker launch off the tail between two consecutive states. */
export function detectPop(
  prev: Readonly<AudioEventState>,
  curr: Readonly<AudioEventState>,
): boolean {
  return (
    curr.condition === 'RIDING' &&
    !curr.onFoot &&
    prev.grounded &&
    !curr.grounded &&
    curr.velocity.y > 2
  );
}

/** Edge angle (deg) past which a rail counts as committed. */
const EDGE_COMMIT_DEG = 8;

/**
 * Edge-to-edge transitions. The edge sweeps through flat over several ticks,
 * so a rail is only "committed" past EDGE_COMMIT_DEG; a new committed rail
 * under way is a transition (binding creak + the new edge biting).
 */
export class EdgeChangeDetector {
  private side = 0;

  /** 0 = nothing; else the transition's intensity 0..1. */
  update(s: Readonly<AudioEventState>): number {
    const riding = s.condition === 'RIDING' && !s.onFoot && s.grounded;
    const edge = s.board.edgeAngleDeg;
    if (!riding) {
      this.side = 0;
      return 0;
    }
    if (Math.abs(edge) < EDGE_COMMIT_DEG) return 0;
    const side = Math.sign(edge);
    const was = this.side;
    this.side = side;
    const speed = Math.hypot(s.velocity.x, s.velocity.z);
    if (was === 0 || was === side || speed < 5) return 0;
    return clamp01((speed / 20) * (0.4 + 0.6 * clamp01(s.board.edgePressure)));
  }
}
