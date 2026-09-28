export type AssetType = 'glb' | 'texture' | 'json';

export interface AssetEntry {
  id: string;
  type: AssetType;
  url: string;
}

/** Path (relative to base) of the Blender-exported El Colorado content. */
export const EL_COLORADO_ASSET_DIR = 'assets/mountains/el-colorado';

/**
 * Manifest-first asset list. Every downloadable asset must be declared here so
 * loading stays observable and progressive (docs/ASSET_PIPELINE.md).
 */
export const bootstrapManifest: readonly AssetEntry[] = [];

/** User-provided rigid rider mesh (no rig/animations, Y-up, ~1 m tall) plus
 *  the Blender-authored pose variant (same base + carve/brake/skate morph
 *  targets) — loadCharacter prefers the pose-enriched one when present. */
export const characterManifest: readonly AssetEntry[] = [
  {
    id: 'character-explorer',
    type: 'glb',
    url: 'assets/characters/explorer-rigged.glb',
  },
  {
    id: 'character-snowboarder',
    type: 'glb',
    url: 'assets/characters/snowboarder.glb',
  },
  {
    id: 'character-poses',
    type: 'glb',
    url: 'assets/characters/snowboarder-poses.glb',
  },
];

/** Blender snowboard + binding (tools/blender/build_snowboard.py). */
export const snowboardManifest: readonly AssetEntry[] = [
  { id: 'snowboard', type: 'glb', url: 'assets/characters/snowboard.glb' },
];

/**
 * El Colorado blockout (P9): terrain GLB (TERRAIN_GAME + horizon skirt +
 * blockout buildings) and the three Blender-exported metadata files.
 */
export const elColoradoManifest: readonly AssetEntry[] = [
  {
    id: 'mountain-el-colorado-terrain',
    type: 'glb',
    url: `${EL_COLORADO_ASSET_DIR}/terrain.glb`,
  },
  {
    id: 'mountain-el-colorado-pistes',
    type: 'json',
    url: `${EL_COLORADO_ASSET_DIR}/pistes.json`,
  },
  {
    id: 'mountain-el-colorado-lifts',
    type: 'json',
    url: `${EL_COLORADO_ASSET_DIR}/lifts.json`,
  },
  {
    id: 'mountain-el-colorado-gameplay',
    type: 'json',
    url: `${EL_COLORADO_ASSET_DIR}/gameplay.json`,
  },
];

/**
 * DREAM authored mountain (P12.2): the Blender-exported definitive terrain
 * (TERRAIN_GAME + skirt + DREAM_NEAR/FAR horizon layers) and its three
 * metadata files — the same contract as El Colorado's bundle.
 */
export const DREAM_MOUNTAIN_DIR = 'assets/mountains/dream';

export const dreamMountainManifest: readonly AssetEntry[] = [
  {
    id: 'mountain-dream-terrain',
    type: 'glb',
    url: `${DREAM_MOUNTAIN_DIR}/terrain.glb`,
  },
  {
    id: 'mountain-dream-pistes',
    type: 'json',
    url: `${DREAM_MOUNTAIN_DIR}/pistes.json`,
  },
  {
    id: 'mountain-dream-lifts',
    type: 'json',
    url: `${DREAM_MOUNTAIN_DIR}/lifts.json`,
  },
  {
    id: 'mountain-dream-gameplay',
    type: 'json',
    url: `${DREAM_MOUNTAIN_DIR}/gameplay.json`,
  },
];

/**
 * PinePeak Blender library (tools/blender/build_pinepeak_library.py): the
 * conifer variants + chairlift parts swapped over the procedural fallbacks.
 */
export const pinepeakLibraryManifest: readonly AssetEntry[] = [
  {
    id: 'pinepeak-library',
    type: 'glb',
    url: 'assets/pinepeak/pinepeak-library.glb',
  },
];

/** P21 mountain language (tools/blender/build_park_library.py): signs,
 *  gates, corral, rope lines, flags, trail markers, snowbanks. Optional —
 *  loaded apart so a failure never costs the conifers and lifts. */
export const parkLibraryManifest: readonly AssetEntry[] = [
  {
    id: 'park-library',
    type: 'glb',
    url: 'assets/pinepeak/park-library.glb',
  },
];

/** Path (relative to base) of the Blender-authored DREAM asset library. */
export const DREAM_ASSET_DIR = 'assets/dream';

/** El Colorado village enrichment: Tripo building models (geometry detail,
 *  single gray material — tinted warm at instantiate time). */
export const elcoloradoVillageManifest: readonly AssetEntry[] = [
  { id: 'village-residential-small', type: 'glb', url: 'assets/elcolorado/village/BLD_Residential_Small_A_Brazil.glb' },
  { id: 'village-residential-medium', type: 'glb', url: 'assets/elcolorado/village/BLD_Residential_Medium_A_Brazil.glb' },
  { id: 'village-store-small', type: 'glb', url: 'assets/elcolorado/village/BLD_Store_Small_A_Brazil.glb' },
];

/**
 * DREAM showcase library (r9 hybrid pipeline): Blender-authored low-poly
 * templates (6 village buildings, lift tower/chair, summit station, 3 pines)
 * instanced by code at the procedural layout positions.
 */
export const dreamLibraryManifest: readonly AssetEntry[] = [
  {
    id: 'dream-library',
    type: 'glb',
    url: 'assets/dream/dream-library.glb',
  },
];
