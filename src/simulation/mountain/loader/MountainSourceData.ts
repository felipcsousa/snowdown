import type { PisteDifficulty } from '../MountainDefinition';

/**
 * Raw mountain content as exported from Blender (P9): coordinates in BLENDER
 * space (Z-up, +Y = downhill, meters) and object names as canonical ids.
 * The MountainLoader is the single boundary that converts to runtime space
 * (docs/MOUNTAIN_BLENDER_CONTRACT.md, ADR-020).
 *
 * Runtime conversion: (x, y, z)_blender -> { x, y: z, z: -y }_runtime — the
 * same axis mapping the glTF exporter applies inside terrain.glb, so JSON
 * metadata and mesh land in one consistent Y-up world.
 */

export interface MountainSourcePiste {
  /** Blender object name, e.g. "PISTE_03". */
  id: string;
  difficulty: PisteDifficulty;
  width: number;
  /** Region that starts a run when crossed, e.g. "RUN_START_summit_west". */
  start_region: string;
  display_label?: string;
  /** Top -> bottom polyline, Blender coords. */
  points: number[][];
}

export interface MountainSourceLift {
  /** Blender object name, e.g. "LIFT_condor". */
  id: string;
  type: 'chairlift';
  display_name: string;
  speed_mps: number;
  seat_drop_m: number;
  /** Bottom -> top polyline (boarding -> exit), Blender coords. */
  path: number[][];
  /** Single station points, Blender coords. */
  bottom_station: number[];
  top_station: number[];
  boarding_region: string;
  exit_spawn: string;
}

export type MountainSourceRegionKind = 'run-start' | 'run-finish' | 'lift-boarding';

export interface MountainSourceRegion {
  id: string;
  kind: MountainSourceRegionKind;
  /** Single point, Blender coords. */
  position: number[];
  radius: number;
  /** P12.1 B (run-start only): ids of the run-finish regions that may
   *  complete a run begun here — required by RunSystem. */
  finish_region_ids?: string[];
}

export interface MountainSourceSpawn {
  id: string;
  position: number[];
  yaw_deg: number;
}

export interface MountainSourceSign {
  id: string;
  position: number[];
  yaw_deg: number;
  label: string;
  difficulty: PisteDifficulty;
}

export interface MountainSourceFile {
  mountain: string;
  coordinate_system: 'blender-z-up';
}

export interface PistesSourceFile extends MountainSourceFile {
  pistes: MountainSourcePiste[];
}

export interface LiftsSourceFile extends MountainSourceFile {
  lifts: MountainSourceLift[];
}

export interface GameplaySourceFile extends MountainSourceFile {
  spawns: MountainSourceSpawn[];
  regions: MountainSourceRegion[];
  signs: MountainSourceSign[];
}

export interface MountainSourceBundle {
  mountainId: string;
  pistes: PistesSourceFile;
  lifts: LiftsSourceFile;
  gameplay: GameplaySourceFile;
}
