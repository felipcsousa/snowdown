import { describe, expect, it } from 'vitest';
import { AssetManager } from './AssetManager';
import { bootstrapManifest } from './AssetManifest';

describe('AssetManager', () => {
  it('resolve imediatamente com manifesto vazio (bootstrap)', async () => {
    const manager = new AssetManager(bootstrapManifest);
    await expect(manager.loadAll()).resolves.toBeUndefined();
  });

  it('get() lança erro claro para asset desconhecido', () => {
    const manager = new AssetManager([]);
    expect(() => manager.get('inexistente')).toThrow(/inexistente/);
    expect(manager.has('inexistente')).toBe(false);
  });

  it('reporta progresso por asset carregado', async () => {
    const manager = new AssetManager([]);
    const progress: Array<[number, number]> = [];
    await manager.loadAll((loaded, total) => progress.push([loaded, total]));
    expect(progress).toHaveLength(0); // manifesto vazio: nenhum callback
  });

  it('load(entry): carrega um único asset sem tocar nos outros (P12.1 D)', async () => {
    const calls: string[] = [];
    const manager = new AssetManager(
      [
        { id: 'a', type: 'glb', url: 'a.glb' },
        { id: 'b', type: 'glb', url: 'b.glb' },
      ],
      {
        loadGlb: async (url) => {
          calls.push(url);
          return { name: url } as never;
        },
      },
    );
    const asset = await manager.load({ id: 'a', type: 'glb', url: 'a.glb' });
    expect(calls).toEqual(['a.glb']); // b.glb nunca foi buscado
    expect(manager.has('a')).toBe(true);
    expect(manager.has('b')).toBe(false);
    expect(await manager.load({ id: 'a', type: 'glb', url: 'a.glb' })).toBe(asset); // cache
  });

  it('loadAll mantém o contrato batch (ordem, cache por id, falha aborta)', async () => {
    const calls: string[] = [];
    const manager = new AssetManager(
      [
        { id: 'j1', type: 'json', url: '1.json' },
        { id: 'j2', type: 'json', url: '2.json' },
      ],
      {
        loadJson: async (url) => {
          calls.push(url);
          if (url === '2.json') throw new Error('boom');
          return { ok: true } as never;
        },
      },
    );
    await expect(manager.loadAll()).rejects.toThrow('boom');
    expect(calls).toEqual(['1.json', '2.json']);
    expect(manager.has('j1')).toBe(true); // o que veio antes da falha fica disponível
  });
});
