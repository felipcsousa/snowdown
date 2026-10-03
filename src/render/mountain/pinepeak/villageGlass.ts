import * as THREE from 'three';

/**
 * Village GLASS: the panes' daylight look. Unlit glass, in daylight: a flat
 * dark tone reads as a hole punched in the wall; a pane catches the sky along
 * its top and stays dark at the sill, so the gradient is painted per vertex
 * (no texture) and the pane reads as glass. pinepeakAmbience warms the whole
 * thing with duskFactor().
 */

/** The window material's tint (the pane gradient lives in COLOR_0). */
export const WINDOW_DAY_COLOR = new THREE.Color(0xffffff);
export const WINDOW_DUSK_COLOR = new THREE.Color(0xffd79a);
/** Bottom of a pane (sill shadow) and top of a pane (the sky it reflects). */
const GLASS_LOW = new THREE.Color(0x31465c);
const GLASS_HIGH = new THREE.Color(0xa8c8e8);

/**
 * The sky gradient, painted into COLOR_0.
 *
 * One GLB primitive holds EVERY pane of a building, so the panes are split
 * back out first: a single ramp over the whole facade would leave the top
 * storey reading as glass and the ground floor as a hole. Panes are never
 * within `tol` of each other, so a greedy pass over triangle centroids is
 * enough — and on the procedural path, where a geometry is already a single
 * pane, it finds one cluster and does the obvious thing.
 *
 * Expects world-space vertices: `buildTyped` bakes a building before calling
 * this, and a building only ever yaws, so world height is pane height.
 */
export function skyGlass(geo: THREE.BufferGeometry, tol = 1.0): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const pos = g.attributes.position!;
  const tris = pos.count / 3;
  const cluster = new Int32Array(tris);
  const centers: THREE.Vector3[] = [];
  const lo: number[] = [];
  const hi: number[] = [];
  const c = new THREE.Vector3();
  for (let t = 0; t < tris; t++) {
    c.set(
      (pos.getX(t * 3) + pos.getX(t * 3 + 1) + pos.getX(t * 3 + 2)) / 3,
      (pos.getY(t * 3) + pos.getY(t * 3 + 1) + pos.getY(t * 3 + 2)) / 3,
      (pos.getZ(t * 3) + pos.getZ(t * 3 + 1) + pos.getZ(t * 3 + 2)) / 3,
    );
    let k = -1;
    for (let j = 0; j < centers.length; j++) {
      if (centers[j]!.distanceTo(c) < tol) {
        k = j;
        break;
      }
    }
    if (k < 0) {
      k = centers.length;
      centers.push(c.clone());
      lo.push(Number.POSITIVE_INFINITY);
      hi.push(Number.NEGATIVE_INFINITY);
    }
    cluster[t] = k;
    for (let v = 0; v < 3; v++) {
      const y = pos.getY(t * 3 + v);
      if (y < lo[k]!) lo[k] = y;
      if (y > hi[k]!) hi[k] = y;
    }
  }
  const colors = new Float32Array(pos.count * 3);
  for (let t = 0; t < tris; t++) {
    const k = cluster[t]!;
    const span = Math.max(1e-6, hi[k]! - lo[k]!);
    for (let v = 0; v < 3; v++) {
      const i = t * 3 + v;
      const u = THREE.MathUtils.clamp((pos.getY(i) - lo[k]!) / span, 0, 1);
      colors[i * 3] = GLASS_LOW.r + (GLASS_HIGH.r - GLASS_LOW.r) * u;
      colors[i * 3 + 1] = GLASS_LOW.g + (GLASS_HIGH.g - GLASS_LOW.g) * u;
      colors[i * 3 + 2] = GLASS_LOW.b + (GLASS_HIGH.b - GLASS_LOW.b) * u;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}
