export type AssetType = 'glb' | 'texture' | 'json';

export interface AssetEntry {
  id: string;
  type: AssetType;
  url: string;
}

export const bootstrapManifest: readonly AssetEntry[] = [];

/** Character priority chain: animated rider, static rider, then pose variant. */
export const characterManifest: readonly AssetEntry[] = [
  { id: 'character-explorer', type: 'glb', url: 'assets/characters/explorer-rigged.glb' },
  { id: 'character-snowboarder', type: 'glb', url: 'assets/characters/snowboarder.glb' },
  { id: 'character-poses', type: 'glb', url: 'assets/characters/snowboarder-poses.glb' },
];

/** The player's own rider (tools/blender/build_staff.py): a denser mesh on the
 *  same skeleton as `character-explorer`, which stays the crowd's body and the
 *  source of every clip. */
export const heroRiderManifest: readonly AssetEntry[] = [
  { id: 'character-hero', type: 'glb', url: 'assets/characters/rider-hero.glb' },
];

/** The heliski helicopter parked on the village helipad. */
export const helicopterManifest: readonly AssetEntry[] = [
  { id: 'helicopter', type: 'glb', url: 'assets/pinepeak/helicopter.glb' },
];

/** The instructors and the heliski guide (tools/blender/build_staff.py):
 *  skinned to the rider's skeleton, animated by the rider's clips. */
export const staffManifest: readonly AssetEntry[] = [
  { id: 'character-staff', type: 'glb', url: 'assets/characters/staff.glb' },
];

export const snowboardManifest: readonly AssetEntry[] = [
  { id: 'snowboard', type: 'glb', url: 'assets/characters/snowboard.glb' },
];

export const pinepeakLibraryManifest: readonly AssetEntry[] = [
  { id: 'pinepeak-library', type: 'glb', url: 'assets/pinepeak/pinepeak-library.glb' },
];

/** The forest's conifers and their distance versions (tools/blender/
 *  build_pines.py): vertex-coloured, no textures. */
export const pinesManifest: readonly AssetEntry[] = [
  { id: 'pines', type: 'glb', url: 'assets/pinepeak/pines.glb' },
];

/** The village's buildings on one atlas (tools/blender/build_buildings.py). */
export const buildingsManifest: readonly AssetEntry[] = [
  { id: 'buildings', type: 'glb', url: 'assets/pinepeak/buildings.glb' },
];

export const parkLibraryManifest: readonly AssetEntry[] = [
  { id: 'park-library', type: 'glb', url: 'assets/pinepeak/park-library.glb' },
];

/** AI-generated ambient props (café sets, snowmen, wildlife…), flat-coloured. */
export const ambientPropsManifest: readonly AssetEntry[] = [
  { id: 'ambient-props', type: 'glb', url: 'assets/pinepeak/ambient-props.glb' },
];
