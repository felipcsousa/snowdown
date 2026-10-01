import type { Vec3 } from '../simulation/state/Vec3';

export type BodyHandle = number;

/** Quaternion (x, y, z, w). */
export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export type BodyShape =
  | { kind: 'capsule'; halfHeight: number; radius: number }
  | { kind: 'cuboid'; halfExtents: Vec3 }
  | { kind: 'ball'; radius: number };

export interface BodyDesc {
  bodyType: 'dynamic' | 'fixed';
  shape: BodyShape;
  position: Vec3;
  /** Body orientation. Absent = identity. */
  rotation?: Quat;
  lockRotations?: boolean;
  linearDamping?: number;
  friction?: number;
  restitution?: number;
  /**
   * Continuous collision detection (swept motion within a tick). Off by
   * default; enable on fast bodies whose per-tick travel can exceed a
   * collider's thickness (the player capsule vs thin terrain trimeshes —
   * without it a 40 m/s fall can tunnel through in one 1/60 s step).
   */
  ccd?: boolean;
}

export function quatFromAxisAngle(axis: Vec3, angleRad: number): Quat {
  const len = Math.hypot(axis.x, axis.y, axis.z) || 1;
  const half = angleRad / 2;
  const s = Math.sin(half);
  return {
    x: (axis.x / len) * s,
    y: (axis.y / len) * s,
    z: (axis.z / len) * s,
    w: Math.cos(half),
  };
}

export interface RayHit {
  distance: number;
  normal: Vec3;
}

/**
 * Grid terrain for `createHeightfield`. Absolute world-Y heights on a uniform
 * grid, row-major (`heights[row * cols + col]`), `row 0/col 0` at
 * `(originX, originZ)`. Structurally a TerrainGrid minus the groomed mask.
 */
export interface HeightfieldDesc {
  heights: Float32Array;
  cols: number;
  rows: number;
  cellSize: number;
  originX: number;
  originZ: number;
}

/**
 * Indexed triangle mesh in world space (Y-up), for terrain authored outside
 * TypeScript (P9: the Blender TERRAIN_GAME mesh — the SAME geometry the
 * renderer draws, so visual and physical surfaces cannot diverge).
 */
export interface TrimeshDesc {
  /** Rideable surface or elevated scenery (camera ground queries exclude scenery). */
  querySurface?: 'ground' | 'obstacle';
  /** xyz triplets, absolute world coordinates. */
  positions: Float32Array;
  /** Vertex indices, triangles of 3 (winding: +y-up front faces). */
  indices: Uint32Array;
}

/**
 * Port for the physics engine. The simulation depends on this interface only:
 * Rapier stays swappable and tests can run against a stub. Rapier owns
 * gravity, integration, collisions and spatial queries; our layer owns
 * snowboard-specific forces.
 */
export interface PhysicsWorld {
  readonly name: string;
  init(): Promise<void>;
  step(dtSec: number): void;
  createBody(desc: BodyDesc): BodyHandle;
  setTranslation(handle: BodyHandle, position: Vec3): void;
  getTranslation(handle: BodyHandle): Vec3;
  setLinvel(handle: BodyHandle, velocity: Vec3): void;
  getLinvel(handle: BodyHandle): Vec3;
  applyImpulse(handle: BodyHandle, impulse: Vec3): void;
  /** Casts a ray; `exclude` skips a body (e.g. the caster itself). */
  raycast(
    origin: Vec3,
    dir: Vec3,
    maxDist: number,
    exclude?: BodyHandle,
    surface?: 'ground',
  ): RayHit | null;
  /**
   * Adds static grid terrain (P7). Heights are absolute world Y. Implementations
   * choose the collider representation (heightfield or trimesh); the raycast
   * contract is that the surface matches bilinear sampling of the grid within
   * cell-triangulation tolerance.
   */
  createTerrainCollider(desc: HeightfieldDesc): BodyHandle;
  /**
   * Adds static mesh terrain (P9). The raycast contract is that the surface
   * matches the mesh exactly (same vertices the renderer draws).
   */
  createTrimeshCollider(desc: TrimeshDesc): BodyHandle;
  dispose(): void;
}
