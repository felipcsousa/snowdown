import type { PropPlacement } from './mountainLanguage';
import type { ObstacleColliderBuilder } from './pinepeakColliders';
import { CABIN_SIZE } from './pinepeakCabins';

/** Solid furniture; leave timing wands, cloth and bamboo tape flexible. */
export function addLanguageColliders(
  builder: ObstacleColliderBuilder,
  plan: readonly PropPlacement[],
  heightAt: (x: number, z: number) => number,
): void {
  for (const p of plan) {
    const scale = p.scale ?? 1;
    const add = (x: number, bottom: number, w: number, h: number, d: number) => {
      const wx = p.x + Math.cos(p.yaw) * x * scale;
      const wz = p.z - Math.sin(p.yaw) * x * scale;
      builder.addBox(
        wx,
        heightAt(p.x, p.z) + (p.lift ?? 0) + bottom * scale,
        wz,
        w * scale,
        h * scale,
        d * scale,
        p.yaw,
      );
    };
    switch (p.kind) {
      case 'timingHut':
        add(0, 0, CABIN_SIZE.width, CABIN_SIZE.height, CABIN_SIZE.depth);
        break;
      case 'sign':
        add(0, 1.07, 2.6, 1.78, 0.22);
        for (const x of [-1.1, 1.1]) add(x, -0.3, 0.14, 3.15, 0.14);
        break;
      case 'startBoard':
        add(0, 0.7, 3.8, 2.5, 0.56);
        for (const x of [-1.9, 1.9]) add(x, -0.25, 0.24, 3.45, 0.24);
        add(0, 3.2, 4.2, 0.78, 1.1);
        break;
      case 'barrier':
        add(0, 0.08, 2.95, 1.1, 0.18);
        break;
      case 'marker':
        add(0, -0.2, 0.12, 2.6, 0.12);
        break;
      case 'startGate':
        for (const x of [-5, 5]) {
          add(x, -0.3, 0.34, 5.2, 0.34);
          add(x, 0, 0.72, 0.2, 0.64);
        }
        add(0, 3.4, 10.1, 1.5, 0.4);
        break;
      case 'finishArch':
        // Piecewise arch preserves both the central passage and curved sides.
        for (let i = 0; i < 24; i++) {
          const a = (Math.PI * i) / 24,
            b = (Math.PI * (i + 1)) / 24;
          const x0 = -Math.cos(a) * 7,
            x1 = -Math.cos(b) * 7;
          const y0 = Math.sin(a) * 6.2,
            y1 = Math.sin(b) * 6.2;
          add(
            (x0 + x1) / 2,
            Math.min(y0, y1) - 0.26,
            Math.abs(x1 - x0) + 0.52,
            Math.abs(y1 - y0) + 0.52,
            0.52,
          );
        }
        add(0, 3.1, 8.46, 1.92, 0.34);
        for (const x of [-7, 7]) add(x, 0, 1, 0.35, 0.9);
        break;
      // Snowbanks remain soft decoration; terrain defines the riding surface.
      case 'fence':
      case 'flag':
      case 'snowbank':
        break;
    }
  }
}
