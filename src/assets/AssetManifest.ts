export type AssetType = 'glb' | 'texture';

export interface AssetEntry {
  id: string;
  type: AssetType;
  url: string;
}

/**
 * Manifest-first asset list. Every downloadable asset must be declared here so
 * loading stays observable and progressive (docs/ASSET_PIPELINE.md).
 */
export const bootstrapManifest: readonly AssetEntry[] = [];
