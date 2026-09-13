import type { Vec3 } from '../state/Vec3';

/**
 * Baked height terrain: the single shared numeric surface consumed by physics
 * (heightfield collider), rendering (mesh) and tests. Pure data + sampling —
 * no Three.js, no physics engine (P7). The graybox generator bakes it once;
 * a future GLB pipeline will produce the same structure (or a trimesh — the
 * simulation only ever sees physics raycasts, never this type directly).
 */
export interface TerrainGrid {
  /** Grid points along +X. */
  cols: number;
  /** Grid points along +Z. */
  rows: number;
  /** Meters between adjacent grid points (uniform). */
  cellSize: number;
  /** World X of grid point (row 0, col 0). */
  originX: number;
  /** World Z of grid point (row 0, col 0). */
  originZ: number;
  /** Absolute world Y per grid point, row-major: heights[row * cols + col]. */
  heights: Float32Array;
  /** 0 = off-piste snow, else pisteIndex + 1 (groomed corridor mask). */
  groomed: Uint8Array;
}

export function createTerrainGrid(
  cols: number,
  rows: number,
  cellSize: number,
  originX: number,
  originZ: number,
): TerrainGrid {
  return {
    cols,
    rows,
    cellSize,
    originX,
    originZ,
    heights: new Float32Array(cols * rows),
    groomed: new Uint8Array(cols * rows),
  };
}

export function heightIndex(grid: TerrainGrid, col: number, row: number): number {
  return row * grid.cols + col;
}

/** World X of a grid column. */
export function gridWorldX(grid: TerrainGrid, col: number): number {
  return grid.originX + col * grid.cellSize;
}

/** World Z of a grid row. */
export function gridWorldZ(grid: TerrainGrid, row: number): number {
  return grid.originZ + row * grid.cellSize;
}

/** Sampling-only view: TerrainGrid sem a máscara groomed (compatível com HeightfieldDesc). */
export type TerrainSampleGrid = Pick<
  TerrainGrid,
  'cols' | 'rows' | 'cellSize' | 'originX' | 'originZ' | 'heights'
>;

/**
 * Bilinear height at a world position. Positions outside the grid clamp to
 * the border (the graybox valley walls rise at the edges, so clamping is
 * visually and physically benign).
 */
export function terrainHeightAt(grid: TerrainSampleGrid, x: number, z: number): number {
  const fx = (x - grid.originX) / grid.cellSize;
  const fz = (z - grid.originZ) / grid.cellSize;
  // Clamped cell + local coords: outside positions sit flat on the border cell.
  const col0 = Math.floor(clampF(fx, 0, grid.cols - 1 - 1e-6));
  const row0 = Math.floor(clampF(fz, 0, grid.rows - 1 - 1e-6));
  const tx = clampF(fx - col0, 0, 1);
  const tz = clampF(fz - row0, 0, 1);

  const h00 = grid.heights[row0 * grid.cols + col0]!;
  const h10 = grid.heights[row0 * grid.cols + col0 + 1]!;
  const h01 = grid.heights[(row0 + 1) * grid.cols + col0]!;
  const h11 = grid.heights[(row0 + 1) * grid.cols + col0 + 1]!;
  return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
}

/** Surface normal via central differences (1 m spacing), normalized. */
export function terrainNormalAt(grid: TerrainSampleGrid, x: number, z: number, out?: Vec3): Vec3 {
  const d = 1;
  const dx = terrainHeightAt(grid, x + d, z) - terrainHeightAt(grid, x - d, z);
  const dz = terrainHeightAt(grid, x, z + d) - terrainHeightAt(grid, x, z - d);
  // Normal of heightfield y = h(x,z): (-dh/dx, 1, -dh/dz) normalized (2d cancels).
  const n = out ?? { x: 0, y: 1, z: 0 };
  const len = Math.hypot(dx, 2 * d, dz);
  n.x = -dx / len;
  n.y = (2 * d) / len;
  n.z = -dz / len;
  return n;
}

function clampF(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
