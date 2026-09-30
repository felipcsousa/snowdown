import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { bakePinePeakSync, type PinePeakBaked } from '../../../app/pinepeakBake';
import type { TerrainGrid } from '../../../simulation/mountain/TerrainGrid';
import { ObstacleColliderBuilder, addRockColliders } from './pinepeakColliders';
import { rockMatrix, rockVariants } from './pinepeakRocks';

/**
 * Aceite dos ajustes de rocha (out/asset-fix-prompts/04-rochas.md):
 *
 * 1. Assentamento: a base de cada rocha (vértices no quarto inferior da
 *    altura) fica a no máximo 20% da altura acima do chão (p90 ≤ 10%),
 *    medido por raycast vertical contra a MESMA triangulação do mesh de
 *    terreno core (e do collider de física).
 * 2. "O que se vê é o que se bate": o builder de colisão recebe, para cada
 *    rocha, exatamente a matriz que buildRocks entrega ao InstancedMesh.
 */

let baked: PinePeakBaked | null = null;
function pinepeak(): PinePeakBaked {
  if (!baked) baked = bakePinePeakSync();
  return baked;
}

/** Altura do terreno por raycast vertical na diagonal única do mesh core
 *  (a,d,b / b,d,e — a mesma usada pelo collider de física). */
function raycastGroundY(grid: TerrainGrid, x: number, z: number, fromY: number): number {
  const { cols, rows, cellSize, originX, originZ, heights } = grid;
  const c = Math.min(cols - 2, Math.max(0, Math.floor((x - originX) / cellSize)));
  const r = Math.min(rows - 2, Math.max(0, Math.floor((z - originZ) / cellSize)));
  const p = (cc: number, rr: number): THREE.Vector3 =>
    new THREE.Vector3(
      grid.originX + cc * cellSize,
      heights[rr * cols + cc]!,
      grid.originZ + rr * cellSize,
    );
  const a = p(c, r);
  const b = p(c + 1, r);
  const d = p(c, r + 1);
  const e = p(c + 1, r + 1);
  const ray = new THREE.Ray(new THREE.Vector3(x, fromY, z), new THREE.Vector3(0, -1, 0));
  const hit = new THREE.Vector3();
  let best = -Infinity;
  for (const tri of [
    [a, d, b] as const,
    [b, d, e] as const,
  ]) {
    if (ray.intersectTriangle(tri[0], tri[1], tri[2], false, hit)) best = Math.max(best, hit.y);
  }
  return best;
}

/** Folga relativa da base (max sobre os vértices do quarto inferior, em
 *  frações da altura da rocha; > 0 = pendurada acima do chão). */
function baseGaps(
  rocks: ReadonlyArray<Parameters<typeof rockMatrix>[0]>,
  grid: TerrainGrid,
): number[] {
  const variants = rockVariants();
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const gaps: number[] = [];
  for (const rock of rocks) {
    const geo = variants[rock.variant]!;
    geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    const height = rock.scale * (bb.max.y - bb.min.y);
    // Base = quarto inferior da altura, em espaço LOCAL (a rocha pode estar
    // inclinada; a banda acompanha a própria geometria).
    const baseCut = bb.min.y + 0.25 * (bb.max.y - bb.min.y);
    rockMatrix(rock, m);
    const pos = geo.attributes.position!
    let worst = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) > baseCut) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      // Raio parte bem acima: vértices enterrados (folga << 0) ficariam
      // abaixo de uma origem próxima e o raio não atingiria nada.
      const ground = raycastGroundY(grid, v.x, v.z, v.y + 200);
      worst = Math.max(worst, v.y - ground);
    }
    gaps.push(worst / height);
  }
  return gaps;
}

describe('pinepeakRocks placement', () => {
  it('nenhuma base de rocha fica pendurada na encosta (p90 ≤ 10%, max ≤ 20%)', () => {
    const { mountain, scenery } = pinepeak();
    const gaps = baseGaps(scenery.rocks, mountain.terrain.grid);
    const sorted = [...gaps].sort((a, b) => a - b);
    const p90 = sorted[Math.floor(0.9 * (sorted.length - 1))]!;
    const max = sorted[sorted.length - 1]!;
    const over = (limit: number): number =>
      (gaps.filter((g) => g > limit).length / gaps.length) * 100;
    console.log(
      `rocks base gap: n=${gaps.length} p50=${sorted[Math.floor(sorted.length / 2)]!.toFixed(3)} ` +
        `p90=${p90.toFixed(3)} max=${max.toFixed(3)} ` +
        `>30%: ${over(0.3).toFixed(1)}% >20%: ${over(0.2).toFixed(1)}%`,
    );
    expect(p90).toBeLessThanOrEqual(0.1);
    expect(max).toBeLessThanOrEqual(0.2);
  });

  it('collider usa exatamente a mesma matriz do visual', () => {
    const { scenery } = pinepeak();
    const builder = new ObstacleColliderBuilder();
    addRockColliders(builder, scenery.rocks);
    const desc = builder.build();
    const variants = rockVariants();
    const m = new THREE.Matrix4();
    const v = new THREE.Vector3();
    let cursor = 0;
    let worst = 0;
    for (const rock of scenery.rocks) {
      const geo = variants[rock.variant]!;
      const pos = geo.attributes.position!
      rockMatrix(rock, m);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m);
        // desc.positions é Float32 (ulp ~1e-4 perto de ±1500): qualquer
        // matriz diferente erraria por centímetros, não por quantização.
        worst = Math.max(
          worst,
          Math.abs(desc.positions[cursor * 3]! - v.x),
          Math.abs(desc.positions[cursor * 3 + 1]! - v.y),
          Math.abs(desc.positions[cursor * 3 + 2]! - v.z),
        );
        cursor++;
      }
    }
    expect(cursor).toBe(desc.positions.length / 3);
    expect(worst).toBeLessThan(1e-3);
  });
});
