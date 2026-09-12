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
});
