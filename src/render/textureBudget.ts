import * as THREE from 'three';

/**
 * Texture budget for the phone tier. The hero assets ship 2048–4096 px
 * colour maps; on a phone each one is tens of megabytes of GPU memory with
 * its mip chain, for a figure a few hundred pixels tall. Drawing the image
 * into a smaller canvas once, at load, is all it takes.
 */

/** Colour-map budget per asset on the phone tier (px on the longer side):
 *  the files ship 2048–4096 px, which is tens of megabytes of GPU memory
 *  apiece. */
export const TEXTURE_BUDGET = {
  /** Hero rider GLB. The fallback player body is the crowd template and gets
   *  the higher `crowd` cap; raising this to 2048 is the knob if the hero
   *  reads soft on phones. */
  hero: 1024,
  /** Ski-school staff (the instructors' and the guide's own models). */
  staff: 1024,
  /** World props (the heliski helicopter). */
  prop: 1024,
  /** Crowd riders — the rigged model stays the crowd's body, and it is also
   *  the fallback player body, hence the higher cap. */
  crowd: 2048,
  /** The village atlas (4096 × 2048 as shipped): eight buildings share it. */
  villageAtlas: 2048,
} as const;

/** Size of an image scaled to fit `maxPx` on its longer side (never up). */
export function cappedSize(
  width: number,
  height: number,
  maxPx: number,
): { width: number; height: number } {
  const longer = Math.max(width, height);
  if (longer <= maxPx) return { width, height };
  const k = maxPx / longer;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** Shrinks every colour map under `root` to at most `maxPx`. Returns how many
 *  were shrunk. A no-op without a DOM (tests, workers). */
export function capTextureSize(root: THREE.Object3D, maxPx: number): number {
  if (typeof document === 'undefined') return 0;
  const done = new Set<THREE.Texture>();
  let shrunk = 0;
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      const standard = material as THREE.MeshStandardMaterial;
      for (const map of [standard.map, standard.emissiveMap]) {
        if (!map || done.has(map)) continue;
        done.add(map);
        if (shrink(map, maxPx)) shrunk++;
      }
    }
  });
  return shrunk;
}

function shrink(map: THREE.Texture, maxPx: number): boolean {
  const image = map.image as { width?: number; height?: number } | null;
  if (!image?.width || !image.height) return false;
  const size = cappedSize(image.width, image.height, maxPx);
  if (size.width === image.width) return false;
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image as CanvasImageSource, 0, 0, size.width, size.height);
  (image as { close?: () => void }).close?.();
  map.image = canvas;
  // GLTFLoader's ImageBitmaps are already flipped; a canvas is not.
  map.flipY = false;
  map.needsUpdate = true;
  return true;
}
