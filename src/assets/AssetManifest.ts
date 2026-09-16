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

/** User-provided rigid rider mesh (no rig/animations, Y-up, ~1 m tall). */
export const characterManifest: readonly AssetEntry[] = [
  {
    id: 'character-snowboarder',
    type: 'glb',
    url: 'assets/characters/snowboarder.glb',
  },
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
