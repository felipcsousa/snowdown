import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyAssetSurface, surfaceForMaterial } from './assetSurfaces';

/** One template = one draw-call-friendly geometry + a material per group. */
export interface MeshTemplate {
  geometry: THREE.BufferGeometry;
  materials: THREE.Material[];
}

export function collectTemplateParts(
  root: THREE.Object3D,
  name: string,
): Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> {
  const node = root.getObjectByName(name);
  if (!node) throw new Error(`pinepeakLibrary: template ${name} ausente do GLB`);
  node.updateWorldMatrix(true, true);
  const inverse = node.matrixWorld.clone().invert();
  const out: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> = [];
  node.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    if (Array.isArray(child.material))
      throw new Error(`Template ${name} requires single-material parts`);
    const local = new THREE.Matrix4().multiplyMatrices(inverse, child.matrixWorld);
    const geometry = child.geometry.clone().applyMatrix4(local);
    out.push({ geometry, material: child.material });
  });
  return out;
}

/**
 * Multi-material template → one geometry with groups (InstancedMesh-ready).
 * Several root names (a prop authored as a group of meshes) fold into one
 * template with a single group per material, however many objects share it.
 */
export function meshTemplate(root: THREE.Object3D, ...names: string[]): MeshTemplate {
  const parts = names.flatMap((name) => collectTemplateParts(root, name));
  const materials: THREE.Material[] = [];
  const buckets: THREE.BufferGeometry[][] = [];
  for (const { material, geometry } of parts) {
    let slot = names.length > 1 ? materials.findIndex((m) => m.name === material.name) : -1;
    if (slot < 0) {
      const m = material.clone();
      if (m instanceof THREE.MeshStandardMaterial) {
        m.flatShading = true;
        const surface = surfaceForMaterial(m.name);
        if (surface) applyAssetSurface(m, surface, surface === 'wood' ? 0.7 : 2);
      }
      slot = materials.push(m) - 1;
      buckets.push([]);
    }
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal') g.deleteAttribute(key);
    }
    buckets[slot]!.push(g);
  }
  const perMaterial = buckets.map((list) => {
    const merged = list.length === 1 ? list[0]! : mergeGeometries(list)!;
    if (merged !== list[0]) for (const g of list) g.dispose();
    return merged;
  });
  const geometry = mergeGeometries(perMaterial, true)!;
  for (const g of perMaterial) g.dispose();
  geometry.computeBoundingSphere();
  return { geometry, materials };
}
