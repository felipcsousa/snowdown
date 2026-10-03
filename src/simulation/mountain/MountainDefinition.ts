import type { Vec3 } from '../state/Vec3';

/**
 * Gameplay metadata of ONE mountain, independent of any geometry engine.
 * This is the source of truth for pistes, lifts, spawns and regions.
 * Three.js meshes and physics colliders are derived views.
 */
export interface MountainDefinition {
  id: string;
  name: string;
  spawnPoints: SpawnPointDefinition[];
  pistes: PisteDefinition[];
  /** Groomed cat-tracks that lead onto the pistes (a lift's way out). They
   *  belong to no piste, but riding one is not riding off-piste. */
  catTracks?: CatTrackDefinition[];
  lifts: LiftDefinition[];
  regions: RegionDefinition[];
  /** Navigation signs (placeholder geometry) — presentation data with world placement. */
  signs: SignDefinition[];
  /** Jib boxes (terrain park): slid for trick points; solid via obstacle colliders. */
  jibs?: JibDefinition[];
  /** Park jumps (P20): approach → takeoff → deck → knuckle → landing. */
  kickers?: KickerDefinition[];
}

/** Jib variants: a flat box follows the slope, a down box drops faster. */
export type JibKind = 'box' | 'down';

/** A straight jib box: top surface from `a` to `b` (world, top-centre line). */
export interface JibDefinition {
  /** Stable id (scoring/variety); optional for hand-authored fixtures. */
  id?: string;
  kind?: JibKind;
  a: Vec3;
  b: Vec3;
  /** Half the top width (m). */
  halfWidth: number;
}

export type KickerSize = 'S' | 'M' | 'L';

/**
 * A park jump as ONE legible feature (P20): the takeoff ramp kicks up to the
 * lip; past it a deck (table) at `deckHeight` above the snow runs to the
 * knuckle, where the landing drops back to the slope over `landingLength`.
 * Everything is measured along `dir` (XZ unit) from `origin` (ramp foot).
 *
 *   approach ▸ ramp (0‥length) ▸ lip ▸ deck (‥ +deckLength) ▸ knuckle
 *            ▸ landing (‥ +landingLength) ▸ runout
 *
 * The sweet spot is where a well-popped rider at the approach speed comes
 * down: landing on the deck/knuckle is short (flat, heavy), past the landing
 * is long (flat bottom).
 */
export interface KickerDefinition {
  id: string;
  pisteId: string;
  size: KickerSize;
  origin: Vec3;
  dirX: number;
  dirZ: number;
  /** Ramp length (m) from the foot to the lip. */
  length: number;
  width: number;
  /** Lip height above the snow (m). */
  height: number;
  /** Lip world position (top center). */
  lip: Vec3;
  /** Deck height above the snow (m) and length past the lip (m). */
  deckHeight: number;
  deckLength: number;
  /** Landing slope length from the knuckle back to the snow (m). */
  landingLength: number;
  /** Sweet spot, distance PAST THE LIP along `dir` (m). */
  sweetFromM: number;
  sweetToM: number;
  /** Where the approach starts (m before the ramp foot) — flags/signs. */
  approachM: number;
  /**
   * Shaped surface past the lip: height above the snow every
   * `KICKER_PROFILE_STEP_M` from the lip (index 0) to the tail. Absent on
   * hand-made fixtures (the analytic deck/cosine landing is used).
   */
  profile?: number[];
}

/** Sample spacing of `KickerDefinition.profile` (m). */
export const KICKER_PROFILE_STEP_M = 0.5;

export type PisteDifficulty = 'green' | 'blue' | 'red' | 'black' | 'orange';

/**
 * A piste is SEMANTIC information over the world, not a corridor the player
 * must stay in: entering/leaving is free and tracked, never enforced.
 */
export interface PisteDefinition {
  id: string;
  name: string;
  difficulty: PisteDifficulty;
  /** Approximate path of the piste over the terrain (world space, terrain-following y). */
  centerline: Vec3[];
  /** Groomed corridor full width, in meters. */
  width: number;
  /** Region that starts a run when crossed (usually near this piste's top). */
  startRegionId: string;
}

/** A groomed track between a lift's top and a piste (world XZ polyline). */
export interface CatTrackDefinition {
  centerline: Array<{ x: number; z: number }>;
  /** Groomed full width, in meters. */
  width: number;
}

export type LiftType = 'chairlift';

/**
 * Lift path is a world-space polyline. From the Blender pipeline it will come
 * from a `LIFT_<id>` curve; the runtime only consumes the point list.
 */
export interface LiftDefinition {
  id: string;
  name: string;
  type: LiftType;
  /** Bottom → top polyline in world space (cable height, not seat height). */
  path: Vec3[];
  bottomStation: Vec3;
  topStation: Vec3;
  speedMetersPerSecond: number;
  /** Region where the player may board (bottom station area). */
  boardingRegionId: string;
  /** Spawn used on disembark (top station exit). */
  exitSpawnId: string;
  /** Vertical seat offset below the cable path, in meters. */
  seatDropM: number;
  /**
   * Side of the line the return rope runs (+1 left of travel — the default —
   * or −1 right). The up rope is `path` itself; the rider loads at its start
   * and unloads at its end, on the side AWAY from the return rope.
   */
  returnSide?: 1 | -1;
  /**
   * Other ways off the top: holding left / right while getting off the chair
   * releases the rider facing that way instead of the exit spawn's heading.
   */
  exitChoices?: { left?: LiftExitChoice; right?: LiftExitChoice };
  /**
   * A top that is a plaza the rider must cross: every one of its exits keeps
   * the dismount push regardless of slope, so the rider coasts over the flat
   * instead of being let go with none (flat exits release without a push).
   */
  plazaTop?: boolean;
  /**
   * The way in and the way out, as points on the ground (XZ): from the
   * boarding zone to the loading point, and from the unloading point to the
   * exit spawn. The rider is carried along them — through the station's own
   * gates and chute — instead of straight across whatever stands between.
   */
  boardingVia?: Array<{ x: number; z: number }>;
  unloadVia?: Array<{ x: number; z: number }>;
}

export interface LiftExitChoice {
  /** Where the rider is released, and the heading (deg, 0 = −Z, + = right). */
  position: Vec3;
  yawDeg: number;
  /** Points passed (XZ) between the exit spawn's own way out and this one. */
  via?: Array<{ x: number; z: number }>;
  /** Where it leads, for the HUD ("Ridge Run"). */
  label: string;
}

export type RegionKind = 'run-start' | 'run-finish' | 'lift-boarding';

/**
 * Oriented rectangle replacing the circle of a region (a lift's boarding
 * gate is a few metres, not a disc): centred on `position`, `dirX/dirZ` (unit)
 * along its length.
 */
export interface RegionBox {
  dirX: number;
  dirZ: number;
  halfLength: number;
  halfWidth: number;
}

/** Shared shape of every trigger volume (circular, world space). */
interface RegionBase {
  id: string;
  position: Vec3;
  /** Circle radius; with a `box` it is only the bounding radius (debug, graph). */
  radius: number;
  /** Optional oriented rectangle: when present it, not the circle, decides
   *  `regionContains`. */
  box?: RegionBox;
  /**
   * Optional vertical band (runtime guard, NOT authored in the current JSON
   * pipeline): when present, triggers/boarding may additionally require the
   * player to be inside [minY, maxY] so flying over the volume cannot fire
   * it. Absent = the region constrains XZ only (legacy behavior).
   */
  minY?: number;
  maxY?: number;
}

/**
 * Explicit start → valid finishes association (P12.1 B): a run begun in this
 * region may ONLY finish in one of these regions. Crossing any other
 * run-finish leaves the run RUNNING — the player can still explore
 * off-piste and through other pistes; only the FINISH is gated. REQUIRED at
 * the type level (RunSystem re-validates at construction: an empty/dangling
 * list is an authoring error, not a silent "any finish").
 */
export interface RunStartRegionDefinition extends RegionBase {
  kind: 'run-start';
  finishRegionIds: string[];
}

export interface RunFinishRegionDefinition extends RegionBase {
  kind: 'run-finish';
}

export interface LiftBoardingRegionDefinition extends RegionBase {
  kind: 'lift-boarding';
}

export type RegionDefinition =
  RunStartRegionDefinition | RunFinishRegionDefinition | LiftBoardingRegionDefinition;

export interface SpawnPointDefinition {
  id: string;
  position: Vec3;
  /** Initial heading in degrees; 0° faces −Z (the downhill convention). */
  yawDeg: number;
}

export interface SignDefinition {
  position: Vec3;
  /** Facing in degrees, same convention as spawn yaw. */
  yawDeg: number;
  label: string;
  difficulty: PisteDifficulty;
}

/** XZ distance from a position to the region center, inside its radius. */
export function regionContains(region: RegionDefinition, x: number, z: number): boolean {
  const dx = x - region.position.x;
  const dz = z - region.position.z;
  const box = region.box;
  if (box) {
    const along = dx * box.dirX + dz * box.dirZ;
    const across = -dx * box.dirZ + dz * box.dirX;
    return Math.abs(along) <= box.halfLength && Math.abs(across) <= box.halfWidth;
  }
  return dx * dx + dz * dz < region.radius * region.radius;
}

/**
 * True when `y` lies inside the region's optional vertical band. A region
 * WITHOUT a band admits no altitude through this helper — callers pair it
 * with regionContains (XZ stays authoritative) and decide what "no band"
 * means for their trigger (e.g. RunSystem requires grounded contact instead).
 */
export function regionContainsY(region: RegionDefinition, y: number): boolean {
  if (region.minY === undefined && region.maxY === undefined) return false;
  if (region.minY !== undefined && y < region.minY) return false;
  if (region.maxY !== undefined && y > region.maxY) return false;
  return true;
}

export function pisteById(
  definition: MountainDefinition,
  id: string | null,
): PisteDefinition | null {
  if (id === null) return null;
  return definition.pistes.find((piste) => piste.id === id) ?? null;
}

export function regionById(definition: MountainDefinition, id: string): RegionDefinition | null {
  return definition.regions.find((region) => region.id === id) ?? null;
}

export function spawnById(definition: MountainDefinition, id: string): SpawnPointDefinition | null {
  return definition.spawnPoints.find((spawn) => spawn.id === id) ?? null;
}
