import * as THREE from 'three';

/**
 * Recursively disposes every geometry and material under `root` (plus
 * InstancedMesh instance buffers and material base maps), deduplicated so
 * shared resources are freed once, and detaches `root` from its parent.
 * The one disposal path for scene-graph visuals — builders register nothing;
 * ownership is the graph itself.
 */
export function disposeObject3D(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      geometries.add(object.geometry);
      const material = object.material;
      for (const m of Array.isArray(material) ? material : [material]) materials.add(m);
    }
    if (object instanceof THREE.InstancedMesh) object.dispose();
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) {
    (material as THREE.MeshStandardMaterial).map?.dispose();
    material.dispose();
  }
  root.removeFromParent();
}
