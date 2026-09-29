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

export const snowboardManifest: readonly AssetEntry[] = [
  { id: 'snowboard', type: 'glb', url: 'assets/characters/snowboard.glb' },
];

export const pinepeakLibraryManifest: readonly AssetEntry[] = [
  { id: 'pinepeak-library', type: 'glb', url: 'assets/pinepeak/pinepeak-library.glb' },
];

export const parkLibraryManifest: readonly AssetEntry[] = [
  { id: 'park-library', type: 'glb', url: 'assets/pinepeak/park-library.glb' },
];

/** AI-generated ambient props (café sets, snowmen, wildlife…), flat-coloured. */
export const ambientPropsManifest: readonly AssetEntry[] = [
  { id: 'ambient-props', type: 'glb', url: 'assets/pinepeak/ambient-props.glb' },
];
