import { describe, expect, it } from 'vitest';
import { RapierPhysicsAdapter } from './RapierPhysicsAdapter';
import { createTerrainGrid, terrainHeightAt } from '../simulation/mountain/TerrainGrid';
import { DOWN, GRAVITY } from '../simulation/config';
import { buildGrayboxMountain } from '../simulation/mountain/graybox/grayboxMountain';

/**
 * Contrato do terreno: o collider criado por createTerrainCollider e o
 * sampler bilinear do TerrainGrid devem enxergar a MESMA superfície — é o
 * que permite GroundProbe/câmera continuarem em physics.raycast sem conhecer
 * a representação do terreno (heightfield hoje, trimesh de GLB no futuro).
 */
describe('RapierPhysicsAdapter.createTerrainCollider (integração WASM)', () => {
  it('grade mínima assimétrica: cantos do grid batem exato', async () => {
    // 2×2 pontos: mundo x ∈ {−10, 0}, z ∈ {−10, 0}. Canto (row0,col0) alto.
    const grid = createTerrainGrid(2, 2, 10, -10, -10);
    grid.heights[0] = 12;
    const adapter = new RapierPhysicsAdapter(GRAVITY);
    await adapter.init();
    adapter.createTerrainCollider(grid);
    adapter.step(1 / 60); // reconstrói o broad-phase

    const hitHigh = adapter.raycast({ x: -10, y: 30, z: -10 }, DOWN, 100);
    expect(hitHigh).not.toBeNull();
    expect(hitHigh!.distance).toBeCloseTo(18, 2);

    const hitLow = adapter.raycast({ x: 0, y: 30, z: 0 }, DOWN, 100);
    expect(hitLow).not.toBeNull();
    expect(hitLow!.distance).toBeCloseTo(30, 2);

    adapter.dispose();
  });

  it('raycast no terreno graybox casa com o sampler bilinear nos nós do grid', async () => {
    const { terrain } = buildGrayboxMountain({ cellSize: 20 });
    const adapter = new RapierPhysicsAdapter(GRAVITY);
    await adapter.init();
    adapter.createTerrainCollider(terrain);
    adapter.step(1 / 60);

    // Nós do grid: dentro da célula o trimesh diverge do bilinear pela
    // diagonal; sobre os NÓS a superfície é idêntica por construção.
    let checked = 0;
    for (let row = 5; row < terrain.rows; row += 17) {
      for (let col = 5; col < terrain.cols; col += 13) {
        const x = terrain.originX + col * terrain.cellSize;
        const z = terrain.originZ + row * terrain.cellSize;
        const expected = terrainHeightAt(terrain, x, z);
        const hit = adapter.raycast({ x, y: expected + 40, z }, DOWN, 100);
        expect(hit, `nó (${x}, ${z})`).not.toBeNull();
        expect(hit!.distance, `altura em (${x}, ${z})`).toBeCloseTo(40, 1);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(24);

    adapter.dispose();
  });

  it('pontos arbitrários ficam dentro da tolerância de triangulação da célula', async () => {
    const { terrain } = buildGrayboxMountain({ cellSize: 20 });
    const adapter = new RapierPhysicsAdapter(GRAVITY);
    await adapter.init();
    adapter.createTerrainCollider(terrain);
    adapter.step(1 / 60);

    // Numa superfície suave, o desvio trilinear-vs-triangulação dentro de
    // uma célula de 20 m é << célula; usamos 25% da célula como teto.
    let worst = 0;
    for (let i = 0; i < 300; i++) {
      const x = terrain.originX + 60 + ((i * 137) % (terrain.cols - 10)) * terrain.cellSize * 0.37;
      const z = terrain.originZ + 60 + ((i * 61) % (terrain.rows - 10)) * terrain.cellSize * 0.41;
      const expected = terrainHeightAt(terrain, x, z);
      const hit = adapter.raycast({ x, y: expected + 30, z }, DOWN, 100);
      if (!hit) continue;
      worst = Math.max(worst, Math.abs(hit.distance - 30));
    }
    expect(worst).toBeLessThan(terrain.cellSize * 0.25);

    adapter.dispose();
  });
});
