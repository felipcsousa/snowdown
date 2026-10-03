import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bakePinePeakTerrain } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { ANCHORS } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { coreAlbedo } from './pinepeakTerrainMesh';

/**
 * Luminance over the raw vertex-color values (linear working space) — the
 * same space as the QA measurement this fix answers to (the stained vertex
 * read albedo 0.41/0.44/0.49, luminance 0.44).
 */
const luminance = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

describe('pad gully mask (slope excess carved by the stamps)', () => {
  // The mask is a field OF the baked terrain — the bake below is what makes
  // the queries meaningful (and, before the struct-field fix, was the only
  // reason the mask answered at all).
  const terrain = bakePinePeakTerrain();

  it('marks stamp-carved gullies and spares genuinely steep terrain', () => {
    // (170, -735): natural ground is nearly flat (13.8°) and the village
    // stamp sculpted it to ~51° — pure artifact, mask saturates.
    expect(terrain.padGullyMask(170, -735)).toBeGreaterThan(0.9);
    // The natural wall above the Summit Line finish: far from any stamp.
    expect(terrain.padGullyMask(-44, 721)).toBe(0);
  });

  it('snows over every artificial gully vertex within 30 m of a fixedY pad', () => {
    // Original prompt criterion, no exceptions: off-piste grid vertices less
    // than 30 m past a fixedY pad edge, wherever the gully mask is 0.5+,
    // must read snow-bright even at cliff slopes.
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
          if (groom[r * cols + c]! > 0.05) continue;
          if (terrain.padGullyMask(x, z) < 0.5) continue;
          const dx = (at(c + 1, r) - at(c - 1, r)) / (2 * cellSize);
          const dz = (at(c, r + 1) - at(c, r - 1)) / (2 * cellSize);
          const len = Math.hypot(dx, 1, dz);
          const slopeDeg = (Math.acos(1 / len) * 180) / Math.PI;
          coreAlbedo(x, z, heights[r * cols + c]!, slopeDeg, 0, color, terrain.padGullyMask);
          expect(
            luminance(color),
            `${anchor.id} slope=${slopeDeg.toFixed(0)} @ ${x.toFixed(0)},${z.toFixed(0)}`,
          ).toBeGreaterThanOrEqual(0.7);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('keeps the rock tint on natural walls and the summit cone', () => {
    const color = new THREE.Color();
    // The wall above the Summit Line finish [-44, 602, 721]: far from any
    // stamp, excess ≈ 0.
    const snow = coreAlbedo(-44, 721, 602, 10, 0, color.clone(), terrain.padGullyMask);
    const cliff = coreAlbedo(-44, 721, 602, 50, 0, color, terrain.padGullyMask);
    expect(luminance(snow)).toBeGreaterThan(0.85);
    expect(luminance(cliff)).toBeLessThan(luminance(snow) - 0.15);

    // Summit cone (-35, 895): the QA audit measured ~2.6° of excess there —
    // below the 4° gate, so the cone's legitimate rock tint survives.
    expect(terrain.padGullyMask(-35, 895)).toBeLessThan(0.5);
    const coneSnow = coreAlbedo(-35, 895, 640, 10, 0, color.clone(), terrain.padGullyMask);
    const coneRock = coreAlbedo(-35, 895, 640, 50, 0, color, terrain.padGullyMask);
    expect(luminance(coneRock)).toBeLessThan(luminance(coneSnow) - 0.15);
  });
});
