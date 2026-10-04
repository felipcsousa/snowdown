import type { Group as ThreeGroup } from 'three';
import {
  ambientPropsManifest,
  buildingsManifest,
  helicopterManifest,
  heroRiderManifest,
  parkLibraryManifest,
  parkPropsManifest,
  liftChairManifest,
  pinepeakLibraryManifest,
  pinesManifest,
  snowboardManifest,
  staffManifest,
  crowdLooksManifest,
  type AssetEntry,
} from '../assets/AssetManifest';
import { AssetManager } from '../assets/AssetManager';
import { characterAssetManager, loadCharacterByPriority } from '../assets/characterFallback';
import type { Renderer } from '../render/Renderer';
import { extractParkLibrary } from '../render/mountain/pinepeak/parkLibrary';
import {
  extractPinePeakLibrary,
  type PinePeakLibrary,
} from '../render/mountain/pinepeak/pinepeakLibrary';
import { isMobileTier } from '../render/quality';
import { capTextureSize, TEXTURE_BUDGET } from '../render/textureBudget';

/**
 * The asset-loading pipeline GameApp owns no more: optional GLB loaders with
 * procedural fallbacks, the PinePeak world libraries and the character
 * priority chain. Pure loading — no gameplay wiring lives here; GameApp only
 * calls `loadPinePeakLibrary` and `loadGameCharacters`.
 */

/** One optional GLB: null (after `onFail`) when it does not load. */
async function optional(
  manifest: readonly AssetEntry[],
  id: string,
  phoneTexturePx: number,
  /** What the game falls back on, for the console. */
  fallback: string,
): Promise<ThreeGroup | null> {
  try {
    const assets = new AssetManager(manifest);
    await assets.loadAll();
    const model = assets.get(id) as ThreeGroup;
    if (isMobileTier()) capTextureSize(model, phoneTexturePx);
    return model;
  } catch (error) {
    console.warn(`GameApp: ${id} não carregou; ${fallback}`, error);
    return null;
  }
}

/** An optional library GLB, extracted: null (with a warning) when the asset
 *  fails to load — the world keeps its procedural fallback. */
async function optionalLibrary<T>(
  manifest: readonly AssetEntry[],
  id: string,
  extract: (group: ThreeGroup) => T,
  warn: string,
): Promise<T | null> {
  try {
    const assets = new AssetManager(manifest);
    await assets.loadAll();
    return extract(assets.get(id) as ThreeGroup);
  } catch (error) {
    console.warn(warn, error);
    return null;
  }
}

/** The PinePeak world libraries: the main library and the two-plus optional
 *  GLBs (park, ambient props, pines, village buildings) are independent
 *  fetches — load them in parallel, each optional one falling back on its
 *  own. */
export async function loadPinePeakLibrary(): Promise<PinePeakLibrary> {
  const [group, parkRoot, parkProps, ambient, pines, buildings, liftChair] = await Promise.all([
    (async () => {
      const assets = new AssetManager(pinepeakLibraryManifest);
      await assets.loadAll();
      return assets.get('pinepeak-library') as ThreeGroup;
    })(),
    optionalLibrary(
      parkLibraryManifest,
      'park-library',
      (loaded) => loaded,
      'GameApp: park library indisponível; sinalização procedural mantida',
    ),
    optionalLibrary(
      parkPropsManifest,
      'park-props',
      (loaded) => loaded,
      'GameApp: portal, arco e cabine novos indisponíveis; os da biblioteca mantidos',
    ),
    optionalLibrary(
      ambientPropsManifest,
      'ambient-props',
      (loaded) => loaded,
      'GameApp: props de ambiente indisponíveis; sem decoração extra',
    ),
    optionalLibrary(
      pinesManifest,
      'pines',
      (loaded) => loaded,
      'GameApp: pinheiros novos indisponíveis; pinheiros da biblioteca mantidos',
    ),
    optionalLibrary(
      buildingsManifest,
      'buildings',
      (loaded) => loaded,
      'GameApp: prédios novos indisponíveis; prédios da biblioteca mantidos',
    ),
    optionalLibrary(
      liftChairManifest,
      'lift-chair',
      (loaded) => loaded,
      'GameApp: cadeira com barra móvel indisponível; cadeira da biblioteca mantida',
    ),
  ]);
  if (buildings && isMobileTier()) capTextureSize(buildings, TEXTURE_BUDGET.villageAtlas);
  const park = parkRoot ? extractParkLibrary(parkRoot, parkProps) : null;
  return extractPinePeakLibrary(group, park, ambient, pines, buildings, liftChair);
}

/** Character GLB via the priority chain (P12.1 D): prefers the rigged
 *  model, fetches alternatives ONLY on failure, keeps the primitive avatar
 *  when nothing loads. */
export async function loadGameCharacters(renderer: Renderer | null): Promise<void> {
  // Capture the renderer this load belongs to; dispose() during the await
  // must not race the attach (nowhere to attach → nothing to do).
  if (!renderer) return;
  // The player wears the hero mesh when it loads; the rigged rider stays
  // the crowd's body and lends the hero its clips (same skeleton). The two
  // download side by side: the avatar appears once, already as the hero.
  const heroLoad = optional(
    heroRiderManifest,
    'character-hero',
    TEXTURE_BUDGET.hero,
    'rider padrão mantido',
  );
  // The crowd's own looks download beside them: the crowd is built once,
  // when the rider lands, and is cast from whatever is there by then.
  const looksLoad = optional(
    crowdLooksManifest,
    'character-crowd',
    TEXTURE_BUDGET.crowd,
    'multidão só com o rider padrão',
  );
  const attach = await loadCharacterByPriority(characterAssetManager());
  if (attach) {
    if (isMobileTier()) capTextureSize(attach.model, TEXTURE_BUDGET.crowd);
    renderer.setCharacterModel(
      attach.model,
      attach,
      attach.skinned ? await heroLoad : null,
      attach.skinned ? await looksLoad : null,
    );
  }
  // The Blender board swaps in after the rider (procedural board until then).
  try {
    const assets = new AssetManager(snowboardManifest);
    await assets.loadAll();
    const root = assets.get('snowboard') as ThreeGroup;
    const board = root.getObjectByName('BOARD');
    const binding = root.getObjectByName('BINDING');
    if (board && binding) renderer.setBoardModel(board, binding);
  } catch (error) {
    console.warn('GameApp: prancha Blender não carregou; prancha procedural mantida', error);
  }
  // The staff and the helicopter come last, side by side: until they land
  // (or if they fail) the instructors stand as riders in ski-school red and
  // the helipad is empty.
  if (!attach?.skinned) return;
  const [staff, helicopter] = await Promise.all([
    optional(
      staffManifest,
      'character-staff',
      TEXTURE_BUDGET.staff,
      'instrutores genéricos mantidos',
    ),
    optional(helicopterManifest, 'helicopter', TEXTURE_BUDGET.prop, 'heliponto fica vazio'),
  ]);
  if (staff) renderer.setStaffModel(staff);
  if (helicopter) renderer.setHelicopterModel(helicopter);
}
