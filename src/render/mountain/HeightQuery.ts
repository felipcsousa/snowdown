/**
 * Load-time terrain height queries without full-mesh raycasts (P12.2).
 * Buckets collider triangles into a coarse XZ hash; a query tests only the
 * bucket's triangles against a vertical ray (barycentric topmost hit).
 * Dressing seating and tower seating do ~1000 of these at boot — against a
 * whole-mesh THREE.Raycaster that cost is tens of seconds, here it is
 * microseconds. Not a per-tick physics surface: gameplay keeps its Rapier/
 * probe ports.
 */
export class TerrainHeightQuery {
  private readonly cells = new Map<string, number[]>();
  private readonly positions: Float32Array;
  private readonly indices: Uint32Array;
  private readonly cellSize: number;

  constructor(positions: Float32Array, indices: Uint32Array, cellSize = 48) {
    this.positions = positions;
    this.indices = indices;
    this.cellSize = cellSize;
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t]! * 3;
      const b = indices[t + 1]! * 3;
      const c = indices[t + 2]! * 3;
      const minX = Math.min(positions[a]!, positions[b]!, positions[c]!);
      const maxX = Math.max(positions[a]!, positions[b]!, positions[c]!);
      const minZ = Math.min(positions[a + 2]!, positions[b + 2]!, positions[c + 2]!);
      const maxZ = Math.max(positions[a + 2]!, positions[b + 2]!, positions[c + 2]!);
      for (let cx = Math.floor(minX / cellSize); cx <= Math.floor(maxX / cellSize); cx++) {
        for (let cz = Math.floor(minZ / cellSize); cz <= Math.floor(maxZ / cellSize); cz++) {
          const key = `${cx},${cz}`;
          const bucket = this.cells.get(key);
          if (bucket) bucket.push(t);
          else this.cells.set(key, [t]);
        }
      }
    }
  }

  /** Topmost surface height at (x, z); NaN when the ray misses the surface. */
  heightAt(x: number, z: number): number {
    const bucket = this.cells.get(
      `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`,
    );
    if (!bucket) return Number.NaN;
    let best = Number.NaN;
    const p = this.positions;
    for (const t of bucket) {
      const ia = this.indices[t]! * 3;
      const ib = this.indices[t + 1]! * 3;
      const ic = this.indices[t + 2]! * 3;
      const ax = p[ia]!,
        ay = p[ia + 1]!,
        az = p[ia + 2]!;
      const bx = p[ib]!,
        by = p[ib + 1]!,
        bz = p[ib + 2]!;
      const cx = p[ic]!,
        cy = p[ic + 1]!,
        cz = p[ic + 2]!;
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-9) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
      const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
      const l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      const y = l1 * ay + l2 * by + l3 * cy;
      if (!Number.isFinite(y)) continue;
      if (!Number.isFinite(best) || y > best) best = y;
    }
    return best;
  }
}
