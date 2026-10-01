import * as THREE from 'three';
import { simplifyIndex } from '../../meshSimplify';

/** Share of the rider's triangles the stand-in keeps. */
const LOD_RATIO = 0.28;
/** Max deviation, as a fraction of the mesh extent. */
const LOD_ERROR = 0.02;

/** Simplified index per source index buffer (one rider GLB → one entry). */
const cache = new WeakMap<THREE.BufferAttribute, THREE.BufferAttribute | null>();

/**
 * A lighter index for the same vertices: the rider GLB is ~10k triangles,
 * far more than a figure thirty metres away (or seated on a chair overhead)
 * can show. meshoptimizer collapses edges but never moves or drops a vertex,
 * so the stand-in rides the SAME position/skin buffers — no extra vertex
 * memory, skinning and baked poses keep working unchanged.
 *
 * Returns null while the WASM is still starting or if nothing was gained;
 * callers keep the full mesh then.
 */
export function crowdLodIndex(geometry: THREE.BufferGeometry): THREE.BufferAttribute | null {
  const index = geometry.index;
  const position = geometry.getAttribute('position');
  // The simplifier reads plain float buffers only; interleaved attributes
  // (some GLBs) keep the full mesh.
  if (!index || !(position instanceof THREE.BufferAttribute)) return null;
  const cached = cache.get(index);
  if (cached !== undefined) return cached;
  const indices = simplifyIndex(index, position, LOD_RATIO, LOD_ERROR);
  // Simplifier still starting: nothing cached, the caller asks again.
  if (!indices) return null;
  const result =
    indices.length > 0 && indices.length < index.count * 0.8
      ? new THREE.BufferAttribute(indices, 1)
      : null;
  cache.set(index, result);
  return result;
}

const geometries = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();

/** `geometry` drawn with the lighter index (attributes shared, not copied). */
export function crowdLodGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry | null {
  const known = geometries.get(geometry);
  if (known) return known;
  const index = crowdLodIndex(geometry);
  if (!index) return null;
  const lod = new THREE.BufferGeometry();
  geometries.set(geometry, lod);
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    lod.setAttribute(name, attribute);
  }
  lod.setIndex(index);
  lod.boundingBox = geometry.boundingBox;
  lod.boundingSphere = geometry.boundingSphere;
  return lod;
}
