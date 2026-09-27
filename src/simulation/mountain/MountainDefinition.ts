import type { Vec3 } from '../state/Vec3';

/**
 * Gameplay metadata of ONE mountain, independent of any geometry engine.
 * This is the source of truth for pistes, lifts, spawns and regions —
 * Three.js meshes and physics colliders are derived views (P7,
 * docs/MOUNTAIN_SYSTEM.md). Today the graybox builder produces it locally;
 * from the next milestone on, it can come from Blender-exported JSONs
 * (docs/MOUNTAIN_BLENDER_CONTRACT.md) without touching any system.
 */
export interface MountainDefinition {
  id: string;
  name: string;
  spawnPoints: SpawnPointDefinition[];
  pistes: PisteDefinition[];
  lifts: LiftDefinition[];
  regions: RegionDefinition[];
  /** Navigation signs (placeholder geometry) — presentation data with world placement. */
  signs: SignDefinition[];
  /** Jib boxes (terrain park): slid for trick points; solid via obstacle colliders. */
  jibs?: JibDefinition[];
}

/** A straight jib box: top surface from `a` to `b` (world, top-centre line). */
export interface JibDefinition {
  a: Vec3;
  b: Vec3;
  /** Half the top width (m). */
  halfWidth: number;
}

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
}

export type RegionKind = 'run-start' | 'run-finish' | 'lift-boarding';

/** Shared shape of every trigger volume (circular, world space). */
interface RegionBase {
  id: string;
  position: Vec3;
  radius: number;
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
  | RunStartRegionDefinition
  | RunFinishRegionDefinition
  | LiftBoardingRegionDefinition;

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
