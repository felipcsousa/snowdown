import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LiftDefinition } from '../../../simulation/mountain/MountainDefinition';
import type { PinePeakTerrain } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { baseHeight } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { fbm, hash01, smoothstep } from '../../../simulation/mountain/pinepeak/noise';
import { segmentDistance } from '../../../simulation/mountain/PisteTrackingSystem';
import { CORE_BOUNDS, LAKE } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { farSurfaceHeight } from './pinepeakTerrainMesh';

/**
 * PinePeak forests: dense stands of low-poly, snow-tipped conifers on the
 * massif (with trunk colliders — trees are the main off-piste hazard) and a
 * lighter carpet over the surrounding ranges. Instances are bucketed into
 * spatial tiles so the camera and the shadow camera cull whole tiles, and
 * each tile swaps a detailed / impostor-cone LOD by distance; in the core
 * the impostor is per 600 m block (one draw for the whole block past the
 * mid band) instead of per tile.
 */

const TILE_M = 300;
/** LOD bands by distance to the tile's footprint (m). */
const LOD_NEAR_M = 180;
const LOD_MID_M = 650;
/** Past these the fog has swallowed the stand: the tile is not drawn. */
const CULL_CORE_M = 4200;
const CULL_FAR_M = 5200;
/** Core tiles are small so the near band stays tight; the ranges' carpet is
 *  far-only and uses big tiles (fewer draw calls). */
const CORE_TILE_M = 150;
/** Far-band aggregation: one impostor draw per 600 m block when the whole
 *  block is past the mid band (the 150 m tiles only open up near the rider). */
const SUPER_TILE_M = 600;
const CORE_SPACING_M = 7.5;
const FAR_SPACING_M = 12;

export interface TreeInstance {
  x: number;
  y: number;
  z: number;
  scale: number;
}

const GREEN = new THREE.Color(0x24573f);
const GREEN_LIGHT = new THREE.Color(0x32704f);
const SNOW = new THREE.Color(0xf2f6fb);
const FAR_GREEN = new THREE.Color(0x224f3a);
const TRUNK = new THREE.Color(0x5b3f2c);

function paint(
  geo: THREE.BufferGeometry,
  color: THREE.Color | ((y: number) => THREE.Color),
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position!;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const c = typeof color === 'function' ? color(pos.getY(i)) : color;
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.deleteAttribute('uv');
  return g;
}

/** Detailed pine (~9 m at scale 1): trunk + three tiers with snow caps. */
export function makePineGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.28, 0.4, 2.2, 5);
  trunk.translate(0, 1.1, 0);
  parts.push(paint(trunk, TRUNK));
  const tiers: Array<[number, number, number]> = [
    [2.9, 4.4, 1.5],
    [2.25, 3.8, 3.6],
    [1.55, 3.4, 5.6],
  ];
  tiers.forEach(([r, h, y], i) => {
    const tier = new THREE.ConeGeometry(r, h, 7, 1, false);
    tier.rotateY(i * 0.45);
    tier.translate(0, y + h / 2, 0);
    parts.push(paint(tier, i === 1 ? GREEN_LIGHT : GREEN));
    // Snow cap sitting on the tier's upper third + a thin snowy skirt tip.
    const cap = new THREE.ConeGeometry(r * 0.46, h * 0.42, 7, 1, true);
    cap.rotateY(i * 0.45);
    cap.translate(0, y + h - h * 0.21 + 0.05, 0);
    parts.push(paint(cap, SNOW));
  });
  const merged = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  merged.computeVertexNormals();
  return merged;
}

/** Distant impostor: one cone, snowy tip. */
function makeFarPineGeometry(): THREE.BufferGeometry {
  const cone = new THREE.ConeGeometry(2.8, 9, 6, 1, true);
  cone.translate(0, 4.5 + 0.6, 0);
  const g = paint(cone, (y) => (y > 8.4 ? SNOW : FAR_GREEN));
  g.computeVertexNormals();
  return g;
}

/** Deterministic tree placement over the massif (collidable) and ranges. */
export function placeTrees(
  terrain: PinePeakTerrain,
  lifts: readonly LiftDefinition[],
  keepOut: ReadonlyArray<{ x: number; z: number; radius: number }> = [],
): { core: TreeInstance[]; far: TreeInstance[] } {
  const { grid } = terrain;
  const core: TreeInstance[] = [];
  const liftSegs = lifts.map((l) => {
    const a = l.path[0]!;
    const b = l.path[l.path.length - 1]!;
    return [a.x, a.z, b.x, b.z] as const;
  });

  const cols = Math.floor((CORE_BOUNDS.maxX - CORE_BOUNDS.minX) / CORE_SPACING_M);
  const rows = Math.floor((CORE_BOUNDS.maxZ - CORE_BOUNDS.minZ) / CORE_SPACING_M);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = CORE_BOUNDS.minX + (c + 0.1 + hash01(c, r, 3) * 0.8) * CORE_SPACING_M;
      const z = CORE_BOUNDS.minZ + (r + 0.1 + hash01(c, r, 5) * 0.8) * CORE_SPACING_M;
      const gc = Math.round((x - grid.originX) / grid.cellSize);
      const gr = Math.round((z - grid.originZ) / grid.cellSize);
      if (gc < 1 || gr < 1 || gc >= grid.cols - 1 || gr >= grid.rows - 1) continue;
      const k = gr * grid.cols + gc;
      const clearing = terrain.clearing[k]!;
      if (clearing > 0.6) continue;
      const y = terrain.heightAt(x, z);
      const hx = grid.heights[k + 1]! - grid.heights[k - 1]!;
      const hz = grid.heights[k + grid.cols]! - grid.heights[k - grid.cols]!;
      const slopeDeg = Math.atan(Math.hypot(hx, hz) / (2 * grid.cellSize)) * 57.2958;
      // Stands: clumpy density field, thinning with altitude and steepness.
      const stand = fbm(x / 340, z / 340, 3, 81);
      const detail = fbm(x / 60, z / 60, 2, 83);
      let density = smoothstep(-0.2, 0.3, stand + detail * 0.3);
      density *= 1 - smoothstep(520, 600, y + detail * 40);
      density *= 1 - smoothstep(34, 44, slopeDeg);
      density *= 1 - clearing;
      if (Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz) < 1.25) continue;
      if (liftSegs.some(([ax, az, bx, bz]) => segmentDistance(x, z, ax, az, bx, bz) < 13)) continue;
      if (keepOut.some((o) => Math.hypot(x - o.x, z - o.z) < o.radius)) continue;
      if (hash01(c, r, 7) > density * 0.9) continue;
      const scale = 0.75 + hash01(c, r, 9) * 0.7 + (1 - smoothstep(0, 450, y)) * 0.15;
      core.push({ x, y: y - 0.25, z, scale });
    }
  }

  // Surrounding ranges: sparse-looking carpet (non-collidable).
  const far: TreeInstance[] = [];
  const EXT = 4200;
  const n = Math.floor((EXT * 2) / FAR_SPACING_M);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const x = -EXT + (c + hash01(c, r, 13)) * FAR_SPACING_M;
      const z = -EXT + (r + hash01(c, r, 15)) * FAR_SPACING_M;
      if (
        x > CORE_BOUNDS.minX - 20 &&
        x < CORE_BOUNDS.maxX + 20 &&
        z > CORE_BOUNDS.minZ - 20 &&
        z < CORE_BOUNDS.maxZ + 20
      ) {
        continue;
      }
      // Cheap stand noise first: most candidates die before any height query.
      const stand = fbm(x / 420, z / 420, 3, 91);
      const standDensity = smoothstep(0.05, 0.3, stand);
      if (standDensity <= 0 || hash01(c, r, 17) > standDensity * 0.85) continue;
      const y = baseHeight(x, z);
      if (y + stand * 80 > 560) continue;
      const slope =
        Math.hypot(
          baseHeight(x + 8, z) - baseHeight(x - 8, z),
          baseHeight(x, z + 8) - baseHeight(x, z - 8),
        ) / 16;
      let density = 1 - smoothstep(380, 560, y + stand * 80);
      density *= 1 - smoothstep(0.5, 0.75, slope);
      if (hash01(c, r, 23) > density) continue;
      far.push({ x, y: farSurfaceHeight(x, z) - 0.6, z, scale: 1.1 + hash01(c, r, 19) * 0.8 });
    }
  }
  return { core, far };
}

interface Tile {
  /** XZ footprint of the tile's trees. */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** One InstancedMesh per near variant (empty for far-only tiles). */
  near: THREE.InstancedMesh[];
  mid: THREE.InstancedMesh | null;
  /** Tile impostor; core tiles have none — their 600 m block impostor
   *  covers them (only the ranges' carpet carries a per-tile far). */
  far: THREE.InstancedMesh | null;
  cullM: number;
  /** Currently shown band (0 near, 1 mid, 2 far, 3 culled). */
  band: number;
}

interface SuperTile {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  far: THREE.InstancedMesh;
  children: Tile[];
  cullM: number;
  /** 0 = children resolve their own bands, 2 = block impostor, 3 = culled. */
  mode: number;
}

/** Distance from (x, z) to a tile footprint (0 inside). */
function tileDistance(
  tile: { minX: number; maxX: number; minZ: number; maxZ: number },
  x: number,
  z: number,
): number {
  const dx = Math.max(tile.minX - x, 0, x - tile.maxX);
  const dz = Math.max(tile.minZ - z, 0, z - tile.maxZ);
  return Math.hypot(dx, dz);
}

/** Blender conifers (pinepeakLibrary) — owned by the library, not the forest. */
export interface ForestTemplates {
  near: readonly THREE.BufferGeometry[];
  /** ~70-tri stand-in for the mid band (falls back to `far`). */
  mid?: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
}

export interface ForestVisuals {
  group: THREE.Group;
  update(camera: THREE.Camera): void;
  dispose(): void;
}

export function buildForest(
  trees: { core: TreeInstance[]; far: TreeInstance[] },
  templates?: ForestTemplates,
): ForestVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-forest';
  const ownsGeometry = !templates;
  const nearGeos = templates ? [...templates.near] : [makePineGeometry()];
  const farGeo = templates ? templates.far : makeFarPineGeometry();
  const midGeo = templates?.mid ?? farGeo;
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.92,
    metalness: 0,
  });

  const buckets = new Map<string, TreeInstance[]>();
  const bucketsFarOnly = new Map<string, TreeInstance[]>();
  const keyOf = (t: TreeInstance, size = TILE_M): string =>
    `${Math.floor(t.x / size)}:${Math.floor(t.z / size)}`;
  for (const t of trees.core) {
    const key = keyOf(t, CORE_TILE_M);
    let list = buckets.get(key);
    if (!list) buckets.set(key, (list = []));
    list.push(t);
  }
  for (const t of trees.far) {
    const key = keyOf(t, SUPER_TILE_M);
    let list = bucketsFarOnly.get(key);
    if (!list) bucketsFarOnly.set(key, (list = []));
    list.push(t);
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const tint = new THREE.Color();
  const fill = (mesh: THREE.InstancedMesh, list: readonly TreeInstance[]): void => {
    list.forEach((t, i) => {
      const h = hash01(Math.round(t.x * 10), Math.round(t.z * 10), 29);
      e.set(0, h * Math.PI * 2, 0);
      q.setFromEuler(e);
      s.set(t.scale * (0.9 + h * 0.2), t.scale, t.scale * (0.9 + h * 0.2));
      p.set(t.x, t.y, t.z);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
      const v = 0.86 + h * 0.22;
      tint.setRGB(v, v * (0.98 + h * 0.04), v);
      mesh.setColorAt(i, tint);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  };

  const tiles: Tile[] = [];
  const makeTile = (list: TreeInstance[], collidable: boolean): Tile => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const t of list) {
      minX = Math.min(minX, t.x);
      maxX = Math.max(maxX, t.x);
      minZ = Math.min(minZ, t.z);
      maxZ = Math.max(maxZ, t.z);
    }
    // Only the ranges' carpet carries a per-tile impostor: core tiles share
    // their 600 m block's far, so the mid→far swap happens for a whole block
    // (one draw) instead of opening up to 16 tile impostors at once.
    let far: THREE.InstancedMesh | null = null;
    if (!collidable) {
      far = new THREE.InstancedMesh(farGeo, material, list.length);
      fill(far, list);
      far.castShadow = false;
      far.receiveShadow = false;
      group.add(far);
    }
    const near: THREE.InstancedMesh[] = [];
    let mid: THREE.InstancedMesh | null = null;
    if (collidable) {
      mid = new THREE.InstancedMesh(midGeo, material, list.length);
      fill(mid, list);
      mid.castShadow = true; // only tiles inside the shadow frustum draw there
      mid.receiveShadow = true;
      mid.visible = false;
      group.add(mid);
      // Variant per tree from a position hash: stands mix both silhouettes.
      const byVariant = nearGeos.map((): TreeInstance[] => []);
      for (const t of list) {
        const v = Math.floor(
          hash01(Math.round(t.x * 7), Math.round(t.z * 7), 31) * nearGeos.length,
        );
        byVariant[Math.min(v, nearGeos.length - 1)]!.push(t);
      }
      byVariant.forEach((variantList, v) => {
        if (variantList.length === 0) return;
        const mesh = new THREE.InstancedMesh(nearGeos[v]!, material, variantList.length);
        fill(mesh, variantList);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.visible = false;
        group.add(mesh);
        near.push(mesh);
      });
    }
    const tile: Tile = {
      minX,
      maxX,
      minZ,
      maxZ,
      near,
      mid,
      far,
      cullM: collidable ? CULL_CORE_M : CULL_FAR_M,
      band: -1,
    };
    tiles.push(tile);
    return tile;
  };
  // Core: 150 m tiles grouped under 600 m blocks with a block impostor.
  const supers = new Map<string, { trees: TreeInstance[]; children: Tile[] }>();
  for (const list of buckets.values()) {
    const tile = makeTile(list, true);
    const key = keyOf(list[0]!, SUPER_TILE_M);
    let sup = supers.get(key);
    if (!sup) supers.set(key, (sup = { trees: [], children: [] }));
    sup.trees.push(...list);
    sup.children.push(tile);
  }
  const superTiles: SuperTile[] = [];
  for (const sup of supers.values()) {
    const far = new THREE.InstancedMesh(farGeo, material, sup.trees.length);
    fill(far, sup.trees);
    far.castShadow = false;
    group.add(far);
    superTiles.push({
      minX: Math.min(...sup.children.map((c) => c.minX)),
      maxX: Math.max(...sup.children.map((c) => c.maxX)),
      minZ: Math.min(...sup.children.map((c) => c.minZ)),
      maxZ: Math.max(...sup.children.map((c) => c.maxZ)),
      far,
      children: sup.children,
      cullM: CULL_CORE_M,
      mode: -1,
    });
  }
  // The ranges' carpet is far-only: big tiles straight away.
  const rangeTiles = [...bucketsFarOnly.values()].map((list) => makeTile(list, false));

  const setBand = (tile: Tile, band: number): void => {
    if (band === tile.band) return;
    tile.band = band;
    for (const mesh of tile.near) mesh.visible = band === 0;
    if (tile.mid) tile.mid.visible = band === 1;
    if (tile.far) tile.far.visible = band === 2;
  };

  let lastX = Number.NaN;
  let lastZ = Number.NaN;
  return {
    group,
    update(camera) {
      const cx = camera.position.x;
      const cz = camera.position.z;
      if (Math.abs(cx - lastX) < 8 && Math.abs(cz - lastZ) < 8) return;
      lastX = cx;
      lastZ = cz;
      for (const sup of superTiles) {
        const d = tileDistance(sup, cx, cz);
        const mode = d > sup.cullM ? 3 : d > LOD_MID_M ? 2 : 0;
        sup.far.visible = mode === 2;
        if (mode !== 0) {
          if (mode !== sup.mode) for (const child of sup.children) setBand(child, 3);
        } else {
          for (const child of sup.children) {
            const dc = tileDistance(child, cx, cz);
            // Core tiles have no far of their own: past the mid band a child
            // stays on the mid mesh until the whole 600 m block swaps to its
            // impostor (mode 2, above — guaranteed when every child is past
            // the mid band, since a block's distance is the minimum over
            // its children's).
            setBand(child, dc < LOD_NEAR_M ? 0 : 1);
          }
        }
        sup.mode = mode;
      }
      for (const tile of rangeTiles) {
        setBand(tile, tileDistance(tile, cx, cz) > tile.cullM ? 3 : 2);
      }
    },
    dispose() {
      if (ownsGeometry) {
        for (const g of nearGeos) g.dispose();
        farGeo.dispose();
      }
      // (midGeo is the library's, or farGeo when procedural)
      material.dispose();
      for (const tile of tiles) {
        for (const mesh of tile.near) mesh.dispose();
        tile.mid?.dispose();
        tile.far?.dispose();
      }
      for (const sup of superTiles) sup.far.dispose();
      group.removeFromParent();
    },
  };
}
