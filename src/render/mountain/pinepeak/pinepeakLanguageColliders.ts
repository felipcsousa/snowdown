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
      // The gate and the arch are the generated models of park-props.glb
      // (tools/blender/build_park_props.py prints their extents): what is
      // solid here is what they show. Ridden through, so the passage between
      // the uprights stays open up to the banner.
      case 'startGate':
        // Two timber towers on stone feet, the banner beam between them.
        for (const x of [-8.45, 8.45]) add(x, -0.3, 3.6, 9.3, 3.6);
        add(0, 5.7, 13.4, 2.4, 3.2);
        break;
      case 'finishArch':
        // The legs of the tube (their snow-covered feet stay soft: a board
        // clipping the edge of one should not stop a finished run), and the
        // top of the arch with the banner hanging under it.
        for (const x of [-6.45, 6.45]) add(x, -0.3, 2.5, 6, 2.4);
        add(0, 5.55, 12.6, 3.4, 2.3);
        break;
      // Snowbanks remain soft decoration; terrain defines the riding surface.
      case 'fence':
      case 'flag':
      case 'snowbank':
        break;
    }
  }
}
