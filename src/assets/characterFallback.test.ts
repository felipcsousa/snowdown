import { describe, expect, it } from 'vitest';
import { characterAssetManager, loadCharacterByPriority } from './characterFallback';
import type { AssetLoadAdapters, LoadedAsset } from './AssetManager';
import { characterManifest } from './AssetManifest';

/** GLB loader falso por URL: registra chamadas e decide sucesso/falha. */
function stubAdapters(
  behavior: (url: string) => Promise<LoadedAsset>,
): { adapters: AssetLoadAdapters; calls: string[] } {
  const calls: string[] = [];
  const adapters: AssetLoadAdapters = {
    loadGlb: (url) => {
      calls.push(url);
      return behavior(url);
    },
  };
  return { adapters, calls };
}

const fakeModel = { name: 'fake-group' } as unknown as LoadedAsset;

describe('loadCharacterByPriority (P12.1 D)', () => {
  it('caminho feliz: carrega SÓ o preferencial (1 fetch) com flag skinned', async () => {
    const { adapters, calls } = stubAdapters(async () => fakeModel);
    const attach = await loadCharacterByPriority(characterAssetManager(adapters), () => {});

    expect(attach).not.toBeNull();
    expect(attach!.skinned).toBe(true);
    expect(attach!.model).toBe(fakeModel);
    expect(calls).toEqual(['assets/characters/explorer-rigged.glb']); // nada além do preferencial
  });

  it('falha do preferencial aciona fallback (poses, preStanced) — e não o rígido', async () => {
    const { adapters, calls } = stubAdapters(async (url) => {
      if (url.includes('explorer-rigged')) throw new Error('404');
      return fakeModel;
    });
    const warnings: string[] = [];
    const attach = await loadCharacterByPriority(
      characterAssetManager(adapters),
      (message, error) => {
        warnings.push(`${message} :: ${String(error)}`);
      },
    );

    expect(attach!.preStanced).toBe(true);
    expect(calls).toEqual([
      'assets/characters/explorer-rigged.glb',
      'assets/characters/snowboarder-poses.glb',
    ]);
    expect(warnings).toHaveLength(1); // falha superfaturada, não silenciosa
    expect(warnings[0]).toContain('character-explorer');
  });

  it('falha em um alternativo NÃO impede o próximo válido (rígido ao final)', async () => {
    const { adapters, calls } = stubAdapters(async (url) => {
      if (url.includes('explorer-rigged') || url.includes('poses')) throw new Error('404');
      return fakeModel;
    });
    const attach = await loadCharacterByPriority(characterAssetManager(adapters), () => {});

    expect(attach).not.toBeNull();
    expect(attach!.skinned).toBeUndefined();
    expect(attach!.preStanced).toBeUndefined();
    expect(calls).toHaveLength(3); // tentou os três, na ordem do manifesto
  });

  it('todos falham → null (avatar primitivo) + warn final; sem exceção', async () => {
    const { adapters } = stubAdapters(async () => {
      throw new Error('net down');
    });
    const warnings: string[] = [];
    const attach = await loadCharacterByPriority(
      characterAssetManager(adapters),
      (message) => warnings.push(message),
    );

    expect(attach).toBeNull();
    expect(warnings).toHaveLength(characterManifest.length + 1); // 3 falhas + aviso final
    expect(warnings.at(-1)).toContain('avatar primitivo');
  });

  it('asset carregado é cacheado: segunda prioridade não re-baixa o que já veio', async () => {
    let fetches = 0;
    const manager = characterAssetManager({
      loadGlb: async () => {
        fetches += 1;
        return fakeModel;
      },
    });
    const entry = characterManifest[0]!;
    const first = await manager.load(entry);
    const second = await manager.load(entry);
    expect(second).toBe(first); // mesma instância
    expect(fetches).toBe(1); // 1 download
  });
});
