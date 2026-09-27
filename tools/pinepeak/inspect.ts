/**
 * Dev inspection of the PinePeak bake: hillshaded top-down map (north up)
 * with groomed corridors tinted + per-piste grade stats.
 *   node tools/pinepeak/run.mjs /tools/pinepeak/inspect.ts <out.png>
 */
import { bakePinePeakTerrain } from '../../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { PISTES } from '../../src/simulation/mountain/pinepeak/pinepeakLayout';
import { writePng } from './png';

const TINT: Record<string, [number, number, number]> = {
  green: [60, 170, 80],
  blue: [50, 110, 230],
  red: [220, 50, 50],
  black: [20, 20, 20],
  orange: [240, 140, 20],
};

export function main(args: string[]): void {
  const t0 = performance.now();
  const terrain = bakePinePeakTerrain();
  console.log(`bake ${(performance.now() - t0).toFixed(0)} ms`);
  const { grid } = terrain;
  const { cols, rows, heights } = grid;
  console.log(`grid ${cols}x${rows}`, 'anchors', terrain.anchorY);

  for (const profile of terrain.pisteProfiles) {
    const s = profile.samples;
    let maxGrade = 0;
    let minGrade = 99;
    let uphill = 0;
    for (let i = 8; i < s.length; i += 8) {
      const a = s[i - 8]!;
      const b = s[i]!;
      const g = (a.y - b.y) / (b.s - a.s);
      maxGrade = Math.max(maxGrade, g);
      minGrade = Math.min(minGrade, g);
      if (g < 0) uphill++;
    }
    // Real surface vs profile + cross-slope at the corridor.
    let crossMax = 0;
    for (let i = 1; i < s.length - 1; i += 4) {
      const p = s[i]!;
      const tx = s[i + 1]!.x - s[i - 1]!.x;
      const tz = s[i + 1]!.z - s[i - 1]!.z;
      const l = Math.hypot(tx, tz);
      const nx = -tz / l;
      const nz = tx / l;
      const o = profile.halfWidth * 0.8;
      const d = Math.abs(
        terrain.heightAt(p.x + nx * o, p.z + nz * o) - terrain.heightAt(p.x - nx * o, p.z - nz * o),
      );
      crossMax = Math.max(crossMax, Math.atan(d / (2 * o)) * 57.3);
    }
    const len = s[s.length - 1]!.s;
    const drop = s[0]!.y - s[s.length - 1]!.y;
    console.log(
      `${profile.id.padEnd(16)} len ${len.toFixed(0)} m drop ${drop.toFixed(0)} m avg ${(Math.atan(drop / len) * 57.3).toFixed(1)}° ` +
        `grade min ${(Math.atan(minGrade) * 57.3).toFixed(1)}° max ${(Math.atan(maxGrade) * 57.3).toFixed(1)}° uphill ${uphill} crossMax ${crossMax.toFixed(1)}°`,
    );
  }

  const rgb = new Uint8Array(cols * rows * 3);
  let minH = Infinity;
  let maxH = -Infinity;
  for (const v of heights) {
    minH = Math.min(minH, v);
    maxH = Math.max(maxH, v);
  }
  console.log('height range', minH.toFixed(0), maxH.toFixed(0));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      const hx =
        heights[r * cols + Math.min(cols - 1, c + 1)]! - heights[r * cols + Math.max(0, c - 1)]!;
      const hz =
        heights[Math.min(rows - 1, r + 1) * cols + c]! - heights[Math.max(0, r - 1) * cols + c]!;
      const nx = -hx / (2 * grid.cellSize);
      const nz = -hz / (2 * grid.cellSize);
      const len = Math.hypot(nx, 1, nz);
      // Light from north-west (−x, +z), top-down.
      const shade = Math.max(0, (nx * -0.5 + nz * 0.5 + 0.7) / len);
      const elev = (heights[k]! - minH) / (maxH - minH);
      let col: [number, number, number] = [
        (180 + 60 * elev) * shade,
        (190 + 55 * elev) * shade,
        (200 + 55 * elev) * shade,
      ];
      const piste = grid.groomed[k]!;
      const g = terrain.groom[k]!;
      if (g > 0.3) {
        const tint = piste > 0 ? TINT[PISTES[piste - 1]!.difficulty]! : [200, 200, 120];
        col = col.map((v, i) => v * (1 - 0.45 * g) + tint[i]! * 0.45 * g) as [
          number,
          number,
          number,
        ];
      } else if (terrain.clearing[k]! < 0.5) {
        col = [col[0] * 0.75, col[1] * 0.9, col[2] * 0.75];
      }
      // Image row 0 = north (max z).
      const o = ((rows - 1 - r) * cols + c) * 3;
      rgb[o] = Math.min(255, col[0]);
      rgb[o + 1] = Math.min(255, col[1]);
      rgb[o + 2] = Math.min(255, col[2]);
    }
  }
  writePng(args[0] ?? 'pinepeak.png', cols, rows, rgb);
}
