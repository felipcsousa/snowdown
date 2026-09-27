import type { PinePeakMountain } from '../../../simulation/mountain/pinepeak/pinepeakMountain';
import type { TreeInstance } from './pinepeakForest';
import type { BuildingFootprint } from './pinepeakVillage';
import { LAKE, VILLAGE } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import type { PisteDifficulty } from '../../../simulation/mountain/MountainDefinition';

/**
 * Illustrated trail map of PinePeak drawn once from the real world data
 * (baked heightfield hillshade, the actual tree positions, groomed pistes,
 * lift lines and stations) — the in-game version of the resort's printed
 * map. North (the summit) is up.
 */

const COLOR: Record<PisteDifficulty, string> = {
  green: '#2fae4e',
  blue: '#1f6fe0',
  red: '#e0312b',
  black: '#15171b',
  orange: '#f28a12',
};

export interface TrailMapImage {
  canvas: HTMLCanvasElement;
  /** World XZ → canvas pixel. */
  toPixel(x: number, z: number): { x: number; y: number };
}

export function renderTrailMap(
  mountain: PinePeakMountain,
  trees: readonly TreeInstance[],
  buildings: readonly BuildingFootprint[],
  width = 900,
): TrailMapImage {
  const { grid } = mountain.terrain;
  const worldW = (grid.cols - 1) * grid.cellSize;
  const worldH = (grid.rows - 1) * grid.cellSize;
  const scale = width / worldW;
  const height = Math.round(worldH * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const toPixel = (x: number, z: number): { x: number; y: number } => ({
    x: (x - grid.originX) * scale,
    y: height - (z - grid.originZ) * scale,
  });

  // --- hillshade (snow white → cool blue shade, grey rock on steep faces) ---
  const img = ctx.createImageData(width, height);
  const h = grid.heights;
  const at = (c: number, r: number): number =>
    h[
      Math.min(grid.rows - 1, Math.max(0, r)) * grid.cols + Math.min(grid.cols - 1, Math.max(0, c))
    ]!;
  for (let py = 0; py < height; py++) {
    const r = Math.round((height - py) / scale / grid.cellSize);
    for (let px = 0; px < width; px++) {
      const c = Math.round(px / scale / grid.cellSize);
      const dx = (at(c + 1, r) - at(c - 1, r)) / (2 * grid.cellSize);
      const dz = (at(c, r + 1) - at(c, r - 1)) / (2 * grid.cellSize);
      const len = Math.hypot(dx, 1, dz);
      // Light from the north-west, like a printed map.
      const lit = Math.max(0, (dx * 0.6 - dz * 0.6 + 0.9) / len);
      const slope = Math.atan(Math.hypot(dx, dz)) * 57.3;
      const shade = Math.min(1, 0.55 + lit * 0.5);
      let red = 236 * shade;
      let green = 243 * shade;
      let blue = 252 * Math.min(1, shade + 0.12);
      if (slope > 38) {
        const t = Math.min(1, (slope - 38) / 10) * 0.7;
        red = red * (1 - t) + 120 * t;
        green = green * (1 - t) + 118 * t;
        blue = blue * (1 - t) + 126 * t;
      }
      const o = (py * width + px) * 4;
      img.data[o] = red;
      img.data[o + 1] = green;
      img.data[o + 2] = blue;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // --- lake + village ---
  const lake = toPixel(LAKE.x, LAKE.z);
  ctx.fillStyle = '#7cc3ef';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(lake.x, lake.y, LAKE.rx * scale, LAKE.rz * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // --- forests: the real trees, as little dark-green dots ---
  ctx.fillStyle = 'rgba(28, 74, 52, 0.75)';
  for (const t of trees) {
    const p = toPixel(t.x, t.z);
    ctx.fillRect(p.x - 1, p.y - 1, 2.2, 2.2);
  }

  // --- pistes (white casing + difficulty color) with direction chevrons ---
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const piste of mountain.definition.pistes) {
    const pts = piste.centerline.map((p) => toPixel(p.x, p.z));
    const stroke = (color: string, w: number): void => {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
    };
    stroke('rgba(255,255,255,0.95)', 9);
    stroke(COLOR[piste.difficulty], 5);
    for (let i = 6; i < pts.length - 2; i += 12) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(ang);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(4, 0);
      ctx.lineTo(-3, -3);
      ctx.lineTo(-3, 3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // --- lifts: red line with tower ticks and station blocks ---
  for (const lift of mountain.definition.lifts) {
    const a = toPixel(lift.path[0]!.x, lift.path[0]!.z);
    const b = toPixel(lift.path[lift.path.length - 1]!.x, lift.path[lift.path.length - 1]!.z);
    ctx.strokeStyle = '#d7261e';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    const n = Math.max(2, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 18));
    for (let i = 1; i < n; i++) {
      const x = a.x + ((b.x - a.x) * i) / n;
      const y = a.y + ((b.y - a.y) * i) / n;
      ctx.fillStyle = '#2b2e35';
      ctx.fillRect(x - 2, y - 2, 4, 4);
    }
    for (const p of [a, b]) {
      ctx.fillStyle = '#2b2e35';
      ctx.fillRect(p.x - 5, p.y - 4, 10, 8);
      ctx.fillStyle = '#ff6a1a';
      ctx.fillRect(p.x - 5, p.y + 2, 10, 2);
    }
  }

  // --- village: the real building footprints as little roofs ---
  for (const b of buildings) {
    const p = toPixel(b.x, b.z);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(b.yaw);
    const w = Math.max(3, b.width * scale);
    const d = Math.max(3, b.depth * scale);
    ctx.fillStyle = '#8a5a3a';
    ctx.fillRect(-w / 2, -d / 2, w, d);
    ctx.fillStyle = '#f4f7fb';
    ctx.fillRect(-w / 2, -d * 0.12, w, d * 0.24);
    ctx.restore();
  }

  return { canvas, toPixel };
}
