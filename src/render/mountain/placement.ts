import * as THREE from 'three';
import type { MountainDefinition } from '../../simulation/mountain/MountainDefinition';

/**
 * Where things sit on the mountain: the deterministic placement hashes, the
 * ground-seating fallback contract, and the shared vertex-scatter loop used
 * by every instanced dressing pass (rocks, pines). Pure geometry/placement
 * policy — no rendering concerns live here.
 */

/** Deterministic hash in [0, 1) — the placement RNG everywhere on the mountain. */
export function hash2(x: number, z: number): number {
  return (((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1) + 1) % 1;
}

/** Second, independent stream so acceptance gate and shape don't correlate. */
export function hash2Alt(x: number, z: number): number {
  return (((Math.sin(x * 3.7 + z * 9.1) * 23421.631) % 1) + 1) % 1;
}

/** Piste-distance query (MeshTerrain's sample grid satisfies this structurally). */
export interface PisteClearanceSource {
  nearest(x: number, z: number): { distance: number; halfWidth: number } | null;
}

/**
 * Seats a world XZ position onto the live terrain: the sampled ground when
 * the ray hits, the baked authoring height otherwise, always sunk `sinkM` so
 * grass-level gaps never show. Shared by signs and piste markers (the same
 * contract lift towers apply inline).
 */
export function seatOnGround(
  groundY: ((x: number, z: number) => number) | undefined,
  x: number,
  z: number,
  fallbackY: number,
  sinkM: number,
): number {
  const sampled = groundY?.(x, z);
  const seated = sampled !== undefined && Number.isFinite(sampled) ? sampled : fallbackY;
  return seated - sinkM;
}

/** Min XZ distance from a point to any lift path segment (load-time policy). */
export function liftClearance(definition: MountainDefinition): (x: number, z: number) => number {
  const segments: Array<{ ax: number; az: number; bx: number; bz: number }> = [];
  for (const lift of definition.lifts) {
    for (let k = 0; k < lift.path.length - 1; k++) {
      const a = lift.path[k]!;
      const b = lift.path[k + 1]!;
      segments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
    }
  }
  return (x: number, z: number): number => {
    let best = Infinity;
    for (const seg of segments) {
      const dx = seg.bx - seg.ax;
      const dz = seg.bz - seg.az;
      const lenSq = dx * dx + dz * dz;
      const t =
        lenSq > 0
          ? THREE.MathUtils.clamp(((x - seg.ax) * dx + (z - seg.az) * dz) / lenSq, 0, 1)
          : 0;
      const d = Math.hypot(x - (seg.ax + dx * t), z - (seg.az + dz * t));
      if (d < best) best = d;
    }
    return best;
  };
}

/** Terrain vertex context the scatter loop walks (owned by MeshTerrain). */
export interface TerrainScatterSource {
  readonly positions: Float32Array;
  readonly vertexCount: number;
  readonly normals: { getY(index: number): number };
  readonly groomW: Float32Array;
  readonly samples: PisteClearanceSource;
}

/** Reused scratch view of one terrain vertex — do not retain across calls. */
export interface ScatterVertex {
  x: number;
  y: number;
  z: number;
  ny: number;
  groomW: number;
}

/**
 * Deterministically scatters instances over terrain vertices into `mesh`
 * (created by the caller with its final capacity): every vertex that passes
 * `accept` claims its grid cell (one instance per `cell`-sized cell), a
 * `hash2` gate below `chance` keeps a deterministic fraction, and `place`
 * fills the composed matrix. Returns the number placed; the mesh is left at
 * that count with `instanceMatrix` marked for upload.
 */
export function scatterInstancedMesh(
  mesh: THREE.InstancedMesh,
  source: TerrainScatterSource,
  options: {
    /** Cell size (m) for the one-instance-per-cell dedup grid. */
    cell: number;
    /** Fraction of eligible cells that carry an instance (0..1). */
    chance: number;
    /** Slope/altitude/piste/lift clearance policy for a candidate vertex. */
    accept(vertex: ScatterVertex): boolean;
    /** Fills `matrix` for an accepted vertex (rnd = gate hash, r2 = shape hash). */
    place(vertex: ScatterVertex, rnd: number, r2: number, matrix: THREE.Matrix4): void;
  },
): number {
  const { positions, vertexCount, normals, groomW } = source;
  const budget = mesh.count;
  const matrix = new THREE.Matrix4();
  const taken = new Set<string>();
  const vertex: ScatterVertex = { x: 0, y: 0, z: 0, ny: 0, groomW: 0 };
  let placed = 0;
  for (let i = 0; i < vertexCount && placed < budget; i++) {
    vertex.x = positions[i * 3]!;
    vertex.y = positions[i * 3 + 1]!;
    vertex.z = positions[i * 3 + 2]!;
    vertex.ny = normals.getY(i);
    vertex.groomW = groomW[i]!;
    if (!options.accept(vertex)) continue;
    const key = `${Math.floor(vertex.x / options.cell)},${Math.floor(vertex.z / options.cell)}`;
    if (taken.has(key)) continue;
    const rnd = hash2(vertex.x, vertex.z);
    if (rnd > options.chance) continue;
    taken.add(key);
    options.place(vertex, rnd, hash2Alt(vertex.x, vertex.z), matrix);
    mesh.setMatrixAt(placed++, matrix);
  }
  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  return placed;
}
