import * as THREE from 'three';

/** Colour source: one colour for every vertex, or a callback by height — and,
 *  with `perFace`, by face index (which triangle of the geometry this is). */
export type GeometryPaint = THREE.Color | ((y: number, face: number) => THREE.Color);

export interface PaintGeometryOptions {
  /** Keep the `uv` attribute (cloth and decal shaders still read it). */
  keepUv?: boolean;
  /** One colour per triangle (its mean height, its index), not per vertex. */
  perFace?: boolean;
  /** Dispose `geo` when flattening it to non-indexed produced a new geometry. */
  disposeSource?: boolean;
}

/**
 * Paint vertex colours into a geometry — the ONE helper (this used to be
 * re-inlined in the village, the forest, the beacons and the near detail).
 * Indexed geometry is flattened to non-indexed first (mergeGeometries()
 * refuses a mix of indexed and non-indexed inputs), `uv` is dropped unless
 * asked, and COLOR_0 is filled per vertex — or per face, so a facet reads
 * crisp instead of smearing across its corners.
 */
export function paintGeometry(
  geo: THREE.BufferGeometry,
  paint: GeometryPaint,
  opts: PaintGeometryOptions = {},
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (opts.disposeSource && g !== geo) geo.dispose();
  if (!opts.keepUv) g.deleteAttribute('uv');
  const pos = g.attributes.position!;
  const colors = new Float32Array(pos.count * 3);
  const put = (i: number, c: THREE.Color): void => {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  };
  if (paint instanceof THREE.Color) {
    for (let i = 0; i < pos.count; i++) put(i, paint);
  } else if (opts.perFace) {
    for (let i = 0; i < pos.count; i += 3) {
      // flat per-face colour (the facet reads crisp)
      const y = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
      const c = paint(y, i / 3);
      for (let k = 0; k < 3; k++) put(i + k, c);
    }
  } else {
    for (let i = 0; i < pos.count; i++) put(i, paint(pos.getY(i), Math.floor(i / 3)));
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}
