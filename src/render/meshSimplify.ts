import * as THREE from 'three';
// @ts-expect-error three ships the simplifier without typings.
import { MeshoptSimplifier as RawSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';

interface Simplifier {
  ready: Promise<void>;
  simplify(
    indices: Uint32Array,
    positions: Float32Array,
    stride: number,
    targetIndexCount: number,
    targetError: number,
  ): [Uint32Array, number];
}
const simplifier = RawSimplifier as Simplifier;

let ready = false;
void simplifier.ready.then(
  () => {
    ready = true;
  },
  () => undefined,
);

/** The meshoptimizer WASM has started (it does within a frame or two of load). */
export function simplifierReady(): boolean {
  return ready;
}

/**
 * A lighter index over the SAME vertices: meshoptimizer collapses edges but
 * never moves or drops a vertex, so the result rides the source's position /
 * skin / colour buffers. `ratio` is the share of triangles to keep, `error`
 * the allowed deviation as a fraction of the mesh extent. Null while the
 * WASM is starting or when the positions are not plain floats.
 */
export function simplifyIndex(
  index: THREE.BufferAttribute,
  position: THREE.BufferAttribute,
  ratio: number,
  error: number,
): Uint32Array | null {
  if (!ready) return null;
  if (!(position.array instanceof Float32Array) || position.itemSize !== 3) return null;
  const target = Math.floor((index.count * ratio) / 3) * 3;
  const [indices] = simplifier.simplify(
    Uint32Array.from(index.array),
    position.array,
    3,
    target,
    error,
  );
  return indices;
}

/**
 * A simplified copy of a flat-shaded, vertex-coloured prop (pines, rocks).
 * These are triangle soups, and a soup has no edges to collapse: vertices are
 * welded by position first (each keeps the average of the colours that met
 * there), decimated, and unrolled into a soup again with fresh face normals.
 * Colour seams soften slightly — this is a stand-in for the middle distance.
 * Null while the WASM is starting.
 */
export function simplifyFlatGeometry(
  source: THREE.BufferGeometry,
  ratio: number,
  error: number,
): THREE.BufferGeometry | null {
  if (!ready) return null;
  const soup = source.index ? source.toNonIndexed() : source;
  const position = soup.getAttribute('position');
  const color = soup.getAttribute('color');
  const count = position.count;
  const slot = new Map<string, number>();
  const remap = new Uint32Array(count);
  const welded: number[] = [];
  const tint: number[] = [];
  const shares: number[] = [];
  for (let i = 0; i < count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const key = `${Math.round(x * 500)},${Math.round(y * 500)},${Math.round(z * 500)}`;
    let v = slot.get(key);
    if (v === undefined) {
      v = welded.length / 3;
      slot.set(key, v);
      welded.push(x, y, z);
      tint.push(0, 0, 0);
      shares.push(0);
    }
    remap[i] = v;
    if (color) {
      tint[v * 3] = tint[v * 3]! + color.getX(i);
      tint[v * 3 + 1] = tint[v * 3 + 1]! + color.getY(i);
      tint[v * 3 + 2] = tint[v * 3 + 2]! + color.getZ(i);
      shares[v] = shares[v]! + 1;
    }
  }
  if (soup !== source) soup.dispose();
  const positions = new Float32Array(welded);
  const target = Math.floor((count * ratio) / 3) * 3;
  const [indices] = simplifier.simplify(remap, positions, 3, target, error);
  if (indices.length === 0) return null;

  const outPosition = new Float32Array(indices.length * 3);
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i]!;
    for (let k = 0; k < 3; k++) outPosition[i * 3 + k] = positions[v * 3 + k]!;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(outPosition, 3));
  if (color) {
    const outColor = new Float32Array(indices.length * 3);
    for (let i = 0; i < indices.length; i++) {
      const v = indices[i]!;
      const n = Math.max(1, shares[v]!);
      for (let k = 0; k < 3; k++) outColor[i * 3 + k] = tint[v * 3 + k]! / n;
    }
    out.setAttribute('color', new THREE.BufferAttribute(outColor, 3));
  }
  out.computeVertexNormals();
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}
