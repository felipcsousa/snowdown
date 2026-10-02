import * as THREE from 'three';

/**
 * Texture budget for the phone tier. The hero assets ship 2048–4096 px
 * colour maps; on a phone each one is tens of megabytes of GPU memory with
 * its mip chain, for a figure a few hundred pixels tall. Drawing the image
 * into a smaller canvas once, at load, is all it takes.
 */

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
      const map = (material as THREE.MeshStandardMaterial).map;
      if (!map || done.has(map)) continue;
      done.add(map);
      const image = map.image as { width?: number; height?: number } | null;
      if (!image?.width || !image.height) continue;
      const size = cappedSize(image.width, image.height, maxPx);
      if (size.width === image.width) continue;
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image as CanvasImageSource, 0, 0, size.width, size.height);
      (image as { close?: () => void }).close?.();
      map.image = canvas;
      // GLTFLoader's ImageBitmaps are already flipped; a canvas is not.
      map.flipY = false;
      map.needsUpdate = true;
      shrunk++;
    }
  });
  return shrunk;
}
