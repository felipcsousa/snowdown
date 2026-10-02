import {
  buildPinePeakMountain,
  type PinePeakMountain,
} from '../simulation/mountain/pinepeak/pinepeakMountain';
import { terrainMeshHeightAt } from '../simulation/mountain/TerrainGrid';
import {
  placePinePeakScenery,
  type PinePeakScenery,
} from '../render/mountain/pinepeak/pinepeakWorld';

/**
 * PinePeak bake (~3 s of CPU: terrain grid + scenery placement + obstacle
 * colliders), run in a Web Worker so it happens while the player is still on
 * the menu instead of freezing the start. Everything it produces is plain
 * data except `terrain.heightAt`, which is rebuilt on arrival from the grid.
 */

export interface PinePeakBaked {
  mountain: PinePeakMountain;
  scenery: PinePeakScenery;
}

/** Same bake on the calling thread (tests, fallback when workers fail). */
export function bakePinePeakSync(): PinePeakBaked {
  const mountain = buildPinePeakMountain();
  return { mountain, scenery: placePinePeakScenery(mountain) };
}

/** Worker side: strip the one function so the result is cloneable. */
export function toTransferable(baked: PinePeakBaked): unknown {
  const { heightAt: _drop, ...terrain } = baked.mountain.terrain;
  return { mountain: { ...baked.mountain, terrain }, scenery: baked.scenery };
}

/** Main side: restore `heightAt` over the transferred grid. */
export function fromTransferable(data: unknown): PinePeakBaked {
  const baked = data as PinePeakBaked;
  const grid = baked.mountain.terrain.grid;
  baked.mountain.terrain.heightAt = (x, z) => terrainMeshHeightAt(grid, x, z);
  return baked;
}

/** Bakes in a module worker; falls back to the main thread on any failure. */
export function bakePinePeak(): Promise<PinePeakBaked> {
  if (typeof Worker === 'undefined') return Promise.resolve(bakePinePeakSync());
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./pinepeakBake.worker.ts', import.meta.url), { type: 'module' });
    } catch (error) {
      console.warn('pinepeakBake: worker indisponível, bake na thread principal', error);
      resolve(bakePinePeakSync());
      return;
    }
    worker.onmessage = (event: MessageEvent) => {
      worker.terminate();
      resolve(fromTransferable(event.data));
    };
    worker.onerror = (event) => {
      worker.terminate();
      console.warn('pinepeakBake: worker falhou, bake na thread principal', event.message);
      resolve(bakePinePeakSync());
    };
    worker.postMessage('bake');
  });
}
