import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { bakePinePeakSync, type PinePeakBaked } from '../../../app/pinepeakBake';
import type { TerrainGrid } from '../../../simulation/mountain/TerrainGrid';
import { ObstacleColliderBuilder, addRockColliders } from './pinepeakColliders';
import { rockMatrix, rockVariants } from './pinepeakRocks';

/**
 * Aceite dos ajustes de rocha (out/asset-fix-prompts/04-rochas.md, rodada 04b):
 *
 * 1. Assentamento: a base de cada rocha (vértices no quarto inferior da
 *    altura) fica a no máximo 20% da altura acima do chão (p90 ≤ 10%) e a
 *    MEDIANA da fração visível (altura acima do chão / altura total) é
 *    ≥ 60% — a rocha assenta na encosta sem virar ponto enterrado. Medição
 *    por raycast vertical contra a MESMA triangulação do mesh de terreno
 *    core (e do collider de física).
 * 2. Orçamento: ≤ 1.6× os 74.780 triângulos originais (~120k), mesmos 4
 *    draw calls (uma InstancedMesh por variante).
 * 3. "O que se vê é o que se bate": o builder de colisão recebe, para cada
 *    rocha, exatamente a matriz que buildRocks entrega ao InstancedMesh.
 */

const ORIGINAL_TRIANGLES = 74780; // 3739 instâncias × 20 faces (detail 0)
const TRIANGLE_CEILING = Math.ceil(ORIGINAL_TRIANGLES * 1.6);

let baked: PinePeakBaked | null = null;
function pinepeak(): PinePeakBaked {
  if (!baked) baked = bakePinePeakSync();
  return baked;
}

/** Altura do terreno por raycast vertical na diagonal única do mesh core
 *  (a,d,b / b,d,e — a mesma usada pelo collider de física). */
function raycastGroundY(grid: TerrainGrid, x: number, z: number): number {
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
  const ray = new THREE.Ray(new THREE.Vector3(x, 1e4, z), new THREE.Vector3(0, -1, 0));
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

const percentile = (sorted: number[], p: number): number =>
  sorted[Math.round(p * (sorted.length - 1))]!;

describe('pinepeakRocks placement', () => {
  it('rochas assentadas: folga da base ≤ 20% (p90 ≤ 10%) e mediana visível ≥ 60%', () => {
    const { mountain, scenery } = pinepeak();
    const grid = mountain.terrain.grid;
    const variants = rockVariants();
    const m = new THREE.Matrix4();
    const v = new THREE.Vector3();
    const gaps: number[] = [];
    const visible: number[] = [];
    let triangles = 0;
    for (const rock of scenery.rocks) {
      const geo = variants[rock.variant]!;
      geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      const height = rock.scale * (bb.max.y - bb.min.y);
      const baseCut = bb.min.y + 0.25 * (bb.max.y - bb.min.y);
      rockMatrix(rock, m);
      const pos = geo.attributes.position!;
      let worst = -Infinity;
      let topY = -Infinity;
      let topX = 0;
      let topZ = 0;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m);
        if (v.y > topY) {
          topY = v.y;
          topX = v.x;
          topZ = v.z;
        }
        // Base = quarto inferior da altura, em espaço LOCAL (a rocha pode
        // estar inclinada; a banda acompanha a própria geometria).
        if (pos.getY(i) > baseCut) continue;
        const ground = raycastGroundY(grid, v.x, v.z);
        worst = Math.max(worst, v.y - ground);
      }
      gaps.push(worst / height);
      visible.push((topY - raycastGroundY(grid, topX, topZ)) / height);
      triangles += pos.count / 3;
    }
    const gapSorted = [...gaps].sort((a, b) => a - b);
    const visSorted = [...visible].sort((a, b) => a - b);
    const over = (list: number[], limit: number): number =>
      (list.filter((g) => g > limit).length / list.length) * 100;
    console.log(
      `folga da base (fração da altura): ` +
        `p50=${percentile(gapSorted, 0.5).toFixed(3)} p90=${percentile(gapSorted, 0.9).toFixed(3)} ` +
        `max=${gapSorted[gapSorted.length - 1]!.toFixed(3)} ` +
        `>-5%: ${over(gaps, -0.05).toFixed(1)}% >+10%: ${over(gaps, 0.1).toFixed(1)}%`,
    );
    console.log(
      `fração visível: p10=${percentile(visSorted, 0.1).toFixed(3)} ` +
        `p50=${percentile(visSorted, 0.5).toFixed(3)} p90=${percentile(visSorted, 0.9).toFixed(3)}`,
    );
    console.log(
      `triângulos: ${triangles.toFixed(0)} (original ${ORIGINAL_TRIANGLES}, teto ${TRIANGLE_CEILING})`,
    );
    let smallHigh = 0;
    let hero = 0;
    let low = 0;
    for (const rock of scenery.rocks) {
      const y = raycastGroundY(grid, rock.x, rock.z);
      if (y > 470 && rock.scale < 6.5) smallHigh++;
      else if (rock.scale >= 6.5) hero++;
      else low++;
    }
    console.log(
      `bandas: pequenas>470m=${smallHigh} hero=${hero} baixo<=470m=${low} total=${scenery.rocks.length}`,
    );
    expect(percentile(gapSorted, 0.9)).toBeLessThanOrEqual(0.1);
    expect(gapSorted[gapSorted.length - 1]!).toBeLessThanOrEqual(0.2);
    expect(percentile(visSorted, 0.5)).toBeGreaterThanOrEqual(0.6);
    expect(triangles).toBeLessThanOrEqual(TRIANGLE_CEILING);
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
      const pos = geo.attributes.position!;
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

  it('cap de neve só no topo: lateral da variante fica na paleta de rocha', () => {
    const variants = rockVariants();
    const snow = new THREE.Color(0xf0f5fb);
    variants.forEach((geo, i) => {
      const colors = geo.attributes.color!;
      const faces = colors.count / 3;
      let snowFaces = 0;
      for (let f = 0; f < colors.count; f += 3) {
        const cr = (colors.getX(f) + colors.getX(f + 1) + colors.getX(f + 2)) / 3;
        if (Math.abs(cr - snow.r) < 0.02) snowFaces++;
      }
      const share = (snowFaces / faces) * 100;
      console.log(`variante ${i}: ${share.toFixed(0)}% das faces com neve`);
      expect(share).toBeLessThan(40);
    });
  });
});
