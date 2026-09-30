import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bakePinePeakTerrain, padBlend } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { ANCHORS } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { coreAlbedo } from './pinepeakTerrainMesh';

/**
 * Luminance over the raw vertex-color values (linear working space) — the
 * same space as the QA measurement this fix answers to (the stained vertex
 * read albedo 0.41/0.44/0.49, luminance 0.44).
 */
const luminance = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

describe('pad blend mask (artificial gullies of the fixedY pads)', () => {
  const terrain = bakePinePeakTerrain();

  it('is 1 on the pads, fades through the falloff ring, 0 beyond it', () => {
    const village = ANCHORS.find((a) => a.id === 'village')!;
    expect(padBlend(village.x, village.z)).toBe(1);
    // 30 m past the village edge: still inside the falloff ring (45 m wide).
    const inRing = padBlend(village.x + village.radius + 30, village.z);
    expect(inRing).toBeGreaterThan(0.2);
    expect(inRing).toBeLessThan(0.32);
    // Past the falloff: natural terrain.
    expect(padBlend(village.x + village.radius + 60, village.z)).toBe(0);
  });

  it('ignores pads without a fixed height', () => {
    const pineBase = ANCHORS.find((a) => a.id === 'pine-base')!;
    expect(pineBase.fixedY).toBeNull();
    expect(padBlend(pineBase.x, pineBase.z)).toBe(0);
  });

  it('snows over the pad-sculpted gullies: pad-blended band vertices read bright', () => {
    // Real grid vertices within 30 m of every fixedY pad edge, off-piste
    // (groom 0), with the mesh's own slope sampling.
    const { grid, groom } = terrain;
    const { cols, rows, cellSize, heights, originX, originZ } = grid;
    const at = (c: number, r: number): number =>
      heights[Math.min(rows - 1, Math.max(0, r)) * cols + Math.min(cols - 1, Math.max(0, c))]!;
    const color = new THREE.Color();
    let checked = 0;
    for (const anchor of ANCHORS) {
      if (anchor.fixedY === null) continue;
      const reach = anchor.radius + 30;
      const cLo = Math.max(0, Math.floor((anchor.x - reach - originX) / cellSize));
      const cHi = Math.min(cols - 1, Math.ceil((anchor.x + reach - originX) / cellSize));
      const rLo = Math.max(0, Math.floor((anchor.z - reach - originZ) / cellSize));
      const rHi = Math.min(rows - 1, Math.ceil((anchor.z + reach - originZ) / cellSize));
      for (let r = rLo; r <= rHi; r++) {
        for (let c = cLo; c <= cHi; c++) {
          const x = originX + c * cellSize;
          const z = originZ + r * cellSize;
          const d = Math.hypot(x - anchor.x, z - anchor.z);
          if (d < anchor.radius || d > reach) continue;
          if (groom[r * cols + c]! > 0) continue;
          const pb = padBlend(x, z);
          if (pb < 0.45) continue; // natural-dominated fringe (see commit note)
          const dx = (at(c + 1, r) - at(c - 1, r)) / (2 * cellSize);
          const dz = (at(c, r + 1) - at(c, r - 1)) / (2 * cellSize);
          const len = Math.hypot(dx, 1, dz);
          const slopeDeg = (Math.acos(1 / len) * 180) / Math.PI;
          coreAlbedo(x, z, heights[r * cols + c]!, slopeDeg, 0, color);
          expect(
            luminance(color),
            `${anchor.id} pb=${pb.toFixed(2)} slope=${slopeDeg.toFixed(0)} @ ${x.toFixed(0)},${z.toFixed(0)}`,
          ).toBeGreaterThanOrEqual(0.7);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(200);
  });

  it('natural cliffs keep their rock tint (the mask stays out of the way)', () => {
    // The wall above the Summit Line finish [-44, 602, 721]: far from any pad.
    expect(padBlend(-44, 721)).toBe(0);
    const color = new THREE.Color();
    const snow = coreAlbedo(-44, 721, 602, 10, 0, color.clone());
    const cliff = coreAlbedo(-44, 721, 602, 50, 0, color);
    expect(luminance(snow)).toBeGreaterThan(0.85);
    // The steep face actually paints rock: clearly darker than the snow.
    expect(luminance(cliff)).toBeLessThan(luminance(snow) - 0.15);
  });
});
