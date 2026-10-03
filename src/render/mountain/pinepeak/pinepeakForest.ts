import { ForestLodBlend, BandMixer, forestDissolve } from './forestLodBlend';
import { SceneryResidency, type ResidencyStats, type SceneryChunk } from './sceneryResidency';
import { renderQuality, isMobileTier } from '../../quality';
import { applyAssetSurface } from './assetSurfaces';
import { foliageMaterialContact } from './pinepeakFoliageMaterial';
import type { FoliageTouch } from './pinepeakFoliageContact';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LiftDefinition } from '../../../simulation/mountain/MountainDefinition';
import type { PinePeakTerrain } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { baseHeight } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { fbm, hash01, smoothstep } from '../../../simulation/mountain/pinepeak/noise';
import { segmentDistance } from '../../../simulation/mountain/PisteTrackingSystem';
import { CORE_BOUNDS, LAKE } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { farSurfaceHeight } from './pinepeakTerrainMesh';
import { applyDistanceHaze } from '../../distanceHaze';
import { simplifierReady, simplifyFlatGeometry } from '../../meshSimplify';
import { paintGeometry } from './geometryPaint';
import { liftEndpoints } from './pinepeakNodes';

/**
 * PinePeak forests: dense stands of low-poly, snow-tipped conifers on the
 * massif (with trunk colliders — trees are the main off-piste hazard) and a
 * lighter carpet over the surrounding ranges. Core instances are bucketed
 * into spatial tiles so the camera and the shadow camera cull whole tiles,
 * each tile swapping a detailed / impostor-cone LOD by distance; the ranges'
 * carpet uses spatially culled blocks of cheap impostors.
 */

const TILE_M = 300;
/** LOD bands by distance to the tile's footprint (m). */
/** Detail bands (m); the phone tier pulls both in (see quality.ts). */
const LOD_NEAR_M = isMobileTier() ? 80 : 180;
const LOD_MID_M = isMobileTier() ? 380 : 650;
/** Inside the near band, only tiles this close draw the full conifer; the
 *  rest draw its decimated twin. Bands are per 150 m tile, so without this a
 *  pine 300 m away cost as much as the one beside the piste. */
const NEAR_FULL_M = isMobileTier() ? 20 : 45;
/** A super tile's block impostor takes over this far past the mid band, and
 *  gives the tiles back only once clearly inside it (×SUPER_MID_SLACK). */
const SUPER_MID_M = LOD_MID_M + 80;
const SUPER_MID_SLACK = 1.08;
/** The near band keeps its tiles this far past the limit they entered by. */
const NEAR_BAND_SLACK = 1.12;
/** The full conifer holds the tile this far past the swap distance before it
 *  dissolves into its twin (and back): no thrash at the boundary. */
const DETAIL_SWAP_SLACK = 1.25;
/** Triangles the twin keeps, and how far it may stray (fraction of height). */
const LITE_RATIO = 0.4;
const LITE_ERROR = 0.035;
/** The full conifer and its twin trade places over this long (s), dissolving
 *  through each other. The swap used to be instant, and a whole tile of pines
 *  changing silhouette twenty metres from the camera is what "trees that
 *  suddenly change" was. */
const DETAIL_FADE_SEC = 0.45;
/** Detail this close to the camera is never evicted, only hidden while it is
 *  off screen: turning back toward it must not show the impostor first. */
const KEEP_RESIDENT_M = LOD_NEAR_M + 60;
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

const RAD2DEG = 180 / Math.PI;

/** Slope at a height-grid cell, in degrees: the rise over the two-cell run
 *  that the placement scans sample either side of a point. (Forest and rocks
 *  thin out on the same steepness, so they read the same number.) */
export function gridSlopeDeg(dhx: number, dhz: number, cell: number): number {
  return Math.atan(Math.hypot(dhx, dhz) / (2 * cell)) * RAD2DEG;
}

const GREEN = new THREE.Color(0x24573f);
const GREEN_LIGHT = new THREE.Color(0x32704f);
const SNOW = new THREE.Color(0xf2f6fb);
const FAR_GREEN = new THREE.Color(0x224f3a);
const TRUNK = new THREE.Color(0x5b3f2c);

/** Detailed pine (~9 m at scale 1): trunk + three tiers with snow caps. */
export function makePineGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.28, 0.4, 2.2, 5);
  trunk.translate(0, 1.1, 0);
  parts.push(paintGeometry(trunk, TRUNK));
  const tiers: Array<[number, number, number]> = [
    [2.9, 4.4, 1.5],
    [2.25, 3.8, 3.6],
    [1.55, 3.4, 5.6],
  ];
  tiers.forEach(([r, h, y], i) => {
    const tier = new THREE.ConeGeometry(r, h, 7, 1, false);
    tier.rotateY(i * 0.45);
    tier.translate(0, y + h / 2, 0);
    parts.push(paintGeometry(tier, i === 1 ? GREEN_LIGHT : GREEN));
    // Snow cap sitting on the tier's upper third + a thin snowy skirt tip.
    const cap = new THREE.ConeGeometry(r * 0.46, h * 0.42, 7, 1, true);
    cap.rotateY(i * 0.45);
    cap.translate(0, y + h - h * 0.21 + 0.05, 0);
    parts.push(paintGeometry(cap, SNOW));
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
  const g = paintGeometry(cone, (y) => (y > 8.4 ? SNOW : FAR_GREEN));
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
    const { a, b } = liftEndpoints(l);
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
      const slopeDeg = gridSlopeDeg(hx, hz, grid.cellSize);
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
      // Glades: small openings inside a stand, so a wood is not one even
      // carpet of trunks on a lattice.
      if (density > 0.55 && fbm(x / 26, z / 26, 2, 87) < -0.22) continue;
      // A stand has a profile: old tall trees in its heart, young ones
      // thinning out toward the edge (and toward the pistes it frames).
      const scale =
        0.58 + density * 0.5 + hash01(c, r, 9) * 0.5 + (1 - smoothstep(0, 450, y)) * 0.15;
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
  /** Which near silhouette each `near` mesh draws. */
  nearVariant: number[];
  /** Decimated twins of `near` (same instances), made on first use. */
  nearLite: THREE.InstancedMesh[];
  /** Which of the two the tile is heading for, and how far along (0 = full
   *  conifer, 1 = twin). */
  wantLite: boolean;
  liteK: number;
  mid: THREE.InstancedMesh[];
  far: THREE.InstancedMesh;
  cullM: number;
  /** Currently shown band (0 near, 1 mid, 2 far, 3 culled). */
  band: number;
  blend: ForestLodBlend;
  fades: Array<{ band: number; fade: ReturnType<typeof forestDissolve>; lite?: boolean }>;
  detailRoot: THREE.Group | null;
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
  /** Near conifers, from the least to the most snow-laden: the forest hangs
   *  more snow on the trees higher up the mountain. */
  near: readonly THREE.BufferGeometry[];
  /** Authored lighter twins of `near`, one each (else decimated at run time). */
  lite?: readonly THREE.BufferGeometry[];
  /** Stand-ins for the mid band: one per `near` variant, or a single one
   *  for every tree (none: `far` stands in). */
  mid?: readonly THREE.BufferGeometry[];
  far: THREE.BufferGeometry;
}

/** Altitudes (m) between which the snow-laden variants take over. */
const SNOWLINE_LOW_M = 120;
const SNOWLINE_HIGH_M = 540;

/** Which near variant a tree wears: a hash, pushed toward the snow-laden end
 *  of the list by altitude. */
export function pineVariant(tree: TreeInstance, variants: number): number {
  if (variants <= 1) return 0;
  const h = hash01(Math.round(tree.x * 7), Math.round(tree.z * 7), 31);
  const high = smoothstep(SNOWLINE_LOW_M, SNOWLINE_HIGH_M, tree.y);
  const v = Math.floor((h * 0.7 + high * 0.45) * variants);
  return Math.max(0, Math.min(variants - 1, v));
}

export interface ForestVisuals {
  group: THREE.Group;
  update(camera: THREE.Camera): void;
  touch(events: readonly FoliageTouch[]): void;
  stats(): ResidencyStats;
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
  // One mid mesh per variant when each has its own stand-in; else one for all.
  const midGeos: readonly THREE.BufferGeometry[] =
    templates?.mid && templates.mid.length > 0 ? templates.mid : [farGeo];
  const midPerVariant = midGeos.length === nearGeos.length && nearGeos.length > 1;
  const authoredLite =
    templates?.lite && templates.lite.length === nearGeos.length ? templates.lite : null;
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.92,
    metalness: 0,
  });

  const foliage = foliageMaterialContact(material);
  applyAssetSurface(material, 'pine', 1.6);

  const distantMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  applyDistanceHaze(distantMaterial, 500, 2200, 0.62);
  const detailChunks: SceneryChunk[] = [];
  const buckets = new Map<string, TreeInstance[]>();
  const keyOf = (t: TreeInstance, size = TILE_M): string =>
    `${Math.floor(t.x / size)}:${Math.floor(t.z / size)}`;
  for (const t of trees.core) {
    const key = keyOf(t, CORE_TILE_M);
    let list = buckets.get(key);
    if (!list) buckets.set(key, (list = []));
    list.push(t);
  }
  // Spatial blocks keep the horizon while allowing offscreen carpet culling.
  const carpetBuckets = new Map<string, TreeInstance[]>();
  const lowQuality = renderQuality() === 'low';
  trees.far.forEach((t, i) => {
    if (lowQuality && i % 3 !== 0) return;
    const key = keyOf(t, SUPER_TILE_M);
    const list = carpetBuckets.get(key) ?? [];
    list.push(t);
    carpetBuckets.set(key, list);
  });
  const carpetTrees = [...carpetBuckets.values()];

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
    const far = new THREE.InstancedMesh(farGeo, distantMaterial, list.length);
    fill(far, list);
    far.castShadow = false;
    far.receiveShadow = false;
    group.add(far);
    const near: THREE.InstancedMesh[] = [];
    const nearVariant: number[] = [];
    const mid: THREE.InstancedMesh[] = [];
    const tile: Tile = {
      minX,
      maxX,
      minZ,
      maxZ,
      near,
      nearVariant,
      nearLite: [],
      wantLite: false,
      liteK: 0,
      mid,
      far,
      cullM: collidable ? CULL_CORE_M : CULL_FAR_M,
      band: 2,
      blend: new ForestLodBlend(),
      fades: [{ band: 2, fade: forestDissolve(far) }],
      detailRoot: null,
    };
    tiles.push(tile);
    if (collidable) {
      far.computeBoundingSphere();
      detailChunks.push({
        bounds: far.boundingSphere!.clone(),
        create() {
          const detailRoot = new THREE.Group();
          tile.detailRoot = detailRoot;

          // Variant per tree: stands mix the silhouettes, snowier with height.
          const byVariant = nearGeos.map((): TreeInstance[] => []);
          for (const t of list) byVariant[pineVariant(t, nearGeos.length)]!.push(t);
          const addMid = (geometry: THREE.BufferGeometry, trees: readonly TreeInstance[]): void => {
            if (trees.length === 0) return;
            const mesh = new THREE.InstancedMesh(geometry, distantMaterial, trees.length);
            fill(mesh, trees);
            mesh.castShadow = true; // only tiles inside the shadow frustum draw there
            mesh.receiveShadow = true;
            mesh.visible = false;
            detailRoot.add(mesh);
            mid.push(mesh);
            tile.fades.push({ band: 1, fade: forestDissolve(mesh) });
          };
          if (midPerVariant) byVariant.forEach((trees, v) => addMid(midGeos[v]!, trees));
          else addMid(midGeos[0]!, list);
          byVariant.forEach((variantList, v) => {
            if (variantList.length === 0) return;
            const mesh = new THREE.InstancedMesh(nearGeos[v]!, material, variantList.length);
            fill(mesh, variantList);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.visible = false;
            detailRoot.add(mesh);
            near.push(mesh);
            nearVariant.push(v);
            tile.fades.push({ band: 0, fade: forestDissolve(mesh) });
          });

          tile.band = 2;
          return {
            root: detailRoot,
            dispose() {
              for (const entry of tile.fades.filter((entry) => entry.band !== 2))
                entry.fade.dispose();
              tile.fades = tile.fades.filter((entry) => entry.band === 2);
              tile.detailRoot = null;
              tile.blend.reset();
              for (const mesh of near) mesh.dispose();
              for (const mesh of tile.nearLite) mesh.dispose();
              near.length = 0;
              nearVariant.length = 0;
              tile.nearLite.length = 0;
              tile.wantLite = false;
              tile.liteK = 0;
              for (const mesh of mid) mesh.dispose();
              mid.length = 0;
              tile.band = -1;
              detailRoot.removeFromParent();
            },
          };
        },
      });
    }
    return tile;
  };
  // Core: 150 m tiles grouped under 600 m blocks with a block impostor.
  const supers = new Map<string, { trees: TreeInstance[]; children: Tile[] }>();
  for (const list of buckets.values()) {
    const tile = makeTile(list, true);
    tile.far.visible = false;
    const key = keyOf(list[0]!, SUPER_TILE_M);
    let sup = supers.get(key);
    if (!sup) supers.set(key, (sup = { trees: [], children: [] }));
    sup.trees.push(...list);
    sup.children.push(tile);
  }
  const superTiles: SuperTile[] = [];
  for (const sup of supers.values()) {
    const far = new THREE.InstancedMesh(farGeo, distantMaterial, sup.trees.length);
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
  // Keep cheap horizon trees resident, including a thinner carpet on low quality.
  const carpet: THREE.InstancedMesh[] = [];
  for (const list of carpetTrees) {
    if (list.length === 0) continue;
    const mesh = new THREE.InstancedMesh(farGeo, distantMaterial, list.length);
    fill(mesh, list);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    carpet.push(mesh);
  }

  const mixer = new BandMixer();
  const setBand = (tile: Tile, band: number, now: number): void => {
    if (band === 3) {
      tile.blend.reset();
      tile.fades.forEach(({ fade }) => fade.set(0));
      tile.band = 3;
      return;
    }
    // No detail built yet: the impostor stands in. Detail that is merely
    // hidden (off screen) keeps its band, so it is right the moment it is
    // shown again instead of dissolving in from the impostor.
    if (!tile.detailRoot) {
      tile.blend.reset();
      band = 2;
    }
    tile.blend.set(band, now);
    tile.band = band;
    // The near band's share of the screen door is split between the full
    // conifer and its twin: complementary intervals, never a hole.
    const intervals = mixer.intervals(tile.fades, tile.blend.weights, tile.liteK);
    tile.fades.forEach(({ fade }, i) => {
      const { lower, upper } = intervals[i]!;
      fade.set(upper - lower, lower);
    });
  };

  // Decimated twins of the near conifers, built once the simplifier's WASM
  // is up (a frame or two after load); until then every near tile is full.
  let liteGeos: Array<THREE.BufferGeometry | null> | null = null;
  let ownsLite = false;
  /** The twins of a tile's near meshes: same instances (the instance buffers
   *  are shared, not copied), the decimated geometry. False until they exist. */
  const ensureTwins = (tile: Tile): boolean => {
    if (tile.nearLite.length > 0) return true;
    if (!tile.detailRoot || tile.near.length === 0) return false;
    if (!liteGeos) {
      if (authoredLite) liteGeos = [...authoredLite];
      else {
        if (!simplifierReady()) return false;
        liteGeos = nearGeos.map((g) => simplifyFlatGeometry(g, LITE_RATIO, LITE_ERROR));
        ownsLite = true;
      }
    }
    if (tile.nearVariant.some((v) => !liteGeos![v])) return false;
    tile.near.forEach((mesh, i) => {
      const twin = new THREE.InstancedMesh(liteGeos![tile.nearVariant[i]!]!, material, mesh.count);
      twin.instanceMatrix = mesh.instanceMatrix;
      twin.instanceColor = mesh.instanceColor;
      twin.boundingSphere = mesh.boundingSphere;
      twin.castShadow = true;
      twin.receiveShadow = true;
      twin.visible = false;
      tile.detailRoot!.add(twin);
      tile.nearLite.push(twin);
      tile.fades.push({ band: 0, fade: forestDissolve(twin), lite: true });
    });
    return true;
  };
  /** Moves a tile toward the full conifer or its twin. While the near band
   *  is not on screen there is nothing to dissolve: it simply is what it
   *  should be when it appears. */
  const setDetail = (tile: Tile, lite: boolean, dt: number): void => {
    tile.wantLite = lite && ensureTwins(tile);
    const goal = tile.wantLite ? 1 : 0;
    if (tile.liteK === goal) return;
    const showing = tile.blend.weights[0]! > 0.01 && tile.detailRoot?.visible === true;
    const step = showing ? dt / DETAIL_FADE_SEC : 1;
    tile.liteK =
      goal > tile.liteK ? Math.min(goal, tile.liteK + step) : Math.max(goal, tile.liteK - step);
  };

  // Prewarm before the visible mid band; budget and delayed retirement remain bounded.
  const residency = new SceneryResidency(group, detailChunks, {
    rangeM: LOD_MID_M + 150,
    graceSec: 5,
    buildsPerUpdate: 2,
    frustumMarginM: 100,
    keepWithinM: KEEP_RESIDENT_M,
  });
  let lastNow = performance.now() / 1000;
  return {
    group,
    touch: (events) => foliage.touch(events),
    update(camera) {
      const now = performance.now() / 1000;
      const dt = Math.min(0.1, Math.max(0, now - lastNow));
      lastNow = now;
      foliage.update(now);
      const cx = camera.position.x;
      const cz = camera.position.z;
      residency.update(camera, now);
      for (const sup of superTiles) {
        const d = tileDistance(sup, cx, cz);
        const mode =
          d > sup.cullM ? 3 : d > SUPER_MID_M * (sup.mode === 0 ? SUPER_MID_SLACK : 1) ? 2 : 0;
        sup.far.visible = mode === 2;
        if (mode !== 0) {
          if (mode !== sup.mode) for (const child of sup.children) setBand(child, 3, now);
        } else {
          for (const child of sup.children) {
            const dc = tileDistance(child, cx, cz);
            const nearLimit = LOD_NEAR_M * (child.band === 0 ? NEAR_BAND_SLACK : 1);
            if (child.near.length > 0)
              setDetail(child, dc > NEAR_FULL_M * (child.wantLite ? 1 : DETAIL_SWAP_SLACK), dt);
            setBand(child, dc < nearLimit ? 0 : dc < LOD_MID_M ? 1 : 2, now);
          }
        }
        sup.mode = mode;
      }
    },
    stats: () => residency.stats(),
    dispose() {
      residency.dispose();
      distantMaterial.dispose();
      if (ownsGeometry) {
        for (const g of nearGeos) g.dispose();
        farGeo.dispose();
      }
      // (midGeo is the library's, or farGeo when procedural)
      material.dispose();
      if (ownsLite) for (const g of liteGeos ?? []) g?.dispose();
      for (const tile of tiles) {
        tile.fades.forEach(({ fade }) => fade.dispose());
        for (const mesh of tile.near) mesh.dispose();
        for (const mesh of tile.nearLite) mesh.dispose();
        for (const mesh of tile.mid) mesh.dispose();
        tile.far.dispose();
      }
      for (const sup of superTiles) sup.far.dispose();
      for (const mesh of carpet) mesh.dispose();
      group.removeFromParent();
    },
  };
}
