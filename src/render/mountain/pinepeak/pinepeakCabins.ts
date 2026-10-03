import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { applyAssetSurface } from './assetSurfaces';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PropPlacement } from './mountainLanguage';

/** The timing cabin's walls (the generated model's, without its eaves and
 *  counter), shared with the obstacle bake. */
export const CABIN_SIZE = { width: 2.3, depth: 2.1, height: 2.5 };

/**
 * The timing cabins. With `model` (the generated cabin of park-props.glb and
 * the material it wears) every placement is that model, baked into one mesh;
 * without it, the box-built cabin below stands in.
 */
export function buildTimingCabins(
  plan: readonly PropPlacement[],
  heightAt: (x: number, z: number) => number,
  model?: { geometry: THREE.BufferGeometry; material: THREE.Material },
) {
  const group = new THREE.Group();
  group.name = 'pinepeak-timber-cabins';
  if (model) {
    const quat = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pieces = plan
      .filter((p) => p.kind === 'timingHut')
      .map((p) => {
        const scale = p.scale ?? 1;
        return model.geometry
          .clone()
          .applyMatrix4(
            new THREE.Matrix4().compose(
              new THREE.Vector3(p.x, heightAt(p.x, p.z) + (p.lift ?? 0), p.z),
              quat.setFromAxisAngle(up, p.yaw),
              new THREE.Vector3(scale, scale, scale),
            ),
          );
      });
    const merged = pieces.length > 0 ? mergeGeometries(pieces) : null;
    for (const piece of pieces) piece.dispose();
    if (merged) {
      const mesh = new THREE.Mesh(merged, model.material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    return {
      group,
      dispose() {
        merged?.dispose();
        model.material.dispose();
        group.removeFromParent();
      },
    };
  }
  const wood = new THREE.MeshStandardMaterial({ color: 0x77513c, roughness: 0.87 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x343e44, roughness: 0.65 });
  const snow = new THREE.MeshStandardMaterial({ color: 0xeaf2f6, roughness: 0.95 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x547c89,
    metalness: 0.25,
    roughness: 0.2,
  });
  const signal = new THREE.MeshStandardMaterial({ color: 0xdf6239, roughness: 0.65 });
  applyAssetSurface(wood, 'wood', 0.8);
  applyAssetSurface(trim, 'metal', 2);
  applyAssetSurface(signal, 'metal', 2);
  // Every cabin is ~30 boxes; drawn one by one that is hundreds of draw
  // calls for a few thousand triangles. Baked per material instead.
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const local = new THREE.Matrix4();
  const world = new THREE.Matrix4();
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();
  for (const p of plan.filter((p) => p.kind === 'timingHut')) {
    const scale = p.scale ?? 1;
    world.compose(
      new THREE.Vector3(p.x, heightAt(p.x, p.z) + (p.lift ?? 0), p.z),
      quat.setFromEuler(euler.set(0, p.yaw, 0)),
      new THREE.Vector3(scale, scale, scale),
    );
    const cabinWorld = world.clone();
    const box = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      material: THREE.Material,
      roll = 0,
    ) => {
      const geometry = new RoundedBoxGeometry(w, h, d, 1, Math.min(0.025, w / 5, h / 5, d / 5));
      local.compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(euler.set(0, 0, roll)),
        new THREE.Vector3(1, 1, 1),
      );
      geometry.applyMatrix4(local.premultiply(cabinWorld));
      let list = parts.get(material);
      if (!list) parts.set(material, (list = []));
      list.push(geometry);
    };
    box(2.2, 2.3, 1.8, 0, 1.15, 0, wood);
    box(2.34, 0.18, 1.94, 0, 0.09, 0, trim);
    for (let i = 1; i < 15; i++) {
      box(2.21, 0.018, 1.81, 0, i * 0.15, 0, trim);
    }
    for (const x of [-1.04, 1.04]) box(0.12, 2.3, 1.87, x, 1.15, 0, wood);
    // Continuous roof planes, overhanging eaves and a substantial snow layer.
    for (const side of [-1, 1]) {
      box(1.5, 0.12, 2.24, side * 0.62, 2.54, 0, trim, -side * 0.45);
      box(1.52, 0.14, 2.27, side * 0.62, 2.66, 0, snow, -side * 0.45);
    }
    box(1.65, 0.88, 0.1, 0, 1.48, 0.93, trim);
    box(1.43, 0.67, 0.025, 0, 1.48, 0.99, glass);
    box(0.045, 0.73, 0.035, 0, 1.48, 1.01, wood);
    box(1.78, 0.09, 0.23, 0, 1.02, 0.98, wood);
    box(0.62, 1.87, 0.055, -1.13, 1.02, 0.14, trim);
    box(0.08, 0.045, 0.17, -1.18, 1.03, 0.35, signal);
    box(0.33, 0.45, 0.08, 0.86, 0.58, 0.95, signal);
    box(0.11, 0.9, 0.11, 0.82, 2.94, -0.46, trim);
  }
  const geometries: THREE.BufferGeometry[] = [];
  for (const [material, list] of parts) {
    const merged = mergeGeometries(list);
    for (const g of list) g.dispose();
    if (!merged) continue;
    geometries.push(merged);
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return {
    group,
    dispose() {
      geometries.forEach((g) => g.dispose());
      [wood, trim, snow, glass, signal].forEach((m) => m.dispose());
      group.removeFromParent();
    },
  };
}
