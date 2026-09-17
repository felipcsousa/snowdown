import type * as THREE from 'three';
import { AssetManager, type AssetLoadAdapters } from './AssetManager';
import { characterManifest } from './AssetManifest';

/** How the Renderer must attach the chosen character model (SnowboarderAvatar
 *  contract — capability flags preserved exactly as the previous sequential
 *  loader; no silent degradation). The model is narrowed HERE: character
 *  entries are GLBs, so the AssetManager union is a Group by the time the
 *  caller sees it. */
export interface CharacterAttach {
  model: THREE.Group;
  skinned?: boolean;
  preStanced?: boolean;
}

/**
 * Character model by priority (P12.1 D): the preferred rigged model first —
 * alternatives are only fetched when the previous one fails, and one
 * alternative's failure never blocks the next. Capabilities degrade
 * explicitly (skinned → pre-stanced morphs → rigid) and every failure is
 * surfaced via console.warn — nothing fails silently.
 *
 * Returns null when every candidate fails: the caller keeps the primitive
 * avatar (the avatar contract is unaffected either way).
 */
export async function loadCharacterByPriority(
  assets: AssetManager,
  warn: (message: string, error: unknown) => void = defaultWarn,
): Promise<CharacterAttach | null> {
  const byId = new Map(characterManifest.map((entry) => [entry.id, entry] as const));
  const candidates: Array<{ id: string; attach: Omit<CharacterAttach, 'model'>; label: string }> = [
    { id: 'character-explorer', attach: { skinned: true }, label: 'rider rigged (skinned)' },
    { id: 'character-poses', attach: { preStanced: true }, label: 'rider com morphs de pose' },
    { id: 'character-snowboarder', attach: {}, label: 'rider rígido' },
  ];
  for (const candidate of candidates) {
    const entry = byId.get(candidate.id);
    if (!entry) continue;
    try {
      const asset = await assets.load(entry);
      return { model: asset as THREE.Group, ...candidate.attach };
    } catch (error) {
      warn(
        `characterFallback: "${candidate.id}" (${candidate.label}) falhou — tentando o próximo`,
        error,
      );
    }
  }
  warn('characterFallback: nenhum modelo de personagem disponível; avatar primitivo permanece', '');
  return null;
}

function defaultWarn(message: string, error: unknown): void {
  console.warn(message, error);
}

/** Test seam: builds an AssetManager over the character manifest with the
 *  given adapters (priority chain is pure logic over it). */
export function characterAssetManager(adapters?: AssetLoadAdapters): AssetManager {
  return new AssetManager(characterManifest, adapters);
}
